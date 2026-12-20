import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, AlertTriangle, Plug } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/lib/supabase';
import { guardarDestinoDoLogin } from '@/lib/linkDaTarefa';
import { normalizarCodigoDoPlugin, mensagemDoErroDoPlugin } from '@/lib/pluginConectar';
import Button from '@/components/ui/Button';

const Moldura = ({ children }: { children: React.ReactNode }) => (
  <div className="min-h-screen bg-lumos-bg text-lumos-text-primary flex items-center justify-center p-5"
    style={{ paddingTop: 'max(1.25rem, env(safe-area-inset-top))', paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}>
    <div className="w-full max-w-md">
      <div className="flex justify-center mb-6">
        <img src="/logo-lumos.svg" width={56} height={56} alt="Lumos" />
      </div>
      <div className="bg-lumos-surface border border-lumos-border rounded-lumos p-6 text-center">{children}</div>
      <p className="mt-4 text-center text-xs text-lumos-text-secondary">
        Precisa instalar o plugin?{' '}
        <Link to="/plugin" className="font-semibold underline underline-offset-2 hover:text-lumos-text-primary">Veja o guia e baixe aqui</Link>
      </p>
    </div>
  </div>
);

/**
 * /plugin/conectar?code=LULU-XXXX — a pessoa (equipe ou freela) confere o código mostrado no plugin do Premiere Pro /
 * DaVinci Resolve e autoriza. Fica FORA de AuthWrapper e FreelaWrapper de propósito: AuthWrapper manda freela para
 * /freela e FreelaWrapper manda equipe para /, e esta tela atende os dois. Nunca autoriza sozinha: sempre exige o clique.
 */
export default function PluginConectar() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, profile, loading, profileChecked, signOut } = useAuth();
  const codigo = useMemo(() => normalizarCodigoDoPlugin(params.get('code')), [params]);

  const [enviando, setEnviando] = useState(false);
  const [feito, setFeito] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Sem login: guarda para onde ir depois de entrar (só /plugin/conectar?code=… é aceito pelo login).
  useEffect(() => {
    if (!loading && profileChecked && !user && codigo) guardarDestinoDoLogin('/plugin/conectar', `?code=${codigo}`);
  }, [loading, profileChecked, user, codigo]);

  const entrar = () => {
    if (codigo) guardarDestinoDoLogin('/plugin/conectar', `?code=${codigo}`);
    navigate('/login');
  };

  const autorizar = async () => {
    if (!codigo || enviando) return;
    setEnviando(true); setErro(null);
    try {
      const { error } = await supabase.functions.invoke('plugin-auth-authorize', { body: { code: codigo } });
      if (error) {
        // O motivo ('codigo_expirado', 'sem_permissao'…) vem no corpo da resposta, não na mensagem do erro.
        const resposta = (error as { context?: Response }).context;
        const corpo = await resposta?.json?.().catch(() => null);
        setErro(mensagemDoErroDoPlugin(corpo?.error));
      } else {
        setFeito(true);
      }
    } catch {
      setErro(mensagemDoErroDoPlugin(null));
    } finally {
      setEnviando(false);
    }
  };

  if (loading || !profileChecked) {
    return <Moldura><p className="text-sm text-lumos-text-secondary">Carregando…</p></Moldura>;
  }

  if (!codigo) {
    return (
      <Moldura>
        <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-lumos-yellow" aria-hidden />
        <h1 className="text-lg font-bold mb-2">Link inválido</h1>
        <p className="text-sm text-lumos-text-secondary">
          Link inválido. Abra o plugin no Premiere Pro ou no DaVinci Resolve e clique em conectar de novo.
        </p>
      </Moldura>
    );
  }

  if (!user) {
    return (
      <Moldura>
        <Plug className="mx-auto mb-3 h-8 w-8 text-lumos-yellow" aria-hidden />
        <h1 className="text-lg font-bold mb-2">Conectar o plugin</h1>
        <p className="text-sm text-lumos-text-secondary mb-5">Entre com sua conta do app Lulu para conectar o plugin.</p>
        <div className="flex flex-col gap-2">
          <Button size="lg" onClick={entrar}>Entrar como Equipe Lumos</Button>
          <Button size="lg" variant="secondary" onClick={entrar}>Entrar como Freela</Button>
        </div>
      </Moldura>
    );
  }

  if (!profile) {
    return (
      <Moldura>
        <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-lumos-yellow" aria-hidden />
        <h1 className="text-lg font-bold mb-2">Acesso Pendente</h1>
        <p className="text-sm text-lumos-text-secondary mb-5">
          Sua conta foi criada, mas você ainda não possui um perfil autorizado na plataforma.
          Contate um administrador para habilitar seu acesso.
        </p>
        <Button variant="secondary" onClick={() => signOut()}>Sair</Button>
      </Moldura>
    );
  }

  if (profile.status !== 'ativo') {
    return (
      <Moldura>
        <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-lumos-yellow" aria-hidden />
        <h1 className="text-lg font-bold mb-2">Acesso Bloqueado</h1>
        <p className="text-sm text-lumos-text-secondary mb-5">Sua conta está inativa. Contate um administrador.</p>
        <Button variant="secondary" onClick={() => signOut()}>Sair</Button>
      </Moldura>
    );
  }

  const tipo = profile.role === 'freela' ? 'Freela' : 'Equipe Lumos';

  if (feito) {
    return (
      <Moldura>
        <CheckCircle2 className="mx-auto mb-3 h-10 w-10 text-green-500" aria-hidden />
        <h1 className="text-lg font-bold mb-2">Plugin autorizado</h1>
        <p className="text-sm text-lumos-text-secondary" role="status">
          Pronto! Você já pode voltar para o Premiere Pro ou DaVinci Resolve.
        </p>
      </Moldura>
    );
  }

  return (
    <Moldura>
      <Plug className="mx-auto mb-3 h-8 w-8 text-lumos-yellow" aria-hidden />
      <h1 className="text-lg font-bold mb-1">Conectar o plugin</h1>
      <p className="text-sm text-lumos-text-secondary mb-4">Confira se este é o código que aparece no plugin:</p>
      <div className="mb-4 rounded-lumos border border-lumos-border bg-lumos-bg py-3 font-mono text-3xl font-bold tracking-widest" aria-label="Código do plugin">
        {codigo}
      </div>
      <p className="text-sm text-lumos-text-secondary mb-1">
        Você está conectado como <strong className="text-lumos-text-primary">{profile.full_name}</strong> ({tipo})
      </p>
      <button type="button" onClick={() => signOut()} className="mb-5 text-xs text-lumos-text-secondary underline hover:text-lumos-text-primary">
        Não é você? Sair
      </button>
      {erro && <p role="alert" className="mb-4 rounded-lumos border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-500">{erro}</p>}
      <Button size="lg" className="w-full" loading={enviando} onClick={autorizar}>Autorizar plugin no Premiere / DaVinci</Button>
    </Moldura>
  );
}
