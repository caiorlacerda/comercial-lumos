import { markerStyleForComment, type Comment, type DesiredMarker, type MarkerTone } from "@lulu/core";
import type { ResolveMarker } from "./api";

/** O Resolve usa nomes de cor e não tem laranja: cliente em aberto vira Yellow. */
export const RESOLVE_COLOR_BY_TONE: Record<MarkerTone, string> = {
  green: "Green",
  red: "Red",
  orange: "Yellow",
  cyan: "Cyan",
  blue: "Blue",
};

export const CUSTOM_DATA_PREFIX = "lulu:";
export const MAX_FRAMES_FORWARD = 24;
const MAX_NAME = 120;
const GROUP_SEPARATOR = "\n---\n";

/** Maior número = maior prioridade na cor/nome de um marcador que reúne vários comentários: OK < Desenho < Cliente < Equipe/Freela. */
const PRIORITY: Record<string, number> = { OK: 0, Desenho: 1, Cliente: 2, Equipe: 3, Freela: 3 };

export const customDataFor = (ids: readonly string[]): string => `${CUSTOM_DATA_PREFIX}${ids.join(",")}`;
export const isLuluMarker = (marker: ResolveMarker): boolean => marker.customData.startsWith(CUSTOM_DATA_PREFIX);
export function idsOfMarker(marker: ResolveMarker): string[] {
  if (!isLuluMarker(marker)) return [];
  return marker.customData
    .slice(CUSTOM_DATA_PREFIX.length)
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}
const idKey = (ids: readonly string[]) => [...ids].sort().join(",");

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function movedNote(note: string, frames: number): string {
  return `${note}\n(movido ${frames} quadro(s): o quadro original já tinha um marcador)`;
}

/** Um marcador do Resolve que vai existir depois da sincronização (1 comentário ou um grupo no mesmo quadro). */
export interface PlannedMarker {
  ids: string[];
  desiredFrame: number;
  /** Quadro onde vai ficar; null = não há quadro livre (nada é criado). */
  frame: number | null;
  name: string;
  /** Sem o aviso de "movido": ele é acrescentado onde o marcador realmente cair. */
  note: string;
  color: string;
  customData: string;
  size: number;
  /** Já existe um marcador da Lulu com exatamente estes comentários, no quadro e com o conteúdo certos. */
  unchanged: boolean;
  /** Algum marcador da Lulu anterior continha um destes comentários: recriar conta como "atualizado". */
  hasPredecessor: boolean;
}

export interface ResolvePlan {
  /** Quadros dos marcadores da Lulu a apagar (o Resolve não edita nem move marcador: apaga e recria). */
  deletes: number[];
  markers: PlannedMarker[];
  unchanged: number;
  /** Comentários que dividem quadro com outro (além do primeiro) + marcadores deslocados + comentários sem quadro livre. */
  collisions: number;
}

interface Entry {
  comment: Comment;
  desired: DesiredMarker;
  rank: number;
  tone: MarkerTone;
  label: string;
}

export interface PlanInput {
  comments: readonly Comment[];
  desired: readonly DesiredMarker[];
  ticksPerFrame: bigint;
  existing: ReadonlyMap<number, ResolveMarker>;
}

/**
 * Plano determinístico: o mesmo conjunto de comentários e o mesmo estado da timeline dão sempre o mesmo plano.
 * Regras (README do pacote): 1 marcador por quadro; comentários no mesmo quadro viram um só; marcador que não é da
 * Lulu nunca é tocado nem sobrescrito; marcador da Lulu só é apagado quando foi substituído por um novo.
 */
export function planResolveSync(input: PlanInput): ResolvePlan {
  const byId = new Map<string, DesiredMarker>();
  for (const marker of input.desired) byId.set(marker.commentId, marker);

  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const comment of input.comments) {
    const desired = byId.get(comment.id);
    if (!desired || seen.has(comment.id)) continue;
    seen.add(comment.id);
    const style = markerStyleForComment(comment);
    entries.push({ comment, desired, rank: PRIORITY[style.prefix] ?? 0, tone: style.tone, label: style.label });
  }

  // Ordem estável: por tempo e depois por id.
  entries.sort((a, b) => a.comment.timecode_ms - b.comment.timecode_ms || (a.comment.id < b.comment.id ? -1 : a.comment.id > b.comment.id ? 1 : 0));

  const groupsByFrame = new Map<number, Entry[]>();
  for (const entry of entries) {
    const frame = Number(BigInt(entry.desired.ticks) / input.ticksPerFrame);
    const list = groupsByFrame.get(frame);
    if (list) list.push(entry);
    else groupsByFrame.set(frame, [entry]);
  }
  const frames = [...groupsByFrame.keys()].sort((a, b) => a - b);

  // Marcadores existentes.
  const luluByFrame = new Map<number, { marker: ResolveMarker; ids: string[] }>();
  const occupiedByOthers = new Set<number>();
  for (const [frame, marker] of input.existing) {
    if (isLuluMarker(marker)) luluByFrame.set(frame, { marker, ids: idsOfMarker(marker) });
    else occupiedByOthers.add(frame);
  }
  const groupIds = new Set<string>();
  for (const frame of frames) for (const entry of groupsByFrame.get(frame) ?? []) groupIds.add(entry.comment.id);
  const wantedKeys = new Set(frames.map((frame) => idKey((groupsByFrame.get(frame) ?? []).map((e) => e.comment.id))));

  // Marcadores da Lulu que nenhum grupo vai reaproveitar: os que sobram sem relação com esta sincronização ficam onde estão
  // (e ocupam o quadro); os que contêm algum comentário de um grupo novo foram substituídos e serão apagados.
  const taken = new Set<number>(occupiedByOthers);
  const superseded = new Map<number, string[]>();
  for (const [frame, entry] of luluByFrame) {
    const related = entry.ids.some((id) => groupIds.has(id));
    const exact = wantedKeys.has(idKey(entry.ids));
    if (!related && !exact) taken.add(frame);
    else superseded.set(frame, entry.ids);
  }
  const predecessorIds = new Set<string>();
  for (const ids of superseded.values()) for (const id of ids) predecessorIds.add(id);

  const markers: PlannedMarker[] = [];
  let collisions = 0;
  const kept = new Set<number>();

  for (const desiredFrame of frames) {
    const group = groupsByFrame.get(desiredFrame) ?? [];
    const ids = group.map((entry) => entry.comment.id);
    const top = group.reduce((best, entry) => (entry.rank > best.rank ? entry : best), group[0]!);
    const single = group.length === 1;
    const name = single ? top.label : clip(`[${group.length} comentários] ${top.label}`, MAX_NAME);
    const note = group.map((entry) => entry.desired.comments).join(GROUP_SEPARATOR);
    const color = RESOLVE_COLOR_BY_TONE[top.tone];
    const customData = customDataFor(ids);
    if (group.length > 1) collisions += group.length - 1;

    // Quadro livre: o desejado ou, ocupado, o próximo (até 24 à frente).
    let frame: number | null = null;
    for (let step = 0; step <= MAX_FRAMES_FORWARD; step += 1) {
      const candidate = desiredFrame + step;
      if (!taken.has(candidate)) {
        frame = candidate;
        break;
      }
    }
    if (frame === null) {
      collisions += group.length;
      markers.push({ ids, desiredFrame, frame, name, note, color, customData, size: group.length, unchanged: false, hasPredecessor: ids.some((id) => predecessorIds.has(id)) });
      continue;
    }
    taken.add(frame);
    const moved = frame - desiredFrame;
    if (moved > 0) collisions += 1;
    const finalNote = moved > 0 ? movedNote(note, moved) : note;

    const current = luluByFrame.get(frame);
    const unchanged = Boolean(
      current &&
        idKey(current.ids) === idKey(ids) &&
        current.marker.name === name &&
        current.marker.note === finalNote &&
        current.marker.color === color,
    );
    if (unchanged) kept.add(frame);
    markers.push({ ids, desiredFrame, frame, name, note, color, customData, size: group.length, unchanged, hasPredecessor: ids.some((id) => predecessorIds.has(id)) });
  }

  const deletes = [...superseded.keys()].filter((frame) => !kept.has(frame)).sort((a, b) => a - b);
  return { deletes, markers, unchanged: markers.filter((m) => m.unchanged).length, collisions };
}
