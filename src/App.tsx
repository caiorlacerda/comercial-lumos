import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useEffect, useRef, useState, lazy, Suspense } from 'react';

// Shell da aplicação — carregado sempre (eager).
import Login from '@/pages/Login';
import Sidebar from '@/components/layout/Sidebar';
import ProducaoLayout from '@/pages/ProducaoLayout';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import RedirecionaParaDefinirSenha from '@/components/auth/RedirecionaParaDefinirSenha';
import { PermissionGuard } from '@/components/auth/PermissionGuard';
import { LayoutProvider } from '@/context/LayoutContext';
import { guardarDestinoDoLogin } from '@/lib/linkDaTarefa';
import NewProjectCelebration from '@/components/common/NewProjectCelebration';
import BarraDeCarregamento from '@/components/ui/BarraDeCarregamento';
import { useBarraDeCarregamento } from '@/lib/progressoDeCarregamento';
import { iniciarPrefetch } from '@/lib/prefetchRotas';
import { limparCache } from '@/lib/cacheDeTela';
import { useInatividade } from '@/hooks/useInatividade';
import { supabase } from '@/lib/supabase';

// Páginas carregadas sob demanda (code-splitting por rota). Cada uma vira um
// chunk separado, tirando libs pesadas (PDF, gráficos, Excel, editor) do
// bundle inicial — a Home carrega leve e o resto vem quando é aberto.
const Home = lazy(() => import('@/pages/Home'));
const Dashboard = lazy(() => import('@/pages/Dashboard'));
const DesignSystem = lazy(() => import('@/pages/DesignSystem'));
const Clients = lazy(() => import('@/pages/Clients'));
const ClientProfile = lazy(() => import('@/pages/ClientProfile'));
const Catalog = lazy(() => import('@/pages/Catalog'));
const Budgets = lazy(() => import('@/pages/Budgets'));
const BudgetEditorPage = lazy(() => import('@/pages/BudgetEditorPage'));
const Templates = lazy(() => import('@/pages/Templates'));
const Settings = lazy(() => import('@/pages/Settings'));
const ConfiguracoesNotificacoes = lazy(() => import('@/pages/ConfiguracoesNotificacoes'));
const ConfiguracoesAutomacoes = lazy(() => import('@/pages/ConfiguracoesAutomacoes'));
const Notificacoes = lazy(() => import('@/pages/Notificacoes'));
const Wiki = lazy(() => import('@/pages/Wiki'));
const AuditLog = lazy(() => import('@/pages/AuditLog'));
const AprovacaoPublica = lazy(() => import('@/pages/AprovacaoPublica'));
const Equipe = lazy(() => import('@/pages/Equipe'));
const MonitoramentoEquipe = lazy(() => import('@/pages/MonitoramentoEquipe'));
const Comunicados = lazy(() => import('@/pages/Comunicados'));
const Mural = lazy(() => import('@/pages/Mural'));

// Financeiro
const FinanceiroDashboard = lazy(() => import('@/pages/FinanceiroDashboard'));
const FinanceiroMovimentacoes = lazy(() => import('@/pages/FinanceiroMovimentacoes'));
const FinanceiroNotas = lazy(() => import('@/pages/FinanceiroNotas'));
const FinanceiroContas = lazy(() => import('@/pages/FinanceiroContas'));
const FinanceiroMetas = lazy(() => import('@/pages/FinanceiroMetas'));
const ContasPagar = lazy(() => import('@/pages/ContasPagar'));
const ContasReceber = lazy(() => import('@/pages/ContasReceber'));
const Reembolso = lazy(() => import('@/pages/Reembolso'));
const CustosProjeto = lazy(() => import('@/pages/CustosProjeto'));
const CustosProjetoDetalhe = lazy(() => import('@/pages/CustosProjetoDetalhe'));
const CustosFixos = lazy(() => import('@/pages/CustosFixos'));
const FinanceiroConfig = lazy(() => import('@/pages/FinanceiroConfig'));
const FinanceiroRelatorios = lazy(() => import('@/pages/FinanceiroRelatorios'));

// Produção
const ProducaoOverview = lazy(() => import('@/pages/ProducaoOverview'));
const AbrirTarefa = lazy(() => import('@/pages/AbrirTarefa'));
const ProducaoDashboard = lazy(() => import('@/pages/ProducaoDashboard'));
const ProducaoBoard = lazy(() => import('@/pages/ProducaoBoard'));
const ProducaoSchedule = lazy(() => import('@/pages/ProducaoSchedule'));
const Agenda = lazy(() => import('@/pages/Agenda'));
const RevisaoDeVideos = lazy(() => import('@/pages/RevisaoDeVideos'));
const RevisoesDoBot = lazy(() => import('@/pages/RevisoesDoBot'));
const Projetos = lazy(() => import('@/pages/Projetos'));
const TemplatesTarefas = lazy(() => import('@/pages/TemplatesTarefas'));
const Acessos = lazy(() => import('@/pages/Acessos'));
const CronogramaEdicao = lazy(() => import('@/pages/CronogramaEdicao'));
// O antigo Cronograma de Edição (prazos por tarefa) saiu do lugar: o novo é o cronograma da equipe, igual à planilha.
const CronogramaPrazos = lazy(() => import('@/pages/CronogramaPrazos'));
const OrdensDoDia = lazy(() => import('@/pages/OrdensDoDia'));
const OrdemDoDiaDetalhe = lazy(() => import('@/pages/OrdemDoDiaDetalhe'));
const Fornecedores = lazy(() => import('@/pages/Fornecedores'));
const Equipamentos = lazy(() => import('@/pages/Equipamentos'));
const FornecedorEditor = lazy(() => import('@/pages/FornecedorEditor'));
const CadastroFornecedorPublico = lazy(() => import('@/pages/CadastroFornecedorPublico'));
const PluginConectar = lazy(() => import('@/pages/PluginConectar'));
const PluginGuia = lazy(() => import('@/pages/PluginGuia'));
const DefinirSenha = lazy(() => import('@/pages/DefinirSenha'));
const RevisaoPublica = lazy(() => import('@/pages/RevisaoPublica'));
const PortfolioPublico = lazy(() => import('@/pages/PortfolioPublico'));
const Portfolio = lazy(() => import('@/pages/Portfolio'));
const NotaFiscalPublica = lazy(() => import('@/pages/NotaFiscalPublica'));
const PortalCliente = lazy(() => import('@/pages/PortalCliente'));

// Portal do freela (área própria, sem o menu interno)
const FreelaLayout = lazy(() => import('@/pages/freela/FreelaLayout'));
const FreelaInicio = lazy(() => import('@/pages/freela/FreelaInicio'));
const FreelaProjeto = lazy(() => import('@/pages/freela/FreelaProjeto'));
const FreelaRevisao = lazy(() => import('@/pages/freela/FreelaRevisao'));
const FreelaAbrirTarefa = lazy(() => import('@/pages/freela/FreelaAbrirTarefa'));


// Fallback exibido enquanto o chunk da rota está sendo baixado.
// Tela cheia de espera (entrada do app, verificação da sessão e páginas fora do menu): a logo
// respirando (a mesma tela de abertura do index.html) e a barra do topo, em vez de um círculo girando.
function PageLoader() {
  useBarraDeCarregamento(true);
  return (
    <div className="splash-lumos">
      <img className="splash-logo" src="/logo-lumos.svg" width={64} height={64} alt="" />
      <BarraDeCarregamento />
    </div>
  );
}

// Telas que vêm antes de qualquer área logada: carregando, erro, sem login, sem perfil e conta
// inativa. Devolve a tela a mostrar, ou null quando a pessoa pode seguir.
function usePortaoDeAcesso(): React.ReactElement | null {
  const { user, profile, loading, profileChecked, error, signOut } = useAuth();
  const location = useLocation();
  // Troca de usuário (ou saída): o que as telas guardaram do anterior não pode aparecer para o próximo.
  useEffect(() => () => limparCache(), [user?.id]);

  // Anti-flash do "Acesso Pendente": só mostra a tela se o estado "logado sem
  // perfil" PERSISTIR alguns segundos. Num login normal o perfil chega logo e o
  // portão nunca abre (mostra só o loader). Só sobra pendente pra quem realmente
  // não tem acesso liberado.
  const [pendingConfirmed, setPendingConfirmed] = useState(false);
  useEffect(() => {
    if (user && profileChecked && !profile) {
      const t = setTimeout(() => setPendingConfirmed(true), 3500);
      return () => clearTimeout(t);
    }
    setPendingConfirmed(false);
  }, [user, profileChecked, profile]);

  if (loading || !profileChecked) {
    return (
      <PageLoader />
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-lumos-bg text-lumos-text-primary p-6 text-center">
        <div className="bg-red-500/10 border border-red-500 p-6 rounded-lumos max-w-md">
          <h2 className="text-xl font-bold mb-2">Erro de Configuração</h2>
          <p className="text-lumos-text-secondary text-sm mb-4">
            Não foi possível inicializar a conexão com o banco de dados.
          </p>
          <code className="block bg-black/50 p-2 rounded text-xs text-left overflow-auto">
            {error}
          </code>
        </div>
      </div>
    );
  }
  
  if (!user) {
    // Link de tarefa ou de revisão interna aberto sem login: depois de entrar, a pessoa volta para ele.
    guardarDestinoDoLogin(location.pathname, location.search);
    return <Navigate to="/login" />;
  }

  // VALIDAÇÃO DE PERFIL LUMOS — durante o portão (perfil ainda pode chegar),
  // mostra o loader em vez de piscar o "Acesso Pendente".
  if (user && profileChecked && !profile && !pendingConfirmed) {
    return (
      <PageLoader />
    );
  }
  if (user && profileChecked && !profile) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-lumos-bg text-lumos-text-primary p-6 text-center">
        <div className="bg-yellow-500/10 border border-yellow-500 p-8 rounded-lumos max-w-md">
          <h2 className="text-xl font-bold mb-2">Acesso Pendente</h2>
          <p className="text-lumos-text-secondary text-sm mb-6">
            Sua conta Supabase foi criada, mas você ainda não possui um perfil autorizado na plataforma.
            Contate um administrador para habilitar seu acesso.
          </p>
          <div className="flex gap-3">
            <button onClick={() => window.location.reload()} className="btn-primary flex-1">Tentar novamente</button>
            <button onClick={() => signOut()} className="btn-secondary flex-1">Sair</button>
          </div>
        </div>
      </div>
    );
  }

  if (!loading && profile?.status === 'inativo') {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-lumos-bg text-lumos-text-primary p-6 text-center">
        <div className="bg-red-500/10 border border-red-500 p-8 rounded-lumos max-w-md">
          <h2 className="text-xl font-bold mb-2">Acesso Bloqueado</h2>
          <p className="text-lumos-text-secondary text-sm mb-6">
            Sua conta está inativa. Se acredita que isso é um erro, procure a administração.
          </p>
          <button onClick={() => signOut()} className="btn-primary w-full">Sair</button>
        </div>
      </div>
    );
  }

  return null;
}

function AvisoDeInatividade({ onRenovar }: { onRenovar: () => void }) {
  return (
    <div className="fixed top-0 left-0 right-0 z-[300] bg-yellow-500 text-black px-4 py-2 flex items-center justify-between text-sm font-semibold shadow-lg">
      <span>⚠️ Sua sessão expira em menos de 5 minutos por inatividade. Clique em qualquer lugar para continuar.</span>
      <button onClick={onRenovar} className="ml-4 underline hover:no-underline">
        Renovar sessão
      </button>
    </div>
  );
}

// O login do bot Revisor • Qualidade existe só para a API: nenhuma tela do app, nenhum dado.
function AcessoDoBot() {
  const { signOut } = useAuth();
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-lumos-bg text-lumos-text-primary p-6 text-center">
      <div className="bg-lumos-surface border border-lumos-border p-8 rounded-lumos max-w-md">
        <p className="text-sm mb-6">Este acesso é só do bot Revisor • Qualidade.</p>
        <button onClick={() => signOut()} className="btn-primary w-full">Sair</button>
      </div>
    </div>
  );
}

// `paraFreela`: o que o freela vê no lugar do redirecionamento padrão para /freela (só o link de tarefa usa).
function AuthWrapper({ children, paraFreela }: { children: React.ReactNode; paraFreela?: React.ReactNode }) {
  const { user, profile, signOut } = useAuth();
  const { avisar, renovar } = useInatividade(user, signOut);
  const bloqueio = usePortaoDeAcesso();
  if (bloqueio) return bloqueio;

  if (profile?.role === 'revisor') return <AcessoDoBot />;

  // Freela não entra em nenhuma tela interna: nada de menu, presença, sino ou comemoração.
  if (profile?.role === 'freela') return paraFreela ? <>{paraFreela}</> : <Navigate to="/freela" replace />;

  // Removed old role-based redirections to allow all roles to land on the Home page (/)

  return (
    <LayoutProvider>
      {avisar && <AvisoDeInatividade onRenovar={renovar} />}
      {/* Comemoração de projeto novo: aparece na hora (realtime) em qualquer página. */}
      <NewProjectCelebration />
      <Sidebar>{children}</Sidebar>
    </LayoutProvider>
  );
}

/** Mesmo portão da equipe, mas só para freela, com o layout próprio do portal. */
function FreelaWrapper({ children }: { children: React.ReactNode }) {
  const { user, profile, signOut } = useAuth();
  const { avisar, renovar } = useInatividade(user, signOut);
  const bloqueio = usePortaoDeAcesso();

  // "Último acesso", que a equipe vê em Equipe › Freelas (o portal não tem o sinal de presença).
  const idDoFreela = profile?.role === 'freela' && profile.status === 'ativo' ? profile.id : null;
  useEffect(() => {
    if (!idDoFreela) return;
    supabase.from('app_users').update({ last_seen: new Date().toISOString() }).eq('id', idDoFreela)
      .then(undefined, () => { /* é só informativo */ });
  }, [idDoFreela]);

  if (bloqueio) return bloqueio;
  if (profile?.role !== 'freela') return <Navigate to="/" replace />;

  return (
    <>
      {avisar && <AvisoDeInatividade onRenovar={renovar} />}
      <FreelaLayout>{children}</FreelaLayout>
    </>
  );
}

/**
 * Páginas que servem equipe E freela (hoje, o guia do plugin do Premiere em /plugin): cada um entra no seu layout,
 * com o mesmo portão de acesso (sem login → /login e volta; sem perfil; conta inativa). Nunca redireciona um para a área do outro.
 */
function PluginAcesso({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  return profile?.role === 'freela'
    ? <FreelaWrapper>{children}</FreelaWrapper>
    : <AuthWrapper>{children}</AuthWrapper>;
}

function VersionWatcher() {
  const location = useLocation();
  const [updatePending, setUpdatePending] = useState(false);
  const lastCheckedRef = useRef<number>(Date.now());
  const isFirstRender = useRef(true);
  const prevPathRef = useRef(location.pathname);
  const latestServerVersionRef = useRef<string | null>(null);

  // No boot da aplicação, verifica se atualizamos com sucesso
  useEffect(() => {
    if (typeof __APP_VERSION__ === 'undefined' || __APP_VERSION__ === 'dev') return;

    try {
      const pendingVersion = sessionStorage.getItem('lumos_pending_reload_version');
      if (pendingVersion === __APP_VERSION__) {
        console.log('[VersionWatcher] Version updated successfully to:', __APP_VERSION__);
        sessionStorage.removeItem('lumos_pending_reload_version');
        sessionStorage.removeItem('lumos_reload_count');
      }
    } catch (err) {
      // Ignora silenciosamente erros de acesso ao sessionStorage (ex: modo anônimo super restrito)
    }
  }, []);

  const checkVersion = async () => {
    // Evita rodar em desenvolvimento
    if (typeof __APP_VERSION__ === 'undefined' || __APP_VERSION__ === 'dev') return;

    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache'
        }
      });
      if (!res.ok) return;

      const data = await res.json();
      if (data && data.version && data.version !== __APP_VERSION__) {
        console.log('[VersionWatcher] New version detected on server:', data.version);
        
        // Proteção contra loop: verifica se já tentamos recarregar para essa mesma versão e falhou
        try {
          const pendingVersion = sessionStorage.getItem('lumos_pending_reload_version');
          const reloadCount = parseInt(sessionStorage.getItem('lumos_reload_count') || '0', 10);
          if (pendingVersion === data.version && reloadCount >= 2) {
            console.warn('[VersionWatcher] New version is available, but reload has already been attempted 2 times. Aborting automatic reload to prevent loop.');
            return;
          }
        } catch (e) {
          // Ignora
        }

        latestServerVersionRef.current = data.version;

        // Dispara a atualização do service worker (registerType 'autoUpdate' já
        // faz skipWaiting, então o novo SW assume sozinho). Independente disso,
        // marcamos que há atualização pronta — ela é aplicada sozinha na próxima
        // navegação (troca de página), sem banner nem clique.
        if ('serviceWorker' in navigator) {
          try {
            const registration = await navigator.serviceWorker.getRegistration();
            if (registration) await registration.update();
          } catch { /* ignora */ }
        }
        setUpdatePending(true);
      }
    } catch (err) {
      console.warn('[VersionWatcher] Failed to check version (ignoring silently):', err);
    }
  };

  useEffect(() => {
    if (typeof __APP_VERSION__ === 'undefined' || __APP_VERSION__ === 'dev') return;

    const handleControllerChange = () => {
      console.log('[VersionWatcher] Service Worker controller changed (new version activated)!');
      setUpdatePending(true);
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    }

    // Primeira checagem após 5 segundos
    const initTimeout = setTimeout(checkVersion, 5000);

    // Checagem periódica a cada 2 minutos
    const interval = setInterval(checkVersion, 2 * 60 * 1000);

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      }
      clearTimeout(initTimeout);
      clearInterval(interval);
    };
  }, []);

  // Monitora a troca de rota
  useEffect(() => {
    // Só reage a mudança REAL de rota — não a flips de updatePending. Assim o
    // reload de nova versão acontece na navegação (na página que o usuário
    // clicou), e nunca enquanto ele está parado numa página.
    const pathChanged = prevPathRef.current !== location.pathname;
    prevPathRef.current = location.pathname;

    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (!pathChanged) return;

    // Se já detectamos uma nova versão, aplica agora — na navegação. O reload
    // acontece na página de destino, de forma silenciosa (sem banner, sem
    // clique). Como só dispara na troca de rota, nunca interrompe o usuário
    // parado numa tela (ex.: preenchendo um formulário).
    if (updatePending) {
      applyUpdate();
      return;
    }

    // Senão, faz a checagem periódica na navegação (throttled: mínimo 30s).
    const now = Date.now();
    if (now - lastCheckedRef.current > 30 * 1000) {
      lastCheckedRef.current = now;
      checkVersion();
    }
  }, [location.pathname, updatePending]);

  // Aplica a atualização: registra o alvo (anti-loop) e recarrega.
  const applyUpdate = () => {
    try {
      const targetVersion = latestServerVersionRef.current;
      if (targetVersion) {
        const currentPending = sessionStorage.getItem('lumos_pending_reload_version');
        if (currentPending === targetVersion) {
          const count = parseInt(sessionStorage.getItem('lumos_reload_count') || '0', 10);
          sessionStorage.setItem('lumos_reload_count', (count + 1).toString());
        } else {
          sessionStorage.setItem('lumos_pending_reload_version', targetVersion);
          sessionStorage.setItem('lumos_reload_count', '1');
        }
      }
    } catch (e) {
      // Ignora
    }
    window.location.reload();
  };

  // Atualização é aplicada sozinha na próxima navegação (ver efeito acima).
  // Não há mais banner "Nova versão disponível" — nada a renderizar.
  return null;
}

// A Agenda é de quem vive a produção (produção, admin, editores, equipamentos,
// fornecedores) — papel básico não enxerga tarefas e diárias do time todo.
function AgendaGuard() {
  const { isAdmin, can } = useAuth();
  const pode = isAdmin || can('ordem_do_dia') || can('cronograma_edicao') || can('fornecedores') || can('equipamentos') || can('custos_projeto');
  if (!pode) return <Navigate to="/" replace />;
  return <Agenda />;
}

// A Revisão de vídeos é de quem sobe, revisa e aprova vídeo: produção, admin, editores e quem recebeu o aval interno.
// A tela "Revisões do bot" usa a mesma porta.
function RevisaoDeVideosGuard({ children }: { children: React.ReactNode }) {
  const { isAdmin, can } = useAuth();
  const pode = isAdmin || can('ordem_do_dia') || can('cronograma_edicao') || can('revisao_interna');
  if (!pode) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function AppContent() {
  // Pré-carrega as páginas principais (e a que o mouse está prestes a abrir).
  useEffect(() => { iniciarPrefetch(); }, []);
  return (
    <Router>
      <VersionWatcher />
      <div className="min-h-screen bg-lumos-bg">
        <RedirecionaParaDefinirSenha>
        <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          {/* Link próprio de uma tarefa (só para o time logado). */}
          <Route path="/tarefa/:taskId" element={<AuthWrapper paraFreela={<FreelaAbrirTarefa />}><AbrirTarefa /></AuthWrapper>} />
          <Route path="/aprovar/:token" element={<AprovacaoPublica />} />
          <Route path="/cadastro-fornecedor" element={<CadastroFornecedorPublico />} />
          {/* Login do plugin do Premiere/DaVinci: fora de AuthWrapper e FreelaWrapper, porque atende equipe E freela. */}
          <Route path="/plugin/conectar" element={<PluginConectar />} />
          {/* Guia e download do plugin: equipe e freela, cada um no seu layout (por isso também fora dos dois wrappers). */}
          <Route path="/plugin" element={<PluginAcesso><PluginGuia /></PluginAcesso>} />
          <Route path="/definir-senha" element={<DefinirSenha />} />
          <Route path="/redefinir-senha" element={<DefinirSenha />} />
          <Route path="/revisao/:token" element={<RevisaoPublica />} />
          {/* Portfólio: links públicos de um vídeo e de uma seleção (sem login, só dados limpos). */}
          <Route path="/portfolio/selecao/:slug" element={<PortfolioPublico tipo="selecao" />} />
          <Route path="/portfolio/:slug" element={<PortfolioPublico tipo="video" />} />
          <Route path="/nota/:token" element={<NotaFiscalPublica />} />
          <Route path="/portal/:token" element={<PortalCliente />} />
          {/* Portal do freela: só quem tem o papel freela. */}
          <Route path="/freela" element={<FreelaWrapper><FreelaInicio /></FreelaWrapper>} />
          <Route path="/freela/projeto/:projectId" element={<FreelaWrapper><FreelaProjeto /></FreelaWrapper>} />
          <Route path="/freela/revisao/:versionId" element={<FreelaWrapper><FreelaRevisao /></FreelaWrapper>} />
          <Route path="/freela/*" element={<Navigate to="/freela" replace />} />
          <Route
            path="/"
            element={
              <AuthWrapper>
                <Home />
              </AuthWrapper>
            } 
          />

          <Route 
            path="/comercial" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <Dashboard />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          
          <Route
            path="/design"
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <DesignSystem />
                </PermissionGuard>
              </AuthWrapper>
            }
          />

          <Route 
            path="/orcamentos" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <Budgets />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          
          <Route 
            path="/clientes" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <Clients />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          
          <Route 
            path="/clientes/:id" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <ClientProfile />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          
          <Route 
            path="/orcamentos/novo" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <BudgetEditorPage />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          
          <Route 
            path="/orcamentos/:id" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <BudgetEditorPage />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          
          <Route 
            path="/catalogo" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <Catalog />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          
          <Route 
            path="/templates" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <Templates />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          
          <Route 
            path="/configuracoes" 
            element={<AuthWrapper><Settings /></AuthWrapper>} 
          />
          
          <Route
            path="/configuracoes/notificacoes"
            element={<AuthWrapper><ConfiguracoesNotificacoes /></AuthWrapper>}
          />

          <Route
            path="/configuracoes/automacoes"
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <ConfiguracoesAutomacoes />
                </PermissionGuard>
              </AuthWrapper>
            }
          />

          <Route
            path="/notificacoes"
            element={<AuthWrapper><Notificacoes /></AuthWrapper>}
          />

          <Route path="/wiki" element={<AuthWrapper><Wiki /></AuthWrapper>} />
          <Route path="/wiki/:pageId" element={<AuthWrapper><Wiki /></AuthWrapper>} />

          <Route 
            path="/home" 
            element={<Navigate to="/" replace />} 
          />


          <Route 
            path="/equipe" 
            element={<AuthWrapper><Equipe /></AuthWrapper>} 
          />

          {/* NOVAS ROTAS FINANCEIRAS */}
          <Route 
            path="/financeiro" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="financeiro_dashboard">
                  <FinanceiroDashboard />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          <Route 
            path="/financeiro/movimentacoes" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="financeiro_admin">
                  <FinanceiroMovimentacoes />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          <Route 
            path="/financeiro/notas" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="notas_fornecedores">
                  <FinanceiroNotas />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          <Route 
            path="/financeiro/contas" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="financeiro_admin">
                  <FinanceiroContas />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          <Route 
            path="/financeiro/metas" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="financeiro_admin">
                  <FinanceiroMetas />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          {/* Endereços antigos de contas seguem funcionando na página nova */}
          <Route path="/financeiro/contas-pagar" element={<Navigate to="/financeiro/contas?tab=pagar" replace />} />
          <Route path="/financeiro/contas-receber" element={<Navigate to="/financeiro/contas?tab=receber" replace />} />
          <Route 
            path="/financeiro/reembolso" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="reembolso">
                  <Reembolso />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          <Route 
            path="/financeiro/custos-projeto" 
            element={
              <AuthWrapper>
                <PermissionGuard permission="custos_projeto">
                  <CustosProjeto />
                </PermissionGuard>
              </AuthWrapper>
            } 
          />
          <Route
            path="/financeiro/custos-projeto/:id"
            element={
              <AuthWrapper>
                <PermissionGuard permission="custos_projeto">
                  <CustosProjetoDetalhe />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          <Route path="/financeiro/fluxo-de-caixa" element={<Navigate to="/financeiro/movimentacoes" replace />} />
          <Route
            path="/financeiro/custos-fixos"
            element={
              <AuthWrapper>
                <PermissionGuard permission="financeiro_admin">
                  <CustosFixos />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          <Route
            path="/financeiro/configuracao"
            element={
              <AuthWrapper>
                <PermissionGuard permission="financeiro_admin">
                  <FinanceiroConfig />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          <Route
            path="/financeiro/relatorios"
            element={
              <AuthWrapper>
                <PermissionGuard permission="financeiro_admin">
                  <FinanceiroRelatorios />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          {/* PRODUÇÃO — Views (Visão Geral / Calendário / Board / Timeline /
              Cronograma). Layout compartilhado: a nav de pills fica fixa e só o
              conteúdo troca (rotas aninhadas). */}
          <Route element={<AuthWrapper><ProducaoLayout /></AuthWrapper>}>
            <Route path="/producao" element={<PermissionGuard permission="ordem_do_dia"><ProducaoOverview /></PermissionGuard>} />
            <Route path="/producao/dashboard" element={<PermissionGuard permission="ordem_do_dia"><ProducaoDashboard /></PermissionGuard>} />
            <Route path="/producao/board" element={<PermissionGuard permission="ordem_do_dia"><ProducaoBoard /></PermissionGuard>} />
            <Route path="/producao/schedule" element={<PermissionGuard permission="ordem_do_dia"><ProducaoSchedule /></PermissionGuard>} />
            <Route path="/producao/cronograma-edicao" element={<PermissionGuard permission="cronograma_edicao"><CronogramaEdicao /></PermissionGuard>} />
            <Route path="/producao/cronograma-prazos" element={<PermissionGuard permission="cronograma_edicao"><CronogramaPrazos /></PermissionGuard>} />
            <Route path="/producao/agenda" element={<AgendaGuard />} />
            <Route path="/producao/revisao-de-videos" element={<RevisaoDeVideosGuard><RevisaoDeVideos /></RevisaoDeVideosGuard>} />
            <Route path="/producao/revisoes-do-bot" element={<RevisaoDeVideosGuard><RevisoesDoBot /></RevisaoDeVideosGuard>} />
            <Route path="/producao/portfolio" element={<PermissionGuard permission="portfolio"><Portfolio /></PermissionGuard>} />
            {/* Gerenciador de Projetos agora vive DENTRO do layout: as pills de
                views ficam visíveis também na página do projeto. */}
            <Route path="/producao/projetos" element={<PermissionGuard permission="ordem_do_dia"><Projetos /></PermissionGuard>} />
          </Route>

          {/* PRODUÇÃO — Acessos & Senhas (admin/produção) */}
          <Route
            path="/producao/acessos"
            element={
              <AuthWrapper>
                <PermissionGuard permission="acessos">
                  <Acessos />
                </PermissionGuard>
              </AuthWrapper>
            }
          />

          {/* Consolidado em /equipe — mantém o link antigo funcionando */}
          <Route path="/producao/equipe-dados" element={<Navigate to="/equipe" replace />} />

          {/* PRODUÇÃO — Templates de Tarefas (admin) */}
          <Route
            path="/producao/templates-tarefas"
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <TemplatesTarefas />
                </PermissionGuard>
              </AuthWrapper>
            }
          />

          {/* PRODUÇÃO — Ordem do Dia */}
          <Route
            path="/ordem-do-dia"
            element={
              <AuthWrapper>
                <PermissionGuard permission="ordem_do_dia">
                  <OrdensDoDia />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          <Route
            path="/ordem-do-dia/:id"
            element={
              <AuthWrapper>
                <PermissionGuard permission="ordem_do_dia">
                  <OrdemDoDiaDetalhe />
                </PermissionGuard>
              </AuthWrapper>
            }
          />

          {/* PRODUÇÃO — Equipamentos */}
          <Route
            path="/producao/equipamentos"
            element={
              <AuthWrapper>
                <PermissionGuard permission="equipamentos">
                  <Equipamentos />
                </PermissionGuard>
              </AuthWrapper>
            }
          />

          {/* PRODUÇÃO — Fornecedores */}
          <Route
            path="/producao/fornecedores"
            element={
              <AuthWrapper>
                <PermissionGuard permission="fornecedores">
                  <Fornecedores />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          <Route
            path="/producao/fornecedores/nova"
            element={
              <AuthWrapper>
                <PermissionGuard permission="fornecedores">
                  <FornecedorEditor />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          <Route
            path="/producao/fornecedores/:id"
            element={
              <AuthWrapper>
                <PermissionGuard permission="fornecedores">
                  <FornecedorEditor />
                </PermissionGuard>
              </AuthWrapper>
            }
          />

          {/* Consolidado em /equipe — mantém o link antigo funcionando */}
          <Route path="/usuarios" element={<Navigate to="/equipe" replace />} />
          <Route
            path="/monitoramento"
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <MonitoramentoEquipe />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          <Route
            path="/auditoria"
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <AuditLog />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          <Route
            path="/comunicados"
            element={
              <AuthWrapper>
                <PermissionGuard permission="admin">
                  <Comunicados />
                </PermissionGuard>
              </AuthWrapper>
            }
          />
          <Route
            path="/mural"
            element={
              <AuthWrapper>
                <Mural />
              </AuthWrapper>
            }
          />
        </Routes>
        </Suspense>
        </RedirecionaParaDefinirSenha>
      </div>
    </Router>
  );
}

function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

export default App;
