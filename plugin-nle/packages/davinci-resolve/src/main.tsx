import { createRoot } from "react-dom/client";
import { markUiMounted } from "@lulu/core";
import { LuluApp } from "@lulu/core/ui";
import { createIpcResolveApi } from "./resolve/api";
import { createIpcPngExporter } from "./resolve/exporter";
import { MockNleBridge } from "./mockBridge";
import { ResolveBridge } from "./resolveBridge";
import type { LuluResolveBridge } from "./resolve";

const host: LuluResolveBridge | undefined = window.luluResolve?.isResolve ? window.luluResolve : undefined;

/** Chamada à API do Resolve pelo preload: devolve o dado ou lança com a mensagem do processo principal. */
function callResolve(method: string, args: unknown[]): Promise<unknown> {
  if (!host) return Promise.reject(new Error("Não consegui conectar ao DaVinci Resolve."));
  return host.call(method, args).then((envelope) => {
    if (!envelope.ok) throw new Error(envelope.error);
    return envelope.data;
  });
}

function openExternal(url: string): void {
  if (host) {
    void host.openExternal(url).then((envelope) => {
      if (!envelope.ok) console.warn("Lulu: não abri o navegador:", envelope.error);
    });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

const bridge = host
  ? new ResolveBridge(createIpcResolveApi(callResolve), { pngExporter: createIpcPngExporter(host) })
  : new MockNleBridge();

const root = document.getElementById("root");
if (!root) throw new Error("Elemento #root ausente.");

const reactRoot = createRoot(root);
const app = <LuluApp bridge={bridge} openExternal={openExternal} simulated={!host} hostName="resolve" />;

if (!host) {
  reactRoot.render(app);
} else {
  // Antes de abrir o painel, confere se o processo principal conseguiu falar com o Resolve. Sem o módulo nativo o painel
  // abre mesmo assim, só que com o aviso (nada de tela em branco nem processo derrubado).
  callResolve("GetProductName", []).then(
    () => reactRoot.render(app),
    (error: unknown) =>
      reactRoot.render(
        <div id="lulu-root" className="lulu-app">
          <p className="lulu-banner" role="alert">
            {error instanceof Error ? error.message : "Não consegui conectar ao DaVinci Resolve. Reinstale o plugin pelo instalador do pacote."}
          </p>
        </div>,
      ),
  );
}

// Marca de que a inicialização chegou ao fim: sem ela, o loader trata a interface remota como falha e volta à local.
markUiMounted();
