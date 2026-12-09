import { supabase } from '@/lib/supabase';
import { gerarSlug, type PortfolioItem } from '@/lib/portfolio';

/** O que a tela precisa de uma linha de portfolio_videos para mostrar o selo e abrir a edição. */
export interface PortfolioRow {
  id: string;
  video_version_id: string;
  group_id: string | null;
  project_id: string | null;
  titulo: string;
  descricao: string | null;
  tags: string[];
  mostrar_cliente: boolean;
  slug: string;
}

export const COLUNAS_PORTFOLIO = 'id, video_version_id, group_id, project_id, titulo, descricao, tags, mostrar_cliente, slug';

export interface DadosDoPortfolio { titulo: string; descricao: string | null; tags: string[]; mostrar_cliente: boolean }

/** Tudo o que já está no portfólio, só os ids (leve): versões e grupos. Sem acesso à tabela, vem vazio. */
export async function idsNoPortfolio(): Promise<{ versoes: Set<string>; grupos: Set<string> }> {
  const { data, error } = await supabase.from('portfolio_videos').select('video_version_id, group_id');
  const versoes = new Set<string>(); const grupos = new Set<string>();
  if (error) return { versoes, grupos };
  for (const r of (data as { video_version_id: string; group_id: string | null }[]) || []) {
    versoes.add(r.video_version_id);
    if (r.group_id) grupos.add(r.group_id);
  }
  return { versoes, grupos };
}

/** Quais destas versões já estão no portfólio. Quem não tem a permissão recebe lista vazia (a RLS nega). */
export async function portfolioDasVersoes(versionIds: string[]): Promise<PortfolioRow[]> {
  if (!versionIds.length) return [];
  const { data, error } = await supabase.from('portfolio_videos').select(COLUNAS_PORTFOLIO).in('video_version_id', versionIds);
  if (error) return []; // sem a tabela (migration ainda não aplicada) ou sem acesso: some o selo, o resto segue
  return (data as PortfolioRow[]) || [];
}

type Resultado = { row: PortfolioRow; erro?: undefined } | { row?: undefined; erro: 'ja_no_portfolio' | 'falha' };

/** Coloca UMA versão aprovada no portfólio. O link (slug) é curto e aleatório; se colidir, sorteia outro. */
export async function promoverParaPortfolio(
  alvo: { video_version_id: string; group_id: string | null; project_id: string | null },
  dados: DadosDoPortfolio,
  promovidoPor: string | null,
): Promise<Resultado> {
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const { data, error } = await supabase.from('portfolio_videos')
      .insert([{ ...alvo, ...dados, slug: gerarSlug(), promovido_por: promovidoPor }])
      .select(COLUNAS_PORTFOLIO).single();
    if (!error && data) return { row: data as PortfolioRow };
    const texto = `${error?.message || ''} ${error?.details || ''}`;
    if (error?.code === '23505') {
      if (/video_version_id/.test(texto)) return { erro: 'ja_no_portfolio' };
      if (/slug/.test(texto)) continue; // colisão de slug: tenta outro
    }
    return { erro: 'falha' };
  }
  return { erro: 'falha' };
}

export async function atualizarPortfolio(id: string, dados: DadosDoPortfolio): Promise<PortfolioRow | null> {
  const { data, error } = await supabase.from('portfolio_videos').update(dados).eq('id', id).select(COLUNAS_PORTFOLIO).single();
  return error || !data ? null : (data as PortfolioRow);
}

export async function removerDoPortfolio(id: string): Promise<boolean> {
  const { error } = await supabase.from('portfolio_videos').delete().eq('id', id);
  return !error;
}

// ── Página interna do Portfólio ─────────────────────────────────────────────

const COLUNAS_LISTA = `${COLUNAS_PORTFOLIO}, ordem, promovido_em, `
  + 'video:video_versions(file_name, duration_ms, stream_hls, stream_status), '
  + 'project:projects(name, client:clients(name))';

/** Todos os vídeos do portfólio, do mais recente para o mais antigo. A miniatura salva (data URI) vem à parte, só de quem precisa. */
export async function listarPortfolio(): Promise<PortfolioItem[] | null> {
  const { data, error } = await supabase.from('portfolio_videos').select(COLUNAS_LISTA).order('promovido_em', { ascending: false });
  if (error) return null;
  return ((data as any[]) || []).map((r): PortfolioItem => ({
    id: r.id, video_version_id: r.video_version_id, group_id: r.group_id, project_id: r.project_id,
    titulo: r.titulo, descricao: r.descricao, tags: r.tags || [], mostrar_cliente: r.mostrar_cliente,
    slug: r.slug, ordem: r.ordem, promovido_em: r.promovido_em,
    file_name: r.video?.file_name ?? null, duration_ms: r.video?.duration_ms ?? null,
    stream_hls: r.video?.stream_hls ?? null, stream_status: r.video?.stream_status ?? null,
    thumb_url: null,
    projeto_nome: r.project?.name ?? null, cliente_nome: r.project?.client?.name ?? null,
  }));
}

/** Miniaturas salvas no vídeo (imagem inteira dentro da linha: só pedimos as que não têm capa do Stream). */
export async function miniaturasDasVersoes(versionIds: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let i = 0; i < versionIds.length; i += 20) {
    const { data } = await supabase.from('video_versions').select('id, thumb_url').in('id', versionIds.slice(i, i + 20));
    (data || []).forEach((r: any) => { if (r.thumb_url) out[r.id] = r.thumb_url; });
  }
  return out;
}

export interface SelecaoRow {
  id: string;
  titulo: string;
  descricao: string | null;
  slug: string;
  criado_em: string;
  itens: { portfolio_video_id: string; ordem: number }[];
}

export async function listarSelecoes(): Promise<SelecaoRow[] | null> {
  const { data, error } = await supabase.from('portfolio_selecoes')
    .select('id, titulo, descricao, slug, criado_em, itens:portfolio_selecao_itens(portfolio_video_id, ordem)')
    .order('criado_em', { ascending: false });
  if (error) return null;
  return ((data as SelecaoRow[]) || []).map(r => ({ ...r, itens: r.itens || [] }));
}

/** Cria a seleção e os itens (na ordem recebida). Se os itens falharem, desfaz a seleção: nada fica pela metade. */
export async function criarSelecao(
  dados: { titulo: string; descricao: string | null }, videoIds: string[], criadoPor: string | null,
): Promise<SelecaoRow | null> {
  let sel: { id: string; slug: string; criado_em: string } | null = null;
  for (let t = 0; t < 5 && !sel; t++) {
    const { data, error } = await supabase.from('portfolio_selecoes')
      .insert([{ ...dados, slug: gerarSlug(), criado_por: criadoPor }]).select('id, slug, criado_em').single();
    if (!error && data) sel = data as any;
    else if (!(error?.code === '23505' && /slug/.test(`${error.message} ${error.details}`))) return null;
  }
  if (!sel) return null;
  const itens = videoIds.map((id, i) => ({ selecao_id: sel!.id, portfolio_video_id: id, ordem: i }));
  if (itens.length) {
    const { error } = await supabase.from('portfolio_selecao_itens').insert(itens);
    if (error) { await supabase.from('portfolio_selecoes').delete().eq('id', sel.id); return null; }
  }
  return { id: sel.id, slug: sel.slug, criado_em: sel.criado_em, ...dados, itens: itens.map(i => ({ portfolio_video_id: i.portfolio_video_id, ordem: i.ordem })) };
}

/** Salva título, nota, vídeos e ordem. Grava os que ficam (com a ordem nova) e só depois tira os que saíram. */
export async function salvarSelecao(
  s: SelecaoRow, dados: { titulo: string; descricao: string | null }, videoIds: string[],
): Promise<boolean> {
  const { error: e1 } = await supabase.from('portfolio_selecoes').update(dados).eq('id', s.id);
  if (e1) return false;
  if (videoIds.length) {
    const { error: e2 } = await supabase.from('portfolio_selecao_itens').upsert(
      videoIds.map((id, i) => ({ selecao_id: s.id, portfolio_video_id: id, ordem: i })),
      { onConflict: 'selecao_id,portfolio_video_id' });
    if (e2) return false;
  }
  const sairam = s.itens.map(i => i.portfolio_video_id).filter(id => !videoIds.includes(id));
  if (sairam.length) {
    const { error: e3 } = await supabase.from('portfolio_selecao_itens').delete().eq('selecao_id', s.id).in('portfolio_video_id', sairam);
    if (e3) return false;
  }
  return true;
}

export async function excluirSelecao(id: string): Promise<boolean> {
  const { error } = await supabase.from('portfolio_selecoes').delete().eq('id', id);
  return !error;
}
