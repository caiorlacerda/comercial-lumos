import {
  buildMarkerPayload,
  parseCustomDataIds,
  placeComment,
  type Comment,
  type MarkerSyncResult,
  type NleBridge,
  type PngExporter,
  type SequenceInfo,
  type TimecodeMode,
} from "@lulu/core";
import type { ResolveApi } from "./resolve/api";
import { isLuluMarker, planResolveSync } from "./resolve/markers";
import { describeResolveTimeline } from "./resolve/sequence";
import { applyResolvePlan } from "./resolve/sync";

export const MSG_OPEN_EDIT_PAGE = "Abra a página Edit do DaVinci Resolve para mover o playhead.";
export const MSG_NO_TIMELINE = "Nenhuma timeline ativa no DaVinci Resolve.";
const FRAME_RATE_SETTING = "timelineFrameRate";
/** Nestas páginas o Resolve não deixa mover o playhead da timeline (SetCurrentTimecode só vale em Cut, Edit, Color, Fairlight e Deliver). */
const PAGES_WITHOUT_PLAYHEAD = new Set(["media", "fusion"]);

async function attempt<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch {
    return fallback;
  }
}

export class ResolveBridge implements NleBridge {
  private mode: TimecodeMode = "media";
  private readonly listeners = new Set<(sequence: SequenceInfo | null) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private signature = "";
  private latest: SequenceInfo | null = null;
  private emitted = false;
  /** Sincronizações uma por vez: duas ao mesmo tempo leriam o mesmo estado e criariam marcador em dobro. */
  private queue: Promise<unknown> = Promise.resolve();

  /** Presente quando o painel sabe gravar PNG em pasta (IPC do Resolve) ou baixar pelo navegador (modo demonstração). */
  readonly pngExporter?: PngExporter;

  constructor(
    private readonly api: ResolveApi,
    options: { pngExporter?: PngExporter } = {},
  ) {
    if (options.pngExporter) this.pngExporter = options.pngExporter;
  }

  setTimecodeMode(mode: TimecodeMode): void {
    this.mode = mode;
  }

  async getActiveSequence(): Promise<SequenceInfo | null> {
    const { api } = this;
    if (!(await api.hasProject()) || !(await api.hasTimeline())) return null;
    const [name, id, frameRate, projectFrameRate, startTimecode, startFrame, currentTimecode] = await Promise.all([
      api.timelineName(),
      attempt(() => api.timelineUniqueId(), ""),
      attempt(() => api.timelineSetting(FRAME_RATE_SETTING), null),
      attempt(() => api.projectSetting(FRAME_RATE_SETTING), null),
      attempt(() => api.timelineStartTimecode(), null),
      attempt(() => api.timelineStartFrame(), null),
      // Páginas Media e Fusion não informam o playhead: cai para 0 sem falhar.
      attempt(() => api.currentTimecode(), null),
    ]);
    return describeResolveTimeline({ name, id, frameRate, projectFrameRate, startTimecode, startFrame, currentTimecode });
  }

  async seekToMs(timecodeMs: number, offsetMs: number): Promise<void> {
    const sequence = await this.requireSequence();
    const page = await attempt(() => this.api.getCurrentPage(), null);
    if (page && PAGES_WITHOUT_PLAYHEAD.has(page.toLowerCase())) throw new Error(MSG_OPEN_EDIT_PAGE);
    const placement = placeComment({
      timecodeMs,
      offsetMs,
      zeroPointTicks: BigInt(sequence.zeroPointTicks),
      ticksPerFrame: BigInt(sequence.ticksPerFrame),
      nominalFps: sequence.nominalFps,
      dropFrame: sequence.dropFrame,
      mode: this.mode,
    });
    // displayTimecode = quadros do início da timeline + quadros do comentário, no formato do editor (";" em drop frame).
    const moved = await this.api.setCurrentTimecode(placement.displayTimecode);
    if (!moved) throw new Error(MSG_OPEN_EDIT_PAGE);
  }

  syncMarkers(comments: Comment[], offsetMs: number): Promise<MarkerSyncResult> {
    return this.enqueue(() => this.sync(comments, offsetMs));
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Ids de comentário dos marcadores da Lulu (customData "lulu:<ids>") na timeline atual. Marcador do editor nunca entra. */
  listLuluMarkerIds(): Promise<string[]> {
    return this.enqueue(async () => {
      const found = new Set<string>();
      for (const marker of (await this.api.getMarkers()).values()) {
        if (!isLuluMarker(marker)) continue;
        for (const id of parseCustomDataIds(marker.customData)) found.add(id);
      }
      return [...found];
    });
  }

  /**
   * Apaga SÓ marcadores com customData "lulu:" que contenham algum dos ids. O marcador agrupado com um id a remover sai inteiro:
   * os outros ids dele voltam no syncMarkers seguinte (applyReconcile). Marcador sem customData da Lulu nunca é tocado,
   * mesmo com cor, nome ou nota parecidos. Devolve quantos marcadores foram apagados.
   */
  removeLuluMarkers(commentIds: string[]): Promise<number> {
    return this.enqueue(async () => {
      const wanted = new Set(commentIds.filter((id) => typeof id === "string" && id !== ""));
      if (wanted.size === 0) return 0;
      const markers = await this.api.getMarkers();
      const frames = [...markers.entries()]
        .filter(([, marker]) => isLuluMarker(marker) && parseCustomDataIds(marker.customData).some((id) => wanted.has(id)))
        .map(([frame]) => frame)
        .sort((a, b) => a - b);
      let removed = 0;
      for (const frame of frames) if (await this.api.deleteMarkerAtFrame(frame)) removed += 1;
      return removed;
    });
  }

  onSequenceChange(listener: (sequence: SequenceInfo | null) => void): () => void {
    this.listeners.add(listener);
    if (this.emitted) listener(this.latest);
    if (this.timer === null) {
      void this.poll();
      this.timer = setInterval(() => void this.poll(), 1000);
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.timer !== null) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  private async sync(comments: Comment[], offsetMs: number): Promise<MarkerSyncResult> {
    const sequence = await this.requireSequence();
    const payload = buildMarkerPayload(comments, sequence, offsetMs, this.mode);
    const existing = await this.api.getMarkers();
    const plan = planResolveSync({
      comments,
      desired: payload.markers,
      ticksPerFrame: BigInt(sequence.ticksPerFrame),
      existing,
    });
    const result = await applyResolvePlan(this.api, plan);
    return { ...result, clamped: payload.clamped };
  }

  private async requireSequence(): Promise<SequenceInfo> {
    const sequence = await this.getActiveSequence();
    if (!sequence) throw new Error(MSG_NO_TIMELINE);
    return sequence;
  }

  private async poll(): Promise<void> {
    try {
      const sequence = await this.getActiveSequence();
      const signature = sequence
        ? `${sequence.id}|${sequence.playheadTicks}|${sequence.zeroPointTicks}|${sequence.timebaseTicks}|${sequence.dropFrame}`
        : "none";
      if (this.emitted && signature === this.signature) return;
      this.signature = signature;
      this.latest = sequence;
      this.emitted = true;
      for (const listener of this.listeners) listener(sequence);
    } catch {
      // O Resolve às vezes recusa uma leitura enquanto renderiza. Mantém o último estado.
    }
  }
}
