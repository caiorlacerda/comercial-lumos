import type { Comment } from "@lulu/core";
import type { ResolveApi, ResolveMarker } from "../src/resolve/api";

/** Resolve falso: guarda marcadores num mapa (1 por quadro, como o de verdade) e responde como a API real. */
export class FakeResolve implements ResolveApi {
  page: string | null = "edit";
  project = true;
  timeline = true;
  name = "Comercial_Verao_v03";
  id = "tl-1";
  frameRate: unknown = "24";
  projectFrameRate: unknown = "24";
  startTimecode: string | null = "01:00:00:00";
  startFrame: number | null = 86400;
  current: string | null = "01:00:00:00";
  seekAllowed = true;
  markers = new Map<number, ResolveMarker>();
  seeks: string[] = [];
  addCalls: number[] = [];
  deleteCalls: number[] = [];
  /** Quadros em que AddMarker recusa mesmo sem marcador visível (outro marcador "invisível" no Resolve). */
  blocked = new Set<number>();

  async getCurrentPage() { return this.page; }
  async hasProject() { return this.project; }
  async hasTimeline() { return this.timeline; }
  async timelineName() { return this.name; }
  async timelineUniqueId() { return this.id; }
  async timelineStartFrame() { return this.startFrame; }
  async timelineStartTimecode() { return this.startTimecode; }
  async timelineSetting(name: string) { return name === "timelineFrameRate" ? this.frameRate : null; }
  async projectSetting(name: string) { return name === "timelineFrameRate" ? this.projectFrameRate : null; }
  async currentTimecode() { return this.current; }
  async setCurrentTimecode(timecode: string) {
    if (!this.seekAllowed) return false;
    this.seeks.push(timecode);
    this.current = timecode;
    return true;
  }
  async getMarkers() { return new Map(this.markers); }
  async addMarker(frame: number, color: string, name: string, note: string, duration: number, customData: string) {
    this.addCalls.push(frame);
    if (this.markers.has(frame) || this.blocked.has(frame)) return false;
    this.markers.set(frame, { color, duration, note, name, customData });
    return true;
  }
  async deleteMarkerAtFrame(frame: number) {
    this.deleteCalls.push(frame);
    return this.markers.delete(frame);
  }

  /** Marcador do editor (sem customData da Lulu). */
  addManual(frame: number, color = "Blue", name = "Anotação do editor", note = "não mexer", customData = "") {
    this.markers.set(frame, { color, duration: 1, note, name, customData });
  }

  luluMarkers() {
    return [...this.markers.entries()].filter(([, m]) => m.customData.startsWith("lulu:")).sort((a, b) => a[0] - b[0]);
  }
}

export function comment(partial: Partial<Comment> & Pick<Comment, "id">): Comment {
  return {
    timecode_ms: 1000,
    author_name: "Ana",
    author_tipo: "equipe",
    body: "Olha este corte",
    resolved: false,
    created_at: "2026-12-18T12:00:00.000Z",
    annotations: [],
    replies: [],
    ...partial,
  };
}
