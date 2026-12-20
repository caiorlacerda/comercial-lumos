/** Ponte exposta pelo preload.js (contextBridge) dentro do Resolve. */
export type ResolveEnvelope = { ok: true; data: unknown } | { ok: false; error: string };

export interface LuluResolveBridge {
  isResolve: true;
  call(method: string, args: unknown[]): Promise<ResolveEnvelope>;
  openExternal(url: string): Promise<ResolveEnvelope>;
  /** Diálogo do sistema para escolher a pasta dos PNGs. data = { token, name } ou null se cancelou. Ausente em preload antigo. */
  chooseExportFolder?(): Promise<ResolveEnvelope>;
  /** Grava um PNG na pasta escolhida (token). data = { fileName } (nome final, nunca sobrescreve). Ausente em preload antigo. */
  savePngFile?(folderToken: string, fileName: string, base64: string): Promise<ResolveEnvelope>;
}

declare global {
  interface Window {
    luluResolve?: LuluResolveBridge;
  }
}
