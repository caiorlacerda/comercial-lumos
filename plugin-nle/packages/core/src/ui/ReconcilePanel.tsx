import { useEffect, useState } from "react";
import type { Comment } from "../api/types";
import type { NleBridge } from "../bridge/types";
import { applyReconcile, formatReconcileSummary, planReconcile, reconcileHasChanges, type ReconcilePlan } from "../reconcile/plan";

interface ReconcilePanelProps {
  bridge: NleBridge;
  comments: Comment[];
  offsetMs: number;
  /** Muda quando o editor troca para outra versão do mesmo vídeo: dispara a conferência sozinha. */
  autoCheckToken: number;
  versionLabel: string | null;
  disabled: boolean;
  onApplied: () => void;
}

export function ReconcilePanel(props: ReconcilePanelProps) {
  const { bridge, comments, offsetMs, autoCheckToken } = props;
  const [plan, setPlan] = useState<ReconcilePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function check() {
    if (!bridge.listLuluMarkerIds) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const ids = await bridge.listLuluMarkerIds();
      setPlan(planReconcile(ids, comments));
    } catch (reason) {
      setPlan(null);
      setError(reason instanceof Error ? reason.message : "Não consegui ler os marcadores da timeline.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (autoCheckToken > 0) void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCheckToken]);

  async function apply() {
    if (!plan) return;
    setBusy(true);
    setError(null);
    try {
      const result = await applyReconcile(bridge, plan, offsetMs);
      setMessage(
        `Pronto: ${result.created} ${result.created === 1 ? "criado" : "criados"}, ${result.updated} ${result.updated === 1 ? "atualizado" : "atualizados"}, ${result.removedMarkers} ${result.removedMarkers === 1 ? "marcador removido" : "marcadores removidos"}.`,
      );
      setPlan(null);
      props.onApplied();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não consegui atualizar os marcadores.");
    } finally {
      setBusy(false);
    }
  }

  if (!bridge.listLuluMarkerIds) return null;
  return (
    <section className="lulu-tool" aria-label="Reconciliar marcadores">
      <h3>Reconciliar marcadores</h3>
      <p>
        Compara os marcadores da Lulu na timeline com os comentários da versão escolhida{props.versionLabel ? ` (${props.versionLabel})` : ""}. Marcadores
        que você criou nunca são alterados.
      </p>
      <div className="lulu-actions">
        <button type="button" className="lulu-ghost" disabled={busy || props.disabled} onClick={() => void check()}>
          {busy && !plan ? "Conferindo…" : "Conferir marcadores"}
        </button>
      </div>
      {plan ? (
        <div>
          <p className="lulu-summary" role="status">
            {formatReconcileSummary(plan.summary)}
          </p>
          {plan.summary.removidos > 0 ? (
            <p>
              {plan.summary.removidos} {plan.summary.removidos === 1 ? "marcador da Lulu será apagado" : "marcadores da Lulu serão apagados"} por não
              existirem nesta versão.
            </p>
          ) : null}
          <div className="lulu-actions">
            <button type="button" className="lulu-button" disabled={busy || !reconcileHasChanges(plan) && plan.summary.mantidos === 0} onClick={() => void apply()}>
              {busy ? "Aplicando…" : "Aplicar"}
            </button>
            <button type="button" className="lulu-ghost" disabled={busy} onClick={() => setPlan(null)}>
              Cancelar
            </button>
          </div>
        </div>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {error ? (
        <p className="lulu-banner" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
