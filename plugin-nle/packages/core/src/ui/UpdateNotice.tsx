import { useState } from "react";
import { PLUGIN_PAGE_URL, type LoaderInfo } from "../loaderInfo";

interface UpdateNoticeProps {
  info: LoaderInfo | null;
  /** O mesmo openExternal do painel (navegador do sistema). Só recebe PLUGIN_PAGE_URL. */
  openExternal: (url: string) => void;
}

/** Aviso de instalador (parte nativa) desatualizado: discreto e dispensável se opcional; fixo e claro se obrigatório. */
export function UpdateNotice({ info, openExternal }: UpdateNoticeProps) {
  const [dismissed, setDismissed] = useState(false);
  if (!info || info.updateState === "ok") return null;

  if (info.updateState === "installer-required") {
    return (
      <div className="lulu-update is-required" role="alert">
        <p>
          Esta versão do instalador do plugin está desatualizada. Baixe e instale a v{info.latestInstallerVersion} em
          app.produtoralumos.com.br/plugin.
        </p>
        <button type="button" className="lulu-button" onClick={() => openExternal(PLUGIN_PAGE_URL)}>
          Abrir página do plugin
        </button>
      </div>
    );
  }

  if (dismissed) return null;
  return (
    <div className="lulu-update" role="status">
      <p>Nova versão do instalador v{info.latestInstallerVersion} disponível.</p>
      <div className="lulu-actions">
        <button type="button" className="lulu-ghost" onClick={() => openExternal(PLUGIN_PAGE_URL)}>
          Baixar em /plugin
        </button>
        <button type="button" className="lulu-ghost" aria-label="Dispensar aviso" onClick={() => setDismissed(true)}>
          Fechar
        </button>
      </div>
    </div>
  );
}
