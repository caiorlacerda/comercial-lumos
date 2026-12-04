import { inicial } from '@/lib/iniciais';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Home, Briefcase, Video, DollarSign, Settings, Sun, Moon, LogOut, BookOpen, Eye, EyeOff,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context/ThemeContext';
import { usePrivacy } from '@/context/PrivacyContext';
import { useLayout, SectionType } from '@/context/LayoutContext';
import { getVisibleSections, getSectionItems } from '@/lib/navigation';
import { openCommandPalette } from '@/components/common/CommandPalette';
import NotificationBell from '@/components/layout/NotificationBell';
import WorldClock from '@/components/layout/WorldClock';
import SidebarProjectTree from '@/components/layout/SidebarProjectTree';
import StatusDot from '@/components/common/StatusDot';
import LumosSideNav, { type NavSectionMeta, type NavItemMeta } from '@/components/layout/LumosSideNav';
import WikiTree from '@/components/layout/WikiTree';
import EscopoVisual from '@/components/ui/EscopoVisual';
import { clsx } from 'clsx';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { usePendenciasAbertas } from '@/hooks/useSociosTodos';

// Ícone + rótulo de cada seção no rail. As sub-páginas continuam vindo de
// getSectionItems (fonte única em navigation.ts).
const SECTION_META: Record<SectionType, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  home: { label: 'Início', icon: Home },
  wiki: { label: 'Wiki', icon: BookOpen },
  comercial: { label: 'Comercial', icon: Briefcase },
  producao: { label: 'Produção', icon: Video },
  financeiro: { label: 'Financeiro', icon: DollarSign },
  configuracoes: { label: 'Configurações', icon: Settings },
};

export default function DesktopNav() {
  const { can, isAdmin, profile, user, signOut, updatePresenceStatus } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { ocultarValores, toggleValores } = usePrivacy();
  const { activeSection, navigateToSection } = useLayout();
  const navigate = useNavigate();
  const location = useLocation();

  const ctx = { can, isAdmin };
  const pendencias = usePendenciasAbertas();

  // Rail: Início + seções visíveis por permissão + Wiki na penúltima posição
  // (antes de Configurações), disponível pra todo o time.
  const permissionSections = getVisibleSections(ctx).map((s) => ({
    id: s.id as string,
    label: SECTION_META[s.id].label,
    icon: SECTION_META[s.id].icon,
  }));
  const wikiEntry = { id: 'wiki', label: SECTION_META.wiki.label, icon: SECTION_META.wiki.icon };
  // Insere a Wiki logo antes de "Configurações" (se visível); senão, no fim.
  const cfgIdx = permissionSections.findIndex((s) => s.id === 'configuracoes');
  if (cfgIdx >= 0) permissionSections.splice(cfgIdx, 0, wikiEntry);
  else permissionSections.push(wikiEntry);
  const railSections: NavSectionMeta[] = [
    { id: 'home', label: SECTION_META.home.label, icon: SECTION_META.home.icon, badge: pendencias },
    ...permissionSections,
  ];

  const items: NavItemMeta[] = activeSection === 'home'
    ? []
    : getSectionItems(activeSection, ctx).map((it) => ({ path: it.path, label: it.label, icon: it.icon, end: it.end }));

  const isItemActive = (item: NavItemMeta) =>
    item.end ? location.pathname === item.path : location.pathname.startsWith(item.path);

  // Colapso: Início sempre recolhido (é a tela cheia). Nas demais seções —
  // inclusive a Wiki, que agora mostra a árvore de páginas NESTE mesmo painel —
  // respeita a preferência manual (lembrada por usuário).
  const [userCollapsed, setUserCollapsed] = useState<boolean>(() => localStorage.getItem('lumos-nav-collapsed') === '1');
  // Abaixo de 1024px (iPad em pé) só o rail de ícones fica fixo: o painel (lista de clientes/projetos, itens da
  // seção) abre POR CIMA do conteúdo ao tocar numa seção e fecha ao navegar ou ao tocar fora.
  const telaMedia = useMediaQuery('(max-width: 1023px)');
  const [painelAberto, setPainelAberto] = useState(false);
  const mantemAberto = useRef(false);
  const collapsed = activeSection === 'home' ? true : (telaMedia ? !painelAberto : userCollapsed);
  const setCollapsed = (v: boolean) => {
    if (telaMedia) { setPainelAberto(!v); return; }
    setUserCollapsed(v);
    localStorage.setItem('lumos-nav-collapsed', v ? '1' : '0');
  };
  // Trocou de página: o painel sobreposto fecha (menos quando a própria troca veio de tocar numa seção do rail).
  useEffect(() => {
    if (!telaMedia) return;
    if (mantemAberto.current) { mantemAberto.current = false; return; }
    setPainelAberto(false);
  }, [location.key, telaMedia]);   // location.key muda a cada navegação, inclusive para a mesma página

  // Largura do painel, ajustável arrastando a borda (lembrada por usuário).
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    const v = parseInt(localStorage.getItem('lumos-nav-width') || '', 10);
    return v >= 220 && v <= 460 ? v : 240;
  });
  const resizePanel = (w: number) => {
    setPanelWidth(w);
    localStorage.setItem('lumos-nav-width', String(w));
  };

  const onSelectSection = (id: string) => {
    if (telaMedia && id !== 'home') {
      // Tocar na seção em que já está só abre/fecha o painel; em outra seção, vai para ela e deixa o painel aberto.
      if (id === activeSection) { setPainelAberto(a => !a); return; }
      mantemAberto.current = true;
      window.setTimeout(() => { mantemAberto.current = false; }, 800);
      setPainelAberto(true);
    } else if (id !== 'home') {
      setCollapsed(false);   // abrir a seção mostra o painel
    }
    navigateToSection(id as SectionType);
  };

  const logo = (
    <img
      src={theme === 'dark' ? '/logo/Logo-Branco-Alpha.svg' : '/logo/Logo-Preto-Alpha.svg'}
      alt="Lumos"
      className="h-7 w-auto"
    />
  );

  const railFooter = (
    <>
      <WorldClock vertical className="mb-1" />
      {/* Modo apresentação: some com os valores em dinheiro do app inteiro.
          Aparece pra quem enxerga qualquer pedaço do Financeiro. */}
      {(isAdmin || can('custos_projeto') || can('reembolso')) && (
        <button
          onClick={toggleValores}
          title={ocultarValores ? 'Valores ocultos, clique para mostrar' : 'Ocultar valores para apresentar a plataforma'}
          aria-pressed={ocultarValores}
          className={clsx(
            'flex items-center justify-center rounded-lumos size-11 transition-colors',
            ocultarValores
              ? 'text-lumos-yellow bg-lumos-yellow/15'
              : 'text-lumos-text-secondary hover:bg-lumos-text-secondary/10 hover:text-lumos-text-primary',
          )}
        >
          {ocultarValores ? <EyeOff className="w-[18px] h-[18px]" /> : <Eye className="w-[18px] h-[18px]" />}
        </button>
      )}
      <button
        onClick={toggleTheme}
        title="Alternar tema"
        className="flex items-center justify-center rounded-lumos size-11 text-lumos-text-secondary hover:bg-lumos-text-secondary/10 hover:text-lumos-text-primary transition-colors"
      >
        {theme === 'dark' ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
      </button>
      <div className="flex items-center justify-center size-11"><NotificationBell /></div>
      <AvatarMenu
        profile={profile}
        user={user}
        onStatus={(s) => updatePresenceStatus(s)}
        onConfig={() => navigate('/configuracoes')}
        onSignOut={async () => { await signOut(); navigate('/login'); }}
      />
    </>
  );

  const renderItem = (item: NavItemMeta) => {
    // Na Produção, "Projetos" abre a árvore de clientes → projetos.
    if (activeSection === 'producao' && item.path === '/producao') {
      return <SidebarProjectTree />;
    }
    return null; // usa o render padrão do LumosSideNav
  };

  return (
    <>
    {/* Fundo que fecha o painel ao tocar fora (só no iPad em pé, com o painel aberto) */}
    {telaMedia && painelAberto && activeSection !== 'home' && (
      <div className="fixed inset-0 z-[5] bg-black/25" onClick={() => setPainelAberto(false)} aria-hidden />
    )}
    <LumosSideNav
      logo={logo}
      sections={railSections}
      activeSectionId={activeSection}
      onSelectSection={onSelectSection}
      detailTitle={SECTION_META[activeSection]?.label || ''}
      items={items}
      isItemActive={isItemActive}
      onNavigate={(p) => navigate(p)}
      collapsed={collapsed}
      onToggleCollapse={() => setCollapsed(!collapsed)}
      onSearch={openCommandPalette}
      railFooter={railFooter}
      renderItem={(item) => renderItem(item)}
      panelBody={activeSection === 'wiki' ? <WikiTree /> : undefined}
      panelWidth={panelWidth}
      onResizePanel={resizePanel}
    />
    </>
  );
}

/* ------------------------- Avatar + menu de perfil ------------------------ */

function AvatarMenu({
  profile, user, onStatus, onConfig, onSignOut,
}: {
  profile: any; user: any;
  onStatus: (s: 'online' | 'busy' | 'away') => void;
  onConfig: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);

  // O menu é desenhado direto no <body> (portal): dentro do menu lateral ele ficava por baixo do painel aberto.
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({ left: r.right + 8, bottom: Math.max(8, window.innerHeight - r.bottom) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const alvo = e.target as Node;
      if (ref.current?.contains(alvo) || menuRef.current?.contains(alvo)) return;
      setOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onEsc); };
  }, [open]);

  const initials = profile?.full_name
    ? profile.full_name.split(' ').map((n: string) => inicial(n)).join('').slice(0, 2).toUpperCase()
    : (user?.email?.charAt(0).toUpperCase() || '?');

  const statusOpt = (s: 'online' | 'busy' | 'away', label: string, dot: string) => {
    const activeS = s === 'online' ? (profile?.presence_status === 'online' || !profile?.presence_status) : profile?.presence_status === s;
    return (
      <button
        onClick={() => { onStatus(s); setOpen(false); }}
        className={clsx('flex items-center gap-2 w-full px-2 py-1 rounded text-xs font-semibold text-left transition-colors',
          activeS ? 'bg-lumos-yellow/10 text-lumos-yellow' : 'text-lumos-text-secondary hover:bg-lumos-text-secondary/5 hover:text-lumos-text-primary')}
      >
        <span className={clsx('w-2 h-2 rounded-full', dot)} />
        {label}
      </button>
    );
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        className="relative w-9 h-9 rounded-full bg-lumos-yellow flex items-center justify-center text-black font-black text-xs ring-2 ring-lumos-yellow/20"
        title={profile?.full_name || user?.email}
      >
        {user?.user_metadata?.avatar_url
          ? <img src={user.user_metadata.avatar_url} alt="Avatar" className="w-full h-full rounded-full object-cover" />
          : <span>{initials}</span>}
        <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-lumos-surface">
          <StatusDot status={profile?.presence_status || 'online'} />
        </span>
      </button>

      {open && pos && createPortal(
        <EscopoVisual>
        <div
          ref={menuRef}
          style={{ position: 'fixed', left: pos.left, bottom: pos.bottom }}
          className="fixed w-56 bg-lumos-surface border border-lumos-border rounded-lumos shadow-2xl z-[300] py-1.5 animate-in fade-in slide-in-from-bottom-2 duration-150">
          <div className="px-4 py-2 border-b border-lumos-border">
            <p className="text-xs font-bold text-lumos-text-primary truncate">{profile?.full_name || user?.user_metadata?.full_name || 'Usuário'}</p>
            <p className="text-[10px] text-lumos-text-secondary truncate mt-0.5">{profile?.email || user?.email}</p>
          </div>
          <div className="px-3 py-2 border-b border-lumos-border">
            <p className="text-[9px] font-black uppercase tracking-wider text-lumos-text-secondary mb-1.5">Status de Presença</p>
            <div className="space-y-1">
              {statusOpt('online', 'Online', 'bg-green-500')}
              {statusOpt('busy', 'Ocupado', 'bg-red-500')}
              {statusOpt('away', 'Ausente', 'bg-yellow-500')}
            </div>
          </div>
          <div className="py-1">
            <button onClick={() => { onConfig(); setOpen(false); }} className="flex items-center gap-2.5 px-4 py-2 text-xs font-bold text-lumos-text-secondary hover:text-lumos-text-primary hover:bg-lumos-text-secondary/5 w-full text-left transition-colors">
              <Settings className="w-4 h-4" /> Configurações
            </button>
            <button onClick={() => { setOpen(false); onSignOut(); }} className="flex items-center gap-2.5 px-4 py-2 text-xs font-bold text-red-500 hover:bg-red-500/10 w-full text-left transition-colors">
              <LogOut className="w-4 h-4" /> Sair
            </button>
          </div>
        </div>
        </EscopoVisual>,
        document.body,
      )}
    </div>
  );
}
