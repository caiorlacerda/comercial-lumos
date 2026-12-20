import type { Comment } from "../api/types";

export type ReconcileStatus = "resolvido" | "mantido" | "novo" | "removido";

export interface ReconcileSummary {
  resolvidos: number;
  mantidos: number;
  novos: number;
  removidos: number;
}

export interface ReconcilePlan {
  /** Comentário que já tem marcador da Lulu e está resolvido: o marcador vira verde ([OK]). */
  resolved: string[];
  /** Comentário que já tem marcador e segue aberto: só atualiza cor, nome e nota. */
  kept: string[];
  /** Comentário sem marcador na timeline: cria. */
  created: string[];
  /** Marcador da Lulu cujo comentário não existe na versão escolhida (ex.: comentário da v1 quando a v2 está selecionada). */
  removed: string[];
  /** Comentários para (re)gravar: resolvidos + mantidos + novos, na ordem em que vieram. */
  upsert: Comment[];
  summary: ReconcileSummary;
}

/**
 * Compara os marcadores da Lulu que estão na timeline (`existingIds`: só ids com a tag da Lulu, marcadores
 * do editor nem entram) com os comentários da versão escolhida. Função pura: não lê nem escreve marcador.
 */
export function planReconcile(existingIds: readonly string[], comments: readonly Comment[]): ReconcilePlan {
  const onTimeline = new Set(existingIds.filter((id) => id.length > 0));
  const byId = new Map<string, Comment>();
  for (const comment of comments) if (!byId.has(comment.id)) byId.set(comment.id, comment);

  const plan: ReconcilePlan = {
    resolved: [],
    kept: [],
    created: [],
    removed: [],
    upsert: [],
    summary: { resolvidos: 0, mantidos: 0, novos: 0, removidos: 0 },
  };
  for (const comment of byId.values()) {
    plan.upsert.push(comment);
    if (!onTimeline.has(comment.id)) plan.created.push(comment.id);
    else if (comment.resolved) plan.resolved.push(comment.id);
    else plan.kept.push(comment.id);
  }
  for (const id of onTimeline) if (!byId.has(id)) plan.removed.push(id);

  plan.summary = {
    resolvidos: plan.resolved.length,
    mantidos: plan.kept.length,
    novos: plan.created.length,
    removidos: plan.removed.length,
  };
  return plan;
}

export function reconcileHasChanges(plan: ReconcilePlan): boolean {
  return plan.summary.novos > 0 || plan.summary.removidos > 0 || plan.summary.resolvidos > 0;
}

export function formatReconcileSummary(summary: ReconcileSummary): string {
  return [
    `${summary.resolvidos} ${summary.resolvidos === 1 ? "resolvido" : "resolvidos"}`,
    `${summary.mantidos} ${summary.mantidos === 1 ? "mantido" : "mantidos"}`,
    `${summary.novos} ${summary.novos === 1 ? "novo" : "novos"}`,
    `${summary.removidos} ${summary.removidos === 1 ? "removido" : "removidos"}`,
  ].join(" · ");
}

export interface ReconcileApplyResult {
  removedMarkers: number;
  created: number;
  updated: number;
  unchanged: number;
  collisions: number;
  clamped: number;
}

/**
 * Aplica o plano. Ordem importa: primeiro remove os obsoletos (só marcadores com a tag da Lulu), depois
 * grava os comentários da versão. No Resolve um marcador agrupado com um id obsoleto é apagado inteiro e
 * os outros ids dele voltam no `syncMarkers` seguinte.
 */
export async function applyReconcile(
  bridge: {
    removeLuluMarkers?: (ids: string[]) => Promise<number>;
    syncMarkers: (comments: Comment[], offsetMs: number) => Promise<{
      created: number;
      updated: number;
      unchanged: number;
      collisions: number;
      clamped: number;
    }>;
  },
  plan: ReconcilePlan,
  offsetMs: number,
): Promise<ReconcileApplyResult> {
  let removedMarkers = 0;
  if (plan.removed.length > 0) {
    if (!bridge.removeLuluMarkers) throw new Error("Este editor não consegue remover marcadores.");
    removedMarkers = await bridge.removeLuluMarkers([...plan.removed]);
  }
  const sync = await bridge.syncMarkers([...plan.upsert], offsetMs);
  return { removedMarkers, ...sync };
}

/**
 * Ids do comentário no `customData`/comentário de marcador da Lulu: `lulu:a,b,c`.
 * Útil para o Resolve; devolve [] para qualquer outro texto (marcador do editor).
 */
export function parseCustomDataIds(customData: string | null | undefined): string[] {
  if (!customData) return [];
  const text = customData.trim();
  if (!text.startsWith("lulu:")) return [];
  return text
    .slice("lulu:".length)
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
}
