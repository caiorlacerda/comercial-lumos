import {
  Users, BookOpen, LayoutDashboard, Settings, FileText, FileStack,
  BarChart3, PieChart, ArrowUpCircle, Receipt,
  Briefcase, ClipboardList, TrendingUp, Landmark,
  CalendarDays, CalendarRange, Truck, Users2, KeyRound, Radio, Megaphone, Newspaper, Package, Bot, Film, Star, Plug
} from 'lucide-react';
import type { SectionType } from '@/context/LayoutContext';

export interface NavItem { 
  icon: any; 
  label: string; 
  path: string; 
  end?: boolean; 
  permission?: string; 
}

export interface NavContext { 
  can: (p: string) => boolean; 
  isAdmin: boolean; 
}

export interface Section { 
  id: SectionType; 
  title: string; 
  items: NavItem[]; 
  visibleWhen: (ctx: NavContext) => boolean; 
}

export const NAV_SECTIONS: Section[] = [
  {
    id: 'comercial',
    title: 'COMERCIAL',
    visibleWhen: ({ isAdmin }) => isAdmin,
    items: [
      { icon: LayoutDashboard, label: 'Dashboard Comercial', path: '/comercial', end: true },
      { icon: Users, label: 'Clientes', path: '/clientes' },
      { icon: BookOpen, label: 'Orçamentos', path: '/orcamentos' },
      { icon: FileText, label: 'Catálogo', path: '/catalogo' },
      { icon: FileStack, label: 'Templates', path: '/templates' },
    ],
  },
  {
    id: 'producao',
    title: 'PRODUÇÃO',
    visibleWhen: ({ can }) => can('ordem_do_dia') || can('fornecedores') || can('custos_projeto') || can('cronograma_edicao') || can('equipamentos'),
    items: [
      // Calendário, Board, Timeline e Cronograma são "views" acessadas por
      // pills no topo das páginas de produção (ProducaoViewsNav), não itens
      // de sidebar — estilo ClickUp. "Projetos" leva à Visão Geral (/producao),
      // que é a visão "Todos os Projetos"; na sidebar ele vira um dropdown
      // com a árvore de clientes → projetos.
      { icon: ClipboardList, label: 'Projetos', path: '/producao', permission: 'ordem_do_dia', end: true },
      // A Agenda é o calendário geral (diárias, ordens do dia, prazos e
      // entregas) e substituiu na sidebar as antigas entradas de Ordem do Dia,
      // Templates de Tarefas e Cronograma de Edição — as páginas continuam
      // existindo por rota e pelas abas dos projetos.
      { icon: CalendarDays, label: 'Agenda', path: '/producao/agenda' },
      // O que cada pessoa da equipe faz em cada dia da semana (a antiga planilha do cronograma).
      { icon: CalendarRange, label: 'Cronograma', path: '/producao/cronograma-edicao', permission: 'cronograma_edicao' },
      // Todos os vídeos de todos os projetos num lugar só (o que precisa de revisão, de ajuste, aprovado...).
      { icon: Film, label: 'Revisão de vídeos', path: '/producao/revisao-de-videos' },
      // Fila e histórico do bot Revisor • Qualidade (só consulta).
      { icon: Bot, label: 'Revisões do bot', path: '/producao/revisoes-do-bot' },
      // Guia e download do plugin de revisão para o Premiere Pro (o mesmo item está em Configurações, que toda a equipe vê).
      { icon: Plug, label: 'Plugins de edição', path: '/plugin' },
      { icon: Star, label: 'Portfólio', path: '/producao/portfolio', permission: 'portfolio' },
      { icon: Truck, label: 'Fornecedores', path: '/producao/fornecedores', permission: 'fornecedores' },
      { icon: Package, label: 'Equipamentos', path: '/producao/equipamentos', permission: 'equipamentos' },
      { icon: KeyRound, label: 'Acessos & Senhas', path: '/producao/acessos', permission: 'acessos' },
    ],
  },
  {
    id: 'financeiro',
    title: 'FINANCEIRO',
    visibleWhen: ({ can, isAdmin }) => isAdmin || can('custos_projeto') || can('reembolso'),
    items: [
      // Ordem da reforma (proposta do Vini): Dashboard, Movimentações, Projetos,
      // Notas, Contas, Reembolso, Análises, Metas, Custos Fixos, Configuração.
      // Permissões continuam as de sempre: admin vê tudo, produção só Projetos
      // (custos), o resto só Reembolso. Fluxo de Caixa saiu (a rota redireciona).
      { icon: BarChart3, label: 'Dashboard', path: '/financeiro', permission: 'financeiro_dashboard', end: true },
      { icon: ArrowUpCircle, label: 'Movimentações', path: '/financeiro/movimentacoes', permission: 'financeiro_admin' },
      { icon: Briefcase, label: 'Projetos', path: '/financeiro/custos-projeto', permission: 'custos_projeto' },
      { icon: Receipt, label: 'Notas', path: '/financeiro/notas', permission: 'notas_fornecedores' },
      { icon: Landmark, label: 'Contas', path: '/financeiro/contas', permission: 'financeiro_admin' },
      { icon: Receipt, label: 'Reembolso', path: '/financeiro/reembolso', permission: 'reembolso' },
      { icon: PieChart, label: 'Análises', path: '/financeiro/relatorios', permission: 'financeiro_admin' },
      { icon: TrendingUp, label: 'Metas', path: '/financeiro/metas', permission: 'financeiro_admin' },
      { icon: Landmark, label: 'Custos Fixos', path: '/financeiro/custos-fixos', permission: 'financeiro_admin' },
      { icon: Settings, label: 'Configuração', path: '/financeiro/configuracao', permission: 'financeiro_admin' },
    ],
  },
  {
    id: 'configuracoes',
    title: 'CONFIGURAÇÕES',
    visibleWhen: () => true,
    items: [
      { icon: Newspaper, label: 'Mural de Recados', path: '/mural' },
      { icon: Users2, label: 'Equipe', path: '/equipe' },
      { icon: Megaphone, label: 'Comunicados', path: '/comunicados', permission: 'admin' },
      { icon: Radio, label: 'Monitoramento', path: '/monitoramento', permission: 'admin' },
      { icon: Plug, label: 'Plugins de edição', path: '/plugin' },
      { icon: Settings, label: 'Configurações', path: '/configuracoes' },
      { icon: Bot, label: 'Automações', path: '/configuracoes/automacoes', permission: 'admin' },
      { icon: ClipboardList, label: 'Auditoria', path: '/auditoria', permission: 'admin' },
    ],
  },
];

export function getSectionItems(sectionId: SectionType, ctx: NavContext): NavItem[] {
  const section = NAV_SECTIONS.find(s => s.id === sectionId);
  if (!section) return [];
  return section.items.filter(item => {
    if (!item.permission) return true;
    if (item.permission === 'admin') return ctx.isAdmin;
    if (item.permission === 'financeiro_admin') return ctx.isAdmin;
    if (item.permission === 'financeiro_dashboard') return ctx.isAdmin;
    // Item exclusivo de quem só tem o cronograma (papel editor): quem tem
    // ordem_do_dia acessa o Cronograma pelas views, não pela sidebar.
    if (item.permission === 'cronograma_edicao_only') {
      return ctx.can('cronograma_edicao') && !ctx.can('ordem_do_dia');
    }
    return ctx.can(item.permission);
  });
}

export function getVisibleSections(ctx: NavContext): Section[] {
  return NAV_SECTIONS.filter(s => s.visibleWhen(ctx) && getSectionItems(s.id, ctx).length > 0);
}
