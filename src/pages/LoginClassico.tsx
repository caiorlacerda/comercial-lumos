import SenhaInput from '@/components/common/SenhaInput';
import { lerManterConectado, definirManterConectado } from '@/lib/sessao';
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useNavigate, useLocation } from 'react-router-dom';
import { consumirDestinoDoLogin } from '@/lib/linkDaTarefa';
import { CircleCheck, LogIn } from 'lucide-react';
import { sugerirDominio } from '@/lib/fornecedorDados';
import { useTheme } from '@/context/ThemeContext';
import { clsx } from 'clsx';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [manter, setManter] = useState(lerManterConectado);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timeoutMessage, setTimeoutMessage] = useState(false);
  // "Esqueci minha senha": form embutido no card. A resposta é sempre a mesma
  // (genérica), independente do e-mail existir — quem decide o que enviar é a
  // edge function forgot-password (redefinição ou reenvio de convite).
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSending, setForgotSending] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  // E-mail para o qual o pedido foi enviado (o texto do momento do envio, não o campo atual).
  const [forgotSentTo, setForgotSentTo] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const { theme } = useTheme();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('timeout') === 'true') {
      setTimeoutMessage(true);
    }
  }, [location]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      definirManterConectado(manter);
      try { localStorage.setItem('lumos_last_activity', Date.now().toString()); } catch { /* ignora */ }
      navigate(consumirDestinoDoLogin());
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail.trim() || forgotSending) return;
    const enviadoPara = forgotEmail.trim();
    setForgotSending(true);
    // Best-effort: mesmo se a função falhar, mostramos a mensagem genérica
    // (não dá pra saber daqui se o e-mail existe, e é assim que deve ser).
    await supabase.functions.invoke('forgot-password', { body: { email: enviadoPara } }).catch(() => {});
    setForgotSending(false);
    setForgotSentTo(enviadoPara);
    setForgotSent(true);
  };

  // Sugestão de erro de digitação só no cliente (lista fixa de domínios comuns): não consulta o banco,
  // então não revela se o e-mail existe.
  const sugestaoDeEmail = sugerirDominio(forgotEmail);

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-lumos-bg px-4 transition-colors duration-300">
      <div className="w-full max-w-md animate-in fade-in zoom-in-95 duration-700">
        {/* Logo/Brand */}
        <div className="text-center mb-10 flex flex-col items-center">
          <img 
            src={theme === 'dark' ? "/logo/Logotipo-Branco-Alpha.svg" : "/logo/Logotipo-Preto-Alpha.svg"} 
            alt="Lumos Logo" 
            className="h-14 transition-all duration-300" 
          />
        </div>

        {/* Login Card */}
        <div className="bg-lumos-surface border border-lumos-border rounded-lumos p-10 shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-1 bg-lumos-yellow" />
          
          <h2 className="text-2xl font-black mb-8 flex items-center gap-3 text-lumos-text-primary tracking-tight">
            <LogIn className="w-6 h-6 text-lumos-yellow" />
            Entrar
          </h2>

          {timeoutMessage && (
            <div className="mb-6 p-4 bg-lumos-yellow/10 border border-lumos-yellow/30 rounded-lumos text-lumos-yellow text-xs font-bold animate-in fade-in slide-in-from-top-2">
              Sua sessão expirou por inatividade. Por favor, faça login novamente.
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-6">
            <div>
              <label className="block text-[10px] font-black text-lumos-text-secondary uppercase tracking-widest mb-2">
                E-mail
              </label>
              <input
                type="email"
                name="email"
                id="login-email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input-lumos w-full h-12"
                placeholder="seu@email.com"
              />
            </div>

            <div>
              <label className="block text-[10px] font-black text-lumos-text-secondary uppercase tracking-widest mb-2">
                Senha
              </label>
              <SenhaInput
                name="password"
                id="login-senha"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-lumos w-full h-12"
                placeholder="••••••••"
              />
            </div>

            <label className="group flex cursor-pointer select-none items-center gap-2.5 text-xs font-semibold text-lumos-text-secondary hover:text-lumos-text-primary">
              <span className="relative inline-flex h-[18px] w-[18px] flex-shrink-0">
                <input type="checkbox" checked={manter} onChange={(e) => setManter(e.target.checked)}
                  className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer appearance-none rounded-[5px] opacity-0" />
                <span className="pointer-events-none absolute inset-0 rounded-[5px] border border-lumos-border bg-lumos-bg transition-colors peer-checked:border-[#efc700] peer-checked:bg-[#efc700] peer-focus-visible:ring-2 peer-focus-visible:ring-[#efc700]/60" />
                <svg viewBox="0 0 16 16" className="pointer-events-none absolute inset-0 m-auto h-3 w-3 text-[#161616] opacity-0 transition-opacity peer-checked:opacity-100" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M3 8.5l3.2 3.2L13 4.8" />
                </svg>
              </span>
              Manter conectado neste aparelho
            </label>

            {error && (
              <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-lumos text-red-500 text-sm font-medium animate-in shake-in duration-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full flex items-center justify-center gap-2 h-12 text-sm font-black uppercase tracking-widest shadow-lg shadow-lumos-yellow/20"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-black/20 border-t-black rounded-full animate-spin" />
              ) : (
                'Acessar Painel'
              )}
            </button>
          </form>

          {/* Entrada do robô de testes — SÓ em dev (import.meta.env.DEV) e só se
              .env.local tiver VITE_TEST_EMAIL/VITE_TEST_PASSWORD. Nunca aparece
              em produção nem em preview: o build da Vercel não é DEV e não tem
              essas variáveis. Serve pra IA testar logada sem tocar em senha. */}
          {import.meta.env.DEV && import.meta.env.VITE_TEST_EMAIL && import.meta.env.VITE_TEST_PASSWORD && (
            <button
              type="button"
              onClick={async () => {
                const { error } = await supabase.auth.signInWithPassword({
                  email: import.meta.env.VITE_TEST_EMAIL as string,
                  password: import.meta.env.VITE_TEST_PASSWORD as string,
                });
                if (error) setError('Robô de testes: ' + error.message);
                else navigate(consumirDestinoDoLogin());
              }}
              className="mt-3 w-full h-10 text-xs font-black uppercase tracking-widest border border-dashed border-lumos-yellow/50 text-lumos-yellow rounded-lumos hover:bg-lumos-yellow/10"
            >
              🤖 Entrar como robô de testes
            </button>
          )}

          {/* Esqueci minha senha */}
          <div className="mt-5">
            {!forgotOpen ? (
              <button
                type="button"
                onClick={() => { setForgotOpen(true); setForgotEmail(email); setForgotSent(false); }}
                className="w-full text-center text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-yellow transition-colors underline underline-offset-4"
              >
                Esqueci minha senha
              </button>
            ) : forgotSent ? (
              <div
                role="status"
                aria-live="polite"
                className={clsx(
                  'p-4 border rounded-lumos text-xs font-bold animate-in fade-in slide-in-from-top-2',
                  // Fundo sólido nos dois temas (sem transparência) para manter o contraste.
                  theme === 'dark' ? 'bg-[#0f1f14] border-green-400/60 text-white' : 'bg-green-50 border-green-600 text-green-900',
                )}
              >
                <div className="flex gap-3">
                  <CircleCheck className={clsx('mt-0.5 h-4 w-4 flex-shrink-0', theme === 'dark' ? 'text-green-400' : 'text-green-700')} aria-hidden />
                  <p className="leading-relaxed">
                    Se <strong className="break-words font-black">{forgotSentTo}</strong> estiver cadastrado, o link chega em instantes (olhe o spam).
                    {' '}Se esse e-mail estiver errado, tente de novo com o e-mail em que você recebeu o convite da Lumos.
                  </p>
                </div>
                <button type="button" onClick={() => setForgotSent(false)} className="btn-secondary mt-4 w-full h-9 text-xs">
                  Usar outro e-mail
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgot} className="p-4 bg-lumos-bg/40 border border-lumos-border rounded-lumos space-y-3 animate-in fade-in slide-in-from-top-2">
                <p className="text-[11px] font-bold text-lumos-text-primary">Digite seu e-mail e enviamos um link pra criar uma senha nova.</p>
                <input
                id="forgot-email"
                  type="email"
                  required
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  className="input-lumos w-full h-10 text-sm"
                  placeholder="seu@email.com"
                  autoFocus
                />
                <p className="text-[11px] font-semibold text-lumos-text-secondary">Use o mesmo e-mail em que você recebeu o convite da Lumos.</p>
                {sugestaoDeEmail && (
                  <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 rounded-lumos border border-lumos-yellow bg-lumos-yellow/10 text-xs font-semibold text-lumos-text-primary">
                    <span className="min-w-0 break-words">Você quis dizer <strong className="font-black">{sugestaoDeEmail}</strong>?</span>
                    <button type="button" onClick={() => { setForgotEmail(sugestaoDeEmail); document.getElementById('forgot-email')?.focus(); }} className="btn-primary h-8 px-4 text-xs font-black flex-shrink-0">
                      Corrigir
                    </button>
                  </div>
                )}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setForgotOpen(false)} className="btn-secondary flex-1 h-9 text-xs">Cancelar</button>
                  <button type="submit" disabled={forgotSending} className="btn-primary flex-1 h-9 text-xs font-black flex items-center justify-center gap-2">
                    {forgotSending ? <div className="w-4 h-4 border-2 border-black/20 border-t-black rounded-full animate-spin" /> : 'Enviar link'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <p className="mt-6 text-center text-[10px] font-bold text-lumos-text-secondary uppercase tracking-tighter opacity-50">
            Acesso restrito a administradores Produtora Lumos.
          </p>
        </div>
      </div>
    </div>
  );
}
