import {
  buildMarkerPayload,
  placeComment,
  type Comment,
  type MarkerSyncResult,
  type NleBridge,
  type SequenceInfo,
  type TimecodeMode,
} from "@lulu/core";
import type { ResolveApi } from "./resolve/api";
import { planResolveSync } from "./resolve/markers";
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

  constructor(private readonly api: ResolveApi) {}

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
    const run = this.queue.then(() => this.sync(comments, offsetMs));
    this.queue = run.catch(() => undefined);
    return run;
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
