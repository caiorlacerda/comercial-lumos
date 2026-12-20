import type { LuluUser, UserKind } from "./api/types";
import type { TimecodeMode } from "./timecode/place";
import { framesToMsFromTimebase, msToFramesFromTimebase } from "./timecode/place";
import { DEFAULT_API_BASE_URL } from "./api/client";

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LiveSession {
  mode: "live";
  token: string;
  expiresAt: string | null;
  user: LuluUser;
}

export interface DemoSession {
  mode: "demo";
  role: UserKind;
}

export type Session = LiveSession | DemoSession;

export interface AppSettings {
  baseUrl: string;
  anonKey: string;
}

export interface CalibrationRecord {
  v: 1;
  offsetMs: number;
  unit: "seconds" | "frames";
  mode: TimecodeMode;
}

const SESSION_KEY = "lulu.v1.session";
const SETTINGS_KEY = "lulu.v1.settings";

export function createMemoryStore(initial?: Record<string, string>): KeyValueStore {
  const values = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

export function createBrowserStore(): KeyValueStore {
  try {
    const storage = window.localStorage;
    const probe = "lulu.v1.probe";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return storage;
  } catch {
    return createMemoryStore();
  }
}

export function calibrationKey(sequenceId: string, versionId: string): string {
  return `lulu.v1.calibration.${encodeURIComponent(sequenceId)}.${encodeURIComponent(versionId)}`;
}

function readJson(store: KeyValueStore, key: string): unknown {
  const raw = store.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function loadSession(store: KeyValueStore, now = Date.now()): Session | null {
  const value = readJson(store, SESSION_KEY);
  if (!isRecord(value)) return null;
  if (value.mode === "demo" && (value.role === "equipe" || value.role === "freela")) {
    return { mode: "demo", role: value.role };
  }
  if (value.mode !== "live" || typeof value.token !== "string" || !value.token) return null;
  if (!isRecord(value.user) || typeof value.user.id !== "string") return null;
  if (value.user.kind !== "equipe" && value.user.kind !== "freela") return null;
  const expiresAt = typeof value.expiresAt === "string" ? value.expiresAt : null;
  if (expiresAt) {
    const expires = Date.parse(expiresAt);
    if (Number.isFinite(expires) && expires <= now) return null;
  }
  return {
    mode: "live",
    token: value.token,
    expiresAt,
    user: {
      id: value.user.id,
      name: typeof value.user.name === "string" ? value.user.name : "",
      email: typeof value.user.email === "string" ? value.user.email : "",
      kind: value.user.kind,
    },
  };
}

export function saveSession(store: KeyValueStore, session: Session): void {
  store.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(store: KeyValueStore): void {
  store.removeItem(SESSION_KEY);
}

export function defaultSettings(): AppSettings {
  return { baseUrl: DEFAULT_API_BASE_URL, anonKey: "" };
}

export function loadSettings(store: KeyValueStore): AppSettings {
  const value = readJson(store, SETTINGS_KEY);
  if (!isRecord(value)) return defaultSettings();
  const baseUrl = typeof value.baseUrl === "string" && value.baseUrl.trim() ? value.baseUrl.trim() : DEFAULT_API_BASE_URL;
  const anonKey = typeof value.anonKey === "string" ? value.anonKey : "";
  return { baseUrl, anonKey };
}

export function saveSettings(store: KeyValueStore, settings: AppSettings): void {
  store.setItem(
    SETTINGS_KEY,
    JSON.stringify({
      baseUrl: settings.baseUrl.trim() || DEFAULT_API_BASE_URL,
      anonKey: settings.anonKey.trim(),
    }),
  );
}

export function defaultCalibration(): CalibrationRecord {
  return { v: 1, offsetMs: 0, unit: "frames", mode: "media" };
}

export function loadCalibration(store: KeyValueStore, sequenceId: string, versionId: string): CalibrationRecord {
  const value = readJson(store, calibrationKey(sequenceId, versionId));
  if (!isRecord(value)) return defaultCalibration();
  const offsetMs = typeof value.offsetMs === "number" && Number.isFinite(value.offsetMs) ? value.offsetMs : 0;
  const unit = value.unit === "seconds" || value.unit === "frames" ? value.unit : "frames";
  const mode = value.mode === "absolute" || value.mode === "media" ? value.mode : "media";
  return { v: 1, offsetMs, unit, mode };
}

export function saveCalibration(
  store: KeyValueStore,
  sequenceId: string,
  versionId: string,
  record: CalibrationRecord,
): void {
  store.setItem(calibrationKey(sequenceId, versionId), JSON.stringify({ ...record, v: 1 }));
}

export function formatOffsetDraft(offsetMs: number, unit: CalibrationRecord["unit"], ticksPerFrame: bigint): string {
  if (unit === "seconds") {
    const seconds = offsetMs / 1000;
    if (!Number.isFinite(seconds)) return "0";
    return String(Math.round(seconds * 1000) / 1000);
  }
  return String(msToFramesFromTimebase(offsetMs, ticksPerFrame));
}

export function parseOffsetDraft(
  draft: string,
  unit: CalibrationRecord["unit"],
  ticksPerFrame: bigint,
): number | null {
  const normalized = draft.trim().replace(",", ".");
  if (normalized === "" || normalized === "-" || normalized === "." || normalized === "-.") return null;
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  const maxMs = 48 * 60 * 60 * 1000;
  const ms = unit === "frames" ? framesToMsFromTimebase(value, ticksPerFrame) : value * 1000;
  if (!Number.isFinite(ms)) return null;
  if (Math.abs(ms) > maxMs) return Math.sign(ms) * maxMs;
  return ms;
}
