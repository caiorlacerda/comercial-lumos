import type { SequenceInfo } from "../timecode/sequence";
import type { TimecodeMode } from "../timecode/place";
import { formatPlayhead, formatZeroPoint } from "../timecode/place";
import type { CalibrationRecord } from "../storage";

interface CalibrationBarProps {
  sequence: SequenceInfo | null;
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
}

export function CalibrationBar(props: CalibrationBarProps) {
  const sequence = props.sequence;
  const mismatch = Boolean(sequence && props.versionFpsLabel && props.versionFpsLabel !== sequence.fpsLabel);
  return (
    <section className="lulu-panel lulu-calibration" aria-label="Sincronia da timeline">
      <header>
        <div>
          <p className="lulu-label">Sequência</p>
          <p className="lulu-seq">{sequence ? sequence.name : "Nenhuma sequência ativa"}</p>
        </div>
      </header>
      {sequence ? (
        <div className="lulu-stats">
          <span className="lulu-stat">{sequence.fpsLabel} fps</span>
          <span className="lulu-stat">TC inicial {formatZeroPoint(sequence)}</span>
          <span className="lulu-stat">Playhead {formatPlayhead(sequence)}</span>
          {sequence.dropFrame ? <span className="lulu-stat">drop-frame</span> : null}
        </div>
      ) : (
        <p className="lulu-help">Abra uma sequência no Premiere para posicionar o playhead e gravar marcadores.</p>
      )}
      {props.simulated ? <p className="lulu-help">Playhead simulado: o clique no comentário move o tempo abaixo.</p> : null}
      {mismatch ? (
        <p className="lulu-help">
          A versão está em {props.versionFpsLabel} fps e a sequência em {sequence?.fpsLabel} fps. O playhead usa o tempo real, na grade da sequência.
        </p>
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
        <p className="lulu-help">
          Início do vídeo: o comentário 0 cai no começo da timeline. TC absoluto desconta o TC inicial da sequência.
        </p>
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
