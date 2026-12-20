import type { SequenceInfo } from "../timecode/sequence";
import type { TimecodeMode } from "../timecode/place";
import { formatPlayhead, formatZeroPoint } from "../timecode/place";
import type { CalibrationRecord } from "../storage";
import { hostText, type HostName } from "./hostText";

interface CalibrationBarProps {
  sequence: SequenceInfo | null;
  /** Erro de comunicação com o editor; no lugar de "nenhuma sequência ativa", que seria enganoso. */
  hostError?: string | null;
  versionFpsLabel: string | null;
  calibration: CalibrationRecord;
  offsetDraft: string;
  onOffsetDraft: (value: string) => void;
  onUnit: (unit: CalibrationRecord["unit"]) => void;
  onMode: (mode: TimecodeMode) => void;
  onSync: () => void;
  syncing: boolean;
  canSync: boolean;
  feedback: string | null;
  simulated: boolean;
  host?: HostName;
}

export function CalibrationBar(props: CalibrationBarProps) {
  const sequence = props.sequence;
  const text = hostText(props.host);
  const mismatch = Boolean(sequence && props.versionFpsLabel && props.versionFpsLabel !== sequence.fpsLabel);
  return (
    <section className="lulu-panel lulu-calibration" aria-label="Sincronia da timeline">
      <header>
        <div>
          <p className="lulu-label">{text.timelineLabel}</p>
          <p className="lulu-seq">{sequence ? sequence.name : props.hostError ? "Sem comunicação com o editor" : text.noTimeline}</p>
        </div>
      </header>
      {sequence ? (
        <div className="lulu-stats">
          <span className="lulu-stat">{sequence.fpsLabel} fps</span>
          <span className="lulu-stat">TC inicial {formatZeroPoint(sequence)}</span>
          <span className="lulu-stat">Playhead {formatPlayhead(sequence)}</span>
          {sequence.dropFrame ? <span className="lulu-stat">drop-frame</span> : null}
        </div>
      ) : props.hostError ? null : (
        <p className="lulu-help">{text.openTimelineHelp}</p>
      )}
      {props.hostError ? (
        <p className="lulu-banner" role="alert">
          {props.hostError}
        </p>
      ) : null}
      {props.simulated ? <p className="lulu-help">Playhead simulado: o clique no comentário move o tempo abaixo.</p> : null}
      {mismatch ? (
        <p className="lulu-help">{text.fpsMismatch(props.versionFpsLabel ?? "", sequence?.fpsLabel ?? "")}</p>
      ) : null}
      <div className="lulu-offset">
        <label className="lulu-field">
          <span>Deslocamento</span>
          <input
            inputMode="decimal"
            disabled={!sequence}
            value={props.offsetDraft}
            onChange={(event) => props.onOffsetDraft(event.target.value)}
          />
        </label>
        <div className="lulu-segment" role="group" aria-label="Unidade do deslocamento">
          <button type="button" aria-pressed={props.calibration.unit === "frames"} disabled={!sequence} onClick={() => props.onUnit("frames")}>
            Frames
          </button>
          <button type="button" aria-pressed={props.calibration.unit === "seconds"} disabled={!sequence} onClick={() => props.onUnit("seconds")}>
            Segundos
          </button>
        </div>
      </div>
      <div className="lulu-segment" role="group" aria-label="Origem do tempo">
        <button type="button" aria-pressed={props.calibration.mode === "media"} disabled={!sequence} onClick={() => props.onMode("media")}>
          Início do vídeo
        </button>
        <button type="button" aria-pressed={props.calibration.mode === "absolute"} disabled={!sequence} onClick={() => props.onMode("absolute")}>
          TC absoluto
        </button>
      </div>
      <details className="lulu-details">
        <summary>Como o tempo é aplicado</summary>
        <p className="lulu-help">{text.absoluteHelp}</p>
      </details>
      <button type="button" className="lulu-button lulu-sync" onClick={props.onSync} disabled={!props.canSync}>
        {props.syncing ? "Sincronizando…" : "Sincronizar marcadores"}
      </button>
      <p className="lulu-feedback" role="status" aria-live="polite">
        {props.feedback ?? ""}
      </p>
    </section>
  );
}
