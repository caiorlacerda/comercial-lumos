import {
  buildMarkerPayload,
  describeSequence,
  placeComment,
  type Comment,
  type MarkerSyncResult,
  type NleBridge,
  type PngExporter,
  type SequenceInfo,
  type TimecodeMode,
} from "@lulu/core";
import { createPngExporter } from "./exportFiles";

interface HostEnvelope {
  ok: boolean;
  error?: string;
  created?: number;
  updated?: number;
  unchanged?: number;
  collisions?: number;
  name?: string;
  id?: string;
  zeroPointTicks?: string;
  timebaseTicks?: string;
  playheadTicks?: string;
  videoDisplayFormat?: number;
  ids?: string[];
  removed?: number;
  failed?: number;
}

/** Mensagem única para qualquer falha de comunicação com o host (nunca o "EvalScript error." cru, nem stack trace). */
export const HOST_COMM_ERROR =
  "Erro de comunicação com o Premiere. Feche e abra o painel; se continuar, confira se o instalador do plugin está atualizado em app.produtoralumos.com.br/plugin.";

/** O host não respondeu ou respondeu algo que não é a resposta do plugin (≠ o Premiere recusar um comando). */
export class HostCommError extends Error {
  constructor(message: string = HOST_COMM_ERROR) {
    super(message);
    this.name = "HostCommError";
  }
}

const MAX_HOST_ERROR_LENGTH = 160;

function evalHost(cs: CSInterfaceHost, script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    cs.evalScript(script, (result) => {
      // "" é resposta válida do $.evalFile (carrega o arquivo e não devolve nada); o parse recusa "" onde importa.
      if (typeof result !== "string" || result.trim() === "EvalScript error.") {
        reject(new HostCommError());
        return;
      }
      resolve(result);
    });
  });
}

function parseHost(raw: string): HostEnvelope {
  try {
    const once = JSON.parse(raw.trim()) as unknown;
    const value = typeof once === "string" ? (JSON.parse(once) as unknown) : once;
    if (!value || typeof value !== "object" || Array.isArray(value) || typeof (value as HostEnvelope).ok !== "boolean") {
      throw new Error("vazio");
    }
    return value as HostEnvelope;
  } catch {
    throw new HostCommError();
  }
}

function hostArgument(payload: unknown): string {
  return JSON.stringify(JSON.stringify(payload)).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function translate(error: string | undefined): string {
  if (!error || error === "no_sequence") return "Nenhuma sequência ativa no Premiere.";
  if (error === "no_project") return "Nenhum projeto aberto no Premiere.";
  if (error === "missing_marker") return "Marcador inválido.";
  const text = String(error).replace(/\s+/g, " ").trim();
  const short = text.length > MAX_HOST_ERROR_LENGTH ? `${text.slice(0, MAX_HOST_ERROR_LENGTH)}…` : text;
  return `O Premiere recusou o comando: ${short}`;
}

function counts(parsed: HostEnvelope, clamped: number): MarkerSyncResult {
  return {
    created: parsed.created ?? 0,
    updated: parsed.updated ?? 0,
    unchanged: parsed.unchanged ?? 0,
    collisions: parsed.collisions ?? 0,
    clamped,
  };
}

export function isCepEnvironment(): boolean {
  return typeof window !== "undefined" && typeof window.__adobe_cep__ !== "undefined";
}

export class PremiereBridge implements NleBridge {
  private readonly cs: CSInterfaceHost;
  private ready = false;
  private mode: TimecodeMode = "media";
  private readonly listeners = new Set<(sequence: SequenceInfo | null) => void>();
  private timer: number | null = null;
  private signature = "";
  private latest: SequenceInfo | null = null;
  private emitted = false;
  private readonly errorListeners = new Set<(message: string | null) => void>();
  private hostError: string | null = null;
  private failures = 0;
  readonly pngExporter: PngExporter;

  /** `exporter` só existe para teste; no painel vale `window.cep.fs` (ou download, no navegador). */
  constructor(cs?: CSInterfaceHost, exporter?: PngExporter) {
    const cep = typeof window !== "undefined" ? window.cep : undefined;
    this.pngExporter = exporter ?? createPngExporter(cep?.fs, cep?.encoding?.Base64);
    if (cs) {
      this.cs = cs;
      return;
    }
    const Factory = window.CSInterface;
    if (!Factory) throw new Error("CSInterface não está disponível neste painel.");
    this.cs = new Factory();
  }

  setTimecodeMode(mode: TimecodeMode): void {
    this.mode = mode;
  }

  async getActiveSequence(): Promise<SequenceInfo | null> {
    const result = await this.invoke("getActiveSequenceInfo()");
    if (!result.ok) {
      if (result.error === "no_sequence" || result.error === "no_project") return null;
      throw new Error(translate(result.error));
    }
    if (!result.name || !result.timebaseTicks || result.zeroPointTicks == null) {
      throw new Error("Resposta inválida do Premiere.");
    }
    return describeSequence({
      name: result.name,
      id: result.id || result.name,
      zeroPointTicks: result.zeroPointTicks,
      timebaseTicks: result.timebaseTicks,
      playheadTicks: result.playheadTicks || "0",
      videoDisplayFormat:
        typeof result.videoDisplayFormat === "number" && result.videoDisplayFormat >= 0 ? result.videoDisplayFormat : null,
    });
  }

  async seekToMs(timecodeMs: number, offsetMs: number): Promise<void> {
    const sequence = await this.requireSequence();
    const placement = placeComment({
      timecodeMs,
      offsetMs,
      zeroPointTicks: BigInt(sequence.zeroPointTicks),
      ticksPerFrame: BigInt(sequence.ticksPerFrame),
      nominalFps: sequence.nominalFps,
      dropFrame: sequence.dropFrame,
      mode: this.mode,
    });
    const result = await this.invoke(`seekToTicks(${JSON.stringify(placement.ticks.toString())})`);
    if (!result.ok) throw new Error(translate(result.error));
  }

  async syncMarkers(comments: Comment[], offsetMs: number): Promise<MarkerSyncResult> {
    const sequence = await this.requireSequence();
    const payload = buildMarkerPayload(comments, sequence, offsetMs, this.mode);
    const result = await this.invoke(`syncLuluMarkers(${hostArgument({ markers: payload.markers })})`);
    if (!result.ok) throw new Error(translate(result.error));
    return counts(result, payload.clamped);
  }

  async updateMarker(comment: Comment, offsetMs: number): Promise<MarkerSyncResult> {
    const sequence = await this.requireSequence();
    const payload = buildMarkerPayload([comment], sequence, offsetMs, this.mode);
    const marker = payload.markers[0];
    if (!marker) throw new Error("Comentário inválido.");
    const result = await this.invoke(`updateSingleMarker(${hostArgument({ marker })})`);
    if (!result.ok) throw new Error(translate(result.error));
    return counts(result, payload.clamped);
  }

  async listLuluMarkerIds(): Promise<string[]> {
    const result = await this.invoke("luluListMarkerIds()");
    if (!result.ok) throw new Error(translate(result.error));
    if (!Array.isArray(result.ids)) throw new Error("Resposta inválida do Premiere.");
    return result.ids.filter((id): id is string => typeof id === "string" && id.length > 0);
  }

  async removeLuluMarkers(ids: string[]): Promise<number> {
    const clean = ids.filter((id) => typeof id === "string" && id.length > 0);
    if (clean.length === 0) return 0;
    const result = await this.invoke(`luluRemoveMarkers(${hostArgument({ ids: clean })})`);
    if (!result.ok) throw new Error(translate(result.error));
    if ((result.failed ?? 0) > 0) {
      throw new Error(`O Premiere não conseguiu remover ${result.failed} marcador(es) da Lulu.`);
    }
    return result.removed ?? 0;
  }

  onSequenceChange(listener: (sequence: SequenceInfo | null) => void): () => void {
    this.listeners.add(listener);
    if (this.emitted) listener(this.latest);
    if (this.timer === null) {
      void this.poll();
      this.timer = window.setInterval(() => void this.poll(), 1000);
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.timer !== null) {
        window.clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  onHostError(listener: (message: string | null) => void): () => void {
    this.errorListeners.add(listener);
    listener(this.hostError);
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  private setHostError(message: string | null): void {
    if (message === this.hostError) return;
    this.hostError = message;
    for (const listener of this.errorListeners) listener(message);
  }

  private async requireSequence(): Promise<SequenceInfo> {
    const sequence = await this.getActiveSequence();
    if (!sequence) throw new Error("Nenhuma sequência ativa no Premiere.");
    return sequence;
  }

  private async ensure(): Promise<void> {
    if (this.ready) return;
    const ping = await evalHost(this.cs, "typeof luluHostPing === 'function' ? luluHostPing() : 'missing'").catch(() => "missing");
    if (ping.trim() !== "ok") {
      const root = this.cs.getSystemPath("extension").replace(/\\/g, "/");
      if (!root) throw new Error("Não encontrei a pasta da extensão no Premiere.");
      await evalHost(this.cs, `$.evalFile(new File(${JSON.stringify(`${root}/host/index.jsx`)}))`);
      const again = await evalHost(this.cs, "typeof luluHostPing === 'function' ? luluHostPing() : 'missing'");
      if (again.trim() !== "ok") throw new HostCommError();
    }
    this.ready = true;
  }

  private async invoke(script: string): Promise<HostEnvelope> {
    await this.ensure();
    return parseHost(await evalHost(this.cs, script));
  }

  private async poll(): Promise<void> {
    try {
      const sequence = await this.getActiveSequence();
      this.failures = 0;
      this.setHostError(null);
      const signature = sequence
        ? `${sequence.id}|${sequence.playheadTicks}|${sequence.zeroPointTicks}|${sequence.timebaseTicks}|${sequence.dropFrame}`
        : "none";
      if (this.emitted && signature === this.signature) return;
      this.signature = signature;
      this.latest = sequence;
      this.emitted = true;
      for (const listener of this.listeners) listener(sequence);
    } catch (error) {
      // O Premiere às vezes recusa um eval enquanto renderiza: uma falha isolada mantém o último estado. Duas seguidas
      // (cerca de 2 s) viram aviso no painel, em vez de parecer "nenhuma sequência ativa".
      this.failures += 1;
      if (this.failures >= 2) this.setHostError(error instanceof Error ? error.message : HOST_COMM_ERROR);
    }
  }
}
