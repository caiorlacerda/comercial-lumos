import type { AppSettings } from "../storage";
import type { UserKind } from "../api/types";
import { formatPairingCode } from "../api/pairing";
import { Logo } from "./Logo";

export interface PairingView {
  code: string;
  authorizeUrl: string;
  expiresAt: string;
}

interface LoginScreenProps {
  settings: AppSettings;
  onSettings: (settings: AppSettings) => void;
  demoEnabled: boolean;
  onDemoEnabled: (enabled: boolean) => void;
  demoRole: UserKind;
  onDemoRole: (role: UserKind) => void;
  pairing: PairingView | null;
  busy: boolean;
  error: string | null;
  onStart: () => void;
  onCancelPairing: () => void;
  onOpenAuthorize: () => void;
  onEnterDemo: () => void;
}

function expiresLabel(iso: string): string | null {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(time));
  return `Expira às ${formatted}`;
}

export function LoginScreen(props: LoginScreenProps) {
  const expiry = props.pairing ? expiresLabel(props.pairing.expiresAt) : null;
  return (
    <main className="lulu-login">
      <div className="lulu-login-hero">
        <Logo size={36} />
        <div>
          <p className="lulu-kicker">Produtora Lumos</p>
          <h1 className="lulu-title">Lulu Revisão</h1>
        </div>
      </div>
      <p className="lulu-subtitle">Comentários da Lulu no playhead do Premiere, com marcadores na timeline.</p>

      <section className="lulu-card" aria-labelledby="lulu-login-title">
        <h2 id="lulu-login-title" className="lulu-title">
          {props.pairing ? "Código de pareamento" : "Entrar"}
        </h2>
        {props.pairing ? (
          <>
            <p className="lulu-code" aria-live="polite">
              {formatPairingCode(props.pairing.code)}
            </p>
            <p className="lulu-help">
              Confirme este código no navegador. Equipe e freelas usam o mesmo acesso.
            </p>
            <p className="lulu-status" role="status">
              Aguardando autorização… {expiry ?? ""}
            </p>
            <div className="lulu-actions">
              <button type="button" className="lulu-button" onClick={props.onOpenAuthorize}>
                Abrir o navegador de novo
              </button>
              <button type="button" className="lulu-ghost" onClick={props.onCancelPairing}>
                Cancelar
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="lulu-help">Equipe interna e acesso freela entram com a conta da Lulu.</p>
            <div className="lulu-actions">
              <button type="button" className="lulu-button" onClick={props.onStart} disabled={props.busy || props.demoEnabled}>
                {props.busy ? "Abrindo a Lulu…" : "Entrar com Lulu"}
              </button>
            </div>
          </>
        )}
        {props.error ? (
          <p className="lulu-banner" role="alert">
            {props.error}
          </p>
        ) : null}
      </section>

      <section className="lulu-card">
        <label className="lulu-check">
          <input
            type="checkbox"
            checked={props.demoEnabled}
            onChange={(event) => props.onDemoEnabled(event.target.checked)}
          />
          Modo demonstração (offline)
        </label>
        <p className="lulu-help">
          Usa projetos de exemplo neste painel, sem falar com o servidor. Se o painel estiver no Premiere, os marcadores de exemplo ainda vão para a sequência.
        </p>
        {props.demoEnabled ? (
          <>
            <p className="lulu-label">Ver como</p>
            <div className="lulu-segment" role="group" aria-label="Tipo de acesso na demonstração">
              <button type="button" aria-pressed={props.demoRole === "equipe"} onClick={() => props.onDemoRole("equipe")}>
                Equipe
              </button>
              <button type="button" aria-pressed={props.demoRole === "freela"} onClick={() => props.onDemoRole("freela")}>
                Acesso Freela
              </button>
            </div>
            <div className="lulu-actions">
              <button type="button" className="lulu-button" onClick={props.onEnterDemo}>
                Entrar na demonstração
              </button>
            </div>
          </>
        ) : null}
      </section>

      <details className="lulu-details">
        <summary>Servidor da API</summary>
        <label className="lulu-field">
          <span>URL base</span>
          <input
            value={props.settings.baseUrl}
            spellCheck={false}
            onChange={(event) => props.onSettings({ ...props.settings, baseUrl: event.target.value })}
          />
        </label>
        <label className="lulu-field">
          <span>Chave anon (opcional)</span>
          <input
            value={props.settings.anonKey}
            spellCheck={false}
            onChange={(event) => props.onSettings({ ...props.settings, anonKey: event.target.value })}
          />
        </label>
      </details>
    </main>
  );
}
