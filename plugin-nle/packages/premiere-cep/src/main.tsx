import { createRoot } from "react-dom/client";
import { markUiMounted } from "@lulu/core";
import { LuluApp } from "@lulu/core/ui";
import { isCepEnvironment, PremiereBridge } from "./cepBridge";
import { MockNleBridge } from "./mockBridge";

const cep = isCepEnvironment();
const bridge = cep ? new PremiereBridge() : new MockNleBridge();

function openExternal(url: string): void {
  if (cep && window.CSInterface) {
    const host = new window.CSInterface();
    host.openURLInDefaultBrowser(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

const root = document.getElementById("root");
if (!root) throw new Error("Elemento #root ausente.");

createRoot(root).render(<LuluApp bridge={bridge} openExternal={openExternal} simulated={!cep} />);
// Marca de que a inicialização chegou ao fim: sem ela, o loader trata a interface remota como falha e volta à local.
markUiMounted();
