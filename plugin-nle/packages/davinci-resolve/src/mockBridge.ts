import {
  buildMarkerPayload,
  makeSequence,
  placeComment,
  planMarkerUpsert,
  type Comment,
  type DesiredMarker,
  type MarkerSyncResult,
  type NleBridge,
  type PngExporter,
  type SequenceInfo,
  type TimecodeMode,
} from "@lulu/core";

import { createDownloadPngExporter } from "./resolve/exporter";

/** Timeline fictícia para desenvolver o painel em qualquer navegador, sem o DaVinci Resolve. */
export class MockNleBridge implements NleBridge {
  private sequence: SequenceInfo;
  private readonly markers = new Map<string, DesiredMarker>();
  private readonly listeners = new Set<(sequence: SequenceInfo | null) => void>();
  private mode: TimecodeMode = "media";
  /** No navegador cada PNG vira um download (não há pasta de verdade). */
  readonly pngExporter?: PngExporter = createDownloadPngExporter();

  constructor() {
    this.sequence = makeSequence({
      name: "Comercial_Verao_v03",
      id: "timeline-demo-comercial",
      fpsId: "23.976",
      zeroFrames: 24 * 3600,
      dropFrame: false,
    });
  }

  setTimecodeMode(mode: TimecodeMode): void {
    this.mode = mode;
  }

  async getActiveSequence(): Promise<SequenceInfo | null> {
    return { ...this.sequence };
  }

  async seekToMs(timecodeMs: number, offsetMs: number): Promise<void> {
    const placement = placeComment({
      timecodeMs,
      offsetMs,
      zeroPointTicks: BigInt(this.sequence.zeroPointTicks),
      ticksPerFrame: BigInt(this.sequence.ticksPerFrame),
      nominalFps: this.sequence.nominalFps,
      dropFrame: this.sequence.dropFrame,
      mode: this.mode,
    });
    this.sequence = { ...this.sequence, playheadTicks: placement.ticks.toString() };
    this.emit();
  }

  async syncMarkers(comments: Comment[], offsetMs: number): Promise<MarkerSyncResult> {
    return this.apply(comments, offsetMs);
  }

  async updateMarker(comment: Comment, offsetMs: number): Promise<MarkerSyncResult> {
    return this.apply([comment], offsetMs);
  }

  async listLuluMarkerIds(): Promise<string[]> {
    return [...this.markers.keys()];
  }

  async removeLuluMarkers(commentIds: string[]): Promise<number> {
    let removed = 0;
    for (const id of commentIds) if (this.markers.delete(id)) removed += 1;
    return removed;
  }

  onSequenceChange(listener: (sequence: SequenceInfo | null) => void): () => void {
    this.listeners.add(listener);
    listener({ ...this.sequence });
    return () => {
      this.listeners.delete(listener);
    };
  }

  private apply(comments: Comment[], offsetMs: number): MarkerSyncResult {
    const payload = buildMarkerPayload(comments, this.sequence, offsetMs, this.mode);
    const existing = [...this.markers.values()].map((marker) => ({
      commentId: marker.commentId,
      name: marker.name,
      comments: marker.comments,
      colorIndex: marker.colorIndex,
      ticks: marker.ticks,
    }));
    const plan = planMarkerUpsert(existing, payload.markers);
    for (const marker of [...plan.create, ...plan.update]) this.markers.set(marker.commentId, marker);
    return {
      created: plan.create.length,
      updated: plan.update.length,
      unchanged: plan.unchanged.length,
      collisions: 0,
      clamped: payload.clamped,
    };
  }

  private emit(): void {
    const snapshot = { ...this.sequence };
    for (const listener of this.listeners) listener(snapshot);
  }
}
