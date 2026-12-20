/** Ponte exposta pelo preload.js (contextBridge) dentro do Resolve. */
export type ResolveEnvelope = { ok: true; data: unknown } | { ok: false; error: string };

export interface LuluResolveBridge {
  isResolve: true;
  call(method: string, args: unknown[]): Promise<ResolveEnvelope>;
  openExternal(url: string): Promise<ResolveEnvelope>;
}

declare global {
  interface Window {
    luluResolve?: LuluResolveBridge;
  }
}
