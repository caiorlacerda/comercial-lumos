import type { AuthorTipo, Comment } from "./api/types";

export const PREMIERE_MARKER_COLORS = {
  green: 0,
  red: 1,
  purple: 2,
  orange: 3,
  yellow: 4,
  white: 5,
  blue: 6,
  cyan: 7,
} as const;

export type MarkerTone = "green" | "red" | "orange" | "blue" | "cyan";
export type MarkerPrefix = "OK" | "Desenho" | "Cliente" | "Equipe" | "Freela";

export interface MarkerStyle {
  prefix: MarkerPrefix;
  label: string;
  colorIndex: number;
  tone: MarkerTone;
}

export interface MarkerPlacement {
  ticks: bigint;
  seconds: number;
}

export interface DesiredMarker {
  commentId: string;
  name: string;
  comments: string;
  colorIndex: number;
  ticks: string;
  seconds: number;
}

export interface ExistingMarkerRef {
  commentId: string | null;
  name: string;
  comments: string;
  colorIndex: number | null;
  ticks: string;
}

export interface MarkerPlan {
  create: DesiredMarker[];
  update: DesiredMarker[];
  unchanged: DesiredMarker[];
}

const TAG_PATTERN = /\[lulu:([^\]]+)\]/g;
const MAX_NAME = 120;
const MAX_BODY = 1800;

export function parseLuluIds(comments: string | null | undefined): string[] {
  if (!comments) return [];
  const ids: string[] = [];
  const pattern = new RegExp(TAG_PATTERN.source, "g");
  let match = pattern.exec(comments);
  while (match) {
    const id = match[1]?.trim();
    if (id) ids.push(id);
    match = pattern.exec(comments);
  }
  return ids;
}

export function buildMarkerComments(commentId: string, body: string): string {
  const safeId = commentId.replace(/[\[\]]/g, "");
  const cleaned = body.replace(new RegExp(TAG_PATTERN.source, "g"), "").trim();
  const clipped = cleaned.length > MAX_BODY ? `${cleaned.slice(0, MAX_BODY - 1)}…` : cleaned;
  return `${clipped}\n[lulu:${safeId}]`;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function authorLabel(name: string): string {
  const trimmed = name.trim();
  return trimmed || "Sem nome";
}

export function markerStyleForComment(comment: Pick<Comment, "resolved" | "annotations" | "author_tipo" | "author_name">): MarkerStyle {
  const author = authorLabel(comment.author_name);
  if (comment.resolved) {
    return {
      prefix: "OK",
      label: clip(`[OK] ${author}`, MAX_NAME),
      colorIndex: PREMIERE_MARKER_COLORS.green,
      tone: "green",
    };
  }
  if (comment.annotations.length > 0) {
    return {
      prefix: "Desenho",
      label: clip(`[Desenho] ${author}`, MAX_NAME),
      colorIndex: PREMIERE_MARKER_COLORS.red,
      tone: "red",
    };
  }
  return styleForAuthor(comment.author_tipo, author);
}

function styleForAuthor(authorTipo: AuthorTipo, author: string): MarkerStyle {
  if (authorTipo === "cliente") {
    return {
      prefix: "Cliente",
      label: clip(`[Cliente] ${author}`, MAX_NAME),
      colorIndex: PREMIERE_MARKER_COLORS.orange,
      tone: "orange",
    };
  }
  if (authorTipo === "freela") {
    return {
      prefix: "Freela",
      label: clip(`[Freela] ${author}`, MAX_NAME),
      colorIndex: PREMIERE_MARKER_COLORS.cyan,
      tone: "cyan",
    };
  }
  return {
    prefix: "Equipe",
    label: clip(`[Equipe] ${author}`, MAX_NAME),
    colorIndex: PREMIERE_MARKER_COLORS.blue,
    tone: "blue",
  };
}

export function buildMarkerSpec(comment: Comment, placement: MarkerPlacement): DesiredMarker {
  const style = markerStyleForComment(comment);
  const seconds = Number.isFinite(placement.seconds) && placement.seconds > 0 ? placement.seconds : 0;
  return {
    commentId: comment.id,
    name: style.label,
    comments: buildMarkerComments(comment.id, comment.body),
    colorIndex: style.colorIndex,
    ticks: placement.ticks.toString(),
    seconds,
  };
}

function sameMarker(existing: ExistingMarkerRef, desired: DesiredMarker): boolean {
  return (
    existing.name === desired.name &&
    existing.comments === desired.comments &&
    existing.colorIndex === desired.colorIndex &&
    existing.ticks === desired.ticks
  );
}

export function planMarkerUpsert(existing: readonly ExistingMarkerRef[], desired: readonly DesiredMarker[]): MarkerPlan {
  const byId = new Map<string, ExistingMarkerRef>();
  for (const marker of existing) {
    if (marker.commentId && !byId.has(marker.commentId)) byId.set(marker.commentId, marker);
  }
  const plan: MarkerPlan = { create: [], update: [], unchanged: [] };
  for (const marker of desired) {
    const current = byId.get(marker.commentId);
    if (!current) {
      plan.create.push(marker);
      continue;
    }
    if (sameMarker(current, marker)) plan.unchanged.push(marker);
    else plan.update.push(marker);
  }
  return plan;
}

export function formatSyncFeedback(result: {
  created: number;
  updated: number;
  unchanged?: number;
  collisions?: number;
  clamped?: number;
}): string {
  const parts = [
    `${result.created} ${result.created === 1 ? "criado" : "criados"}`,
    `${result.updated} ${result.updated === 1 ? "atualizado" : "atualizados"}`,
  ];
  if ((result.collisions ?? 0) > 0) {
    const collisions = result.collisions ?? 0;
    parts.push(`${collisions} ${collisions === 1 ? "conflito" : "conflitos"}`);
  }
  return parts.join(" · ");
}
