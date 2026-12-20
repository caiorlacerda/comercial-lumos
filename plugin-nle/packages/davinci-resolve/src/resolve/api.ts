/** Marcador como o Resolve devolve em Timeline.GetMarkers (já com a chave convertida em número de quadro). */
export interface ResolveMarker {
  color: string;
  duration: number;
  note: string;
  name: string;
  customData: string;
}

/**
 * O pouco que o painel usa do DaVinci Resolve. A implementação real fala com o main.js por IPC (createIpcResolveApi);
 * os testes usam um Resolve falso.
 */
export interface ResolveApi {
  getCurrentPage(): Promise<string | null>;
  hasProject(): Promise<boolean>;
  hasTimeline(): Promise<boolean>;
  timelineName(): Promise<string>;
  timelineUniqueId(): Promise<string>;
  timelineStartFrame(): Promise<number | null>;
  timelineStartTimecode(): Promise<string | null>;
  timelineSetting(name: string): Promise<unknown>;
  projectSetting(name: string): Promise<unknown>;
  currentTimecode(): Promise<string | null>;
  setCurrentTimecode(timecode: string): Promise<boolean>;
  getMarkers(): Promise<Map<number, ResolveMarker>>;
  addMarker(frame: number, color: string, name: string, note: string, duration: number, customData: string): Promise<boolean>;
  deleteMarkerAtFrame(frame: number): Promise<boolean>;
}

export type ResolveCall = (method: string, args: unknown[]) => Promise<unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Chaves do Resolve podem vir como "96" ou "96.0". */
export function normalizeMarkers(raw: unknown): Map<number, ResolveMarker> {
  const markers = new Map<number, ResolveMarker>();
  if (!raw || typeof raw !== "object") return markers;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const frame = Number(key);
    if (!Number.isFinite(frame) || frame < 0 || !value || typeof value !== "object") continue;
    const entry = value as Record<string, unknown>;
    markers.set(Math.round(frame), {
      color: text(entry.color),
      duration: typeof entry.duration === "number" ? entry.duration : 1,
      note: text(entry.note),
      name: text(entry.name),
      customData: text(entry.customData),
    });
  }
  return markers;
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** Implementação sobre a ponte do preload: `call` devolve o dado ou lança com a mensagem do main.js. */
export function createIpcResolveApi(call: ResolveCall): ResolveApi {
  return {
    getCurrentPage: async () => optionalText(await call("GetCurrentPage", [])),
    hasProject: async () => (await call("ProjectManager.GetCurrentProject", [])) === true,
    hasTimeline: async () => (await call("Project.GetCurrentTimeline", [])) === true,
    timelineName: async () => text(await call("Timeline.GetName", [])),
    timelineUniqueId: async () => text(await call("Timeline.GetUniqueId", [])),
    timelineStartFrame: async () => {
      const value = await call("Timeline.GetStartFrame", []);
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    },
    timelineStartTimecode: async () => optionalText(await call("Timeline.GetStartTimecode", [])),
    timelineSetting: (name) => call("Timeline.GetSetting", [name]),
    projectSetting: (name) => call("Project.GetSetting", [name]),
    currentTimecode: async () => optionalText(await call("Timeline.GetCurrentTimecode", [])),
    setCurrentTimecode: async (timecode) => (await call("Timeline.SetCurrentTimecode", [timecode])) === true,
    getMarkers: async () => normalizeMarkers(await call("Timeline.GetMarkers", [])),
    addMarker: async (frame, color, name, note, duration, customData) =>
      (await call("Timeline.AddMarker", [frame, color, name, note, duration, customData])) === true,
    deleteMarkerAtFrame: async (frame) => (await call("Timeline.DeleteMarkerAtFrame", [frame])) === true,
  };
}
