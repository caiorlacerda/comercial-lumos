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
