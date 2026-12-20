/**
 * O que o loader local (core/loader/lulu-loader.cjs) publica em window.__LULU_LOADER__: de onde veio a interface (online ou do instalador),
 * as versões e se o instalador (parte nativa) está desatualizado. Sem loader (vite dev, demonstração no navegador) não há nada a mostrar.
 */
export type UpdateState = "ok" | "installer-optional" | "installer-required";

export interface LoaderInfo {
  editor: "premiere" | "davinci";
  bridgeVersion: string;
  uiVersion: string;
  source: "online" | "local";
  /** Por que caiu no local ("ponte-desatualizada", "tempo-esgotado"…); vazio quando veio online. */
  reason: string;
  latestInstallerVersion: string;
  updateState: UpdateState;
  reload: () => void;
}

/** A página do plugin é sempre esta constante (nunca uma URL vinda do manifest). */
export const PLUGIN_PAGE_URL = "https://app.produtoralumos.com.br/plugin";

const SEMVER = /^\d+\.\d+\.\d+$/;

interface LoaderWindow {
  __LULU_LOADER__?: unknown;
  __LULU_UI_MOUNTED__?: boolean;
}

function text(value: unknown): string | null {
  return typeof value === "string" && SEMVER.test(value) ? value : null;
}

/** Lê e valida o que o loader publicou. Qualquer campo fora do esperado => null (não mostra versão nenhuma). */
export function readLoaderInfo(win: LoaderWindow | undefined = typeof window === "undefined" ? undefined : (window as LoaderWindow)): LoaderInfo | null {
  const raw = win?.__LULU_LOADER__;
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const bridgeVersion = text(value.bridgeVersion);
  const uiVersion = text(value.uiVersion);
  if (!bridgeVersion || !uiVersion) return null;
  const editor = value.editor === "premiere" || value.editor === "davinci" ? value.editor : null;
  const source = value.source === "online" || value.source === "local" ? value.source : null;
  const state =
    value.updateState === "ok" || value.updateState === "installer-optional" || value.updateState === "installer-required"
      ? value.updateState
      : null;
  if (!editor || !source || !state) return null;
  return {
    editor,
    bridgeVersion,
    uiVersion,
    source,
    reason: typeof value.reason === "string" ? value.reason.slice(0, 80) : "",
    latestInstallerVersion: text(value.latestInstallerVersion) ?? bridgeVersion,
    updateState: state,
    reload: typeof value.reload === "function" ? (value.reload as () => void) : () => undefined,
  };
}

/** O painel chama isto no FIM da inicialização: sem a marca, o loader entende que o código remoto falhou e volta ao local. */
export function markUiMounted(win: LoaderWindow | undefined = typeof window === "undefined" ? undefined : (window as LoaderWindow)): void {
  if (win) win.__LULU_UI_MOUNTED__ = true;
}

export function uiVersionLabel(info: LoaderInfo): string {
  if (info.source === "online") return `UI v${info.uiVersion} · atualizada online`;
  // Local por instalador antigo não é falta de internet: não chama de offline.
  return `UI v${info.uiVersion} · ${info.reason === "ponte-desatualizada" ? "local (instalador antigo)" : "local (offline)"}`;
}

export function installerVersionLabel(info: LoaderInfo): string {
  return `Instalador v${info.bridgeVersion}`;
}
