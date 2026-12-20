// Tipos do main.js (CommonJS) só para os testes. Não vai no pacote.
export interface CallSpec {
  scope: "resolve" | "has-project" | "project" | "has-timeline" | "timeline";
  fn?: string;
  args: Array<(value: unknown) => boolean>;
}
export type Envelope = { ok: true; data: unknown } | { ok: false; error: string };
export interface ConnectionState {
  resolve: unknown;
  error: string | null;
  enqueue: <T>(task: () => Promise<T>) => Promise<T>;
}
export const PLUGIN_ID: string;
export const CHANNEL_CALL: string;
export const CHANNEL_OPEN: string;
export const CHANNEL_CHOOSE_FOLDER: string;
export const CHANNEL_SAVE_PNG: string;
export const ALLOWED_CHANNELS: string[];
export const CONTENT_SECURITY_POLICY: string;
export const PNG_MAX_BYTES: number;
export const MSG_NO_RESOLVE: string;
export const MSG_NO_TIMELINE: string;
export const ALLOWED_METHODS: string[];
export function nativeModuleCandidates(platform: string, env: Record<string, string | undefined>, baseDir: string): string[];
export function validateCall(method: unknown, args: unknown): { ok: true; spec: CallSpec } | { ok: false; error: string };
export function isAllowedExternalUrl(value: unknown): boolean;
export function runCall(resolve: unknown, spec: CallSpec, args: unknown[]): Promise<unknown>;
export function createQueue(): <T>(task: () => Promise<T>) => Promise<T>;
export function handleCall(state: ConnectionState, payload: unknown): Promise<Envelope>;
export function loadNativeModule(candidates: string[], load: (file: string) => unknown, exists: (file: string) => boolean): unknown;
export function connectToResolve(native: unknown): Promise<{ resolve: unknown; error: string | null }>;
export function isAllowedNetworkRequest(url: unknown, resourceType?: string): boolean;
export function validatePngFileName(name: unknown): { ok: true } | { ok: false; error: string };
export function decodePngBase64(base64: unknown): { ok: true; bytes: Buffer } | { ok: false; error: string };
export function isDirectChildOf(folder: string, target: string): boolean;
export interface ExportEvent {
  sender: unknown;
}
export interface ExportServiceDeps {
  dialog: { showOpenDialog(window: unknown, options: { properties: string[] }): Promise<{ canceled: boolean; filePaths: string[] }> };
  fs: { promises: typeof import("node:fs").promises };
  randomUUID: () => string;
  getWindow: () => { webContents: unknown } | null;
}
export interface ExportService {
  chooseFolder(event: ExportEvent): Promise<Envelope>;
  savePng(event: ExportEvent, payload: unknown): Promise<Envelope>;
  folderCount(): number;
}
export function createExportService(deps: ExportServiceDeps): ExportService;
