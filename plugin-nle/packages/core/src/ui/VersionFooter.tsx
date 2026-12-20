import { installerVersionLabel, uiVersionLabel, type LoaderInfo } from "../loaderInfo";

interface VersionFooterProps {
  hostLabel: string;
  info: LoaderInfo | null;
}

/** Rodapé do painel: editor suportado + versão da interface (online/local) e do instalador + botão de recarregar. */
export function VersionFooter({ hostLabel, info }: VersionFooterProps) {
  return (
    <footer className="lulu-footer">
      <span>
        {hostLabel}
        {info ? (
          <>
            {" · "}
            <span className="lulu-footer-versions" title="Versão da interface (atualizada sozinha) e do instalador (parte nativa)">
              {uiVersionLabel(info)} · {installerVersionLabel(info)}
            </span>
          </>
        ) : null}
      </span>
      {info ? (
        <button type="button" className="lulu-ghost" onClick={info.reload} title="Recarrega o painel e procura uma interface mais nova">
          Verificar atualização
        </button>
      ) : null}
    </footer>
  );
}
