/**
 * PORTFÓLIO DE VÍDEOS — regras puras (sem acesso a banco, sem '@/'): ficam aqui para serem testadas
 * em scripts/testes/portfolio.test.mjs.
 *
 * Um vídeo entra no portfólio por UMA versão aprovada (video_versions.id). O link público usa um
 * "slug" curto e aleatório; nada do link revela comentários ou dados internos.
 */

export const TAGS_SUGERIDAS = ['Institucional', 'Evento', 'Live', 'Campanha', 'Social', 'Depoimento'] as const;

export const MAX_TAGS = 8;
export const MAX_TAG_CHARS = 30;

/** Linha de portfolio_videos como a página interna a usa (com o que vem do vídeo, do projeto e do cliente). */
export interface PortfolioItem {
  id: string;
  video_version_id: string;
  group_id: string | null;
  project_id: string | null;
  titulo: string;
  descricao: string | null;
  tags: string[];
  mostrar_cliente: boolean;
  slug: string;
  ordem: number;
  promovido_em: string;
  // Do vídeo e do projeto:
  file_name: string | null;
  duration_ms: number | null;
  stream_hls: string | null;
  stream_status: string | null;
  thumb_url: string | null;
  projeto_nome: string | null;
  cliente_nome: string | null;
}

/** O que as RPCs públicas devolvem para UM vídeo. */
export interface VideoPublico {
  id: string;
  slug: string;
  titulo: string;
  descricao: string | null;
  tags: string[];
  cliente_nome: string | null;
  thumb_url: string | null;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  stream_uid: string | null;
  stream_hls: string | null;
  promovido_em: string;
}

export interface SelecaoPublica {
  id: string;
  slug: string;
  titulo: string;
  descricao: string | null;
  criado_em: string;
  videos: VideoPublico[];
}

const ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789'; // sem i, l, o, 0, 1: não confunde quando alguém lê o link em voz alta

/** Slug curto e aleatório (padrão: 8 caracteres ≈ 40 bits). Usa o gerador criptográfico do navegador. */
export function gerarSlug(tamanho = 8, aleatorio: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const limite = 256 - (256 % ALFABETO.length); // descarta o resto para não favorecer letras
  let out = '';
  while (out.length < tamanho) {
    for (const b of aleatorio(tamanho * 2)) {
      if (b >= limite) continue;
      out += ALFABETO[b % ALFABETO.length];
      if (out.length === tamanho) break;
    }
  }
  return out;
}

/** "Campanha_Natal_2026_v03.mp4" → "Campanha Natal 2026". Sem extensão, sem sufixo de versão, sem underline. */
export function tituloDoArquivo(nome: string | null | undefined): string {
  let t = (nome ?? '').trim();
  t = t.replace(/\.[A-Za-z0-9]{2,5}$/, '');
  t = t.replace(/[\s_.-]+v\s?(?:\d{1,3}|final)$/i, '');
  t = t.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function normalizarTag(t: string): string {
  return t.replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_CHARS);
}

/** Acrescenta uma tag sem repetir (ignora maiúsculas e acentos) e respeitando o limite. */
export function adicionarTag(tags: string[], nova: string): string[] {
  const t = normalizarTag(nova);
  if (!t) return tags;
  if (tags.some((x) => semAcento(x) === semAcento(t))) return tags;
  if (tags.length >= MAX_TAGS) return tags;
  return [...tags, t];
}

export function removerTag(tags: string[], tag: string): string[] {
  return tags.filter((x) => x !== tag);
}

export const urlDoVideo = (origem: string, slug: string) => `${origem}/portfolio/${slug}`;
export const urlDaSelecao = (origem: string, slug: string) => `${origem}/portfolio/selecao/${slug}`;

/** 83000 → "1:23"; 3 725 000 → "1:02:05". Sem duração, null. */
export function formatarDuracao(ms: number | null | undefined): string | null {
  if (!ms || ms <= 0) return null;
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const dois = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${dois(m)}:${dois(s)}` : `${m}:${dois(s)}`;
}

export interface FiltrosPortfolio { busca: string; cliente: string; tag: string }

/** Busca por título, cliente ou projeto (sem acento, sem maiúscula) + filtro exato de cliente e de tag. */
export function filtrarPortfolio<T extends Pick<PortfolioItem, 'titulo' | 'cliente_nome' | 'projeto_nome' | 'tags'>>(itens: T[], f: FiltrosPortfolio): T[] {
  const q = semAcento(f.busca.trim());
  return itens.filter((i) => {
    if (f.cliente && i.cliente_nome !== f.cliente) return false;
    if (f.tag && !i.tags.some((t) => semAcento(t) === semAcento(f.tag))) return false;
    if (!q) return true;
    return [i.titulo, i.cliente_nome, i.projeto_nome].some((c) => c && semAcento(c).includes(q));
  });
}

/** Clientes e tags que existem na lista, para os filtros (ordem alfabética sem acento). */
export function opcoesDeFiltro(itens: Pick<PortfolioItem, 'cliente_nome' | 'tags'>[]): { clientes: string[]; tags: string[] } {
  const ordenar = (a: string, b: string) => semAcento(a).localeCompare(semAcento(b), 'pt-BR');
  const clientes = [...new Set(itens.map((i) => i.cliente_nome).filter((c): c is string => !!c))].sort(ordenar);
  const mapa = new Map<string, string>();
  for (const i of itens) for (const t of i.tags) if (!mapa.has(semAcento(t))) mapa.set(semAcento(t), t);
  return { clientes, tags: [...mapa.values()].sort(ordenar) };
}

/** Move o item de `de` para `para` (reordenar a seleção). Fora do intervalo, devolve a lista como veio. */
export function moverItem<T>(lista: T[], de: number, para: number): T[] {
  if (de === para || de < 0 || para < 0 || de >= lista.length || para >= lista.length) return lista;
  const copia = [...lista];
  const [x] = copia.splice(de, 1);
  copia.splice(para, 0, x);
  return copia;
}

/** O slug de uma URL do app (`/portfolio/abc` ou `/portfolio/selecao/abc`), para a página pública. */
export const slugValido = (s: string | undefined | null) => !!s && /^[a-z0-9]{4,40}$/i.test(s);

/**
 * Dos vídeos marcados, quais podem ir para o portfólio: só os APROVADOS que ainda não estão lá.
 * O resto é "ignorado" (a tela avisa quantos). `jaNoPortfolio` recebe a versão e o grupo do vídeo.
 */
export function separarElegiveis<T extends { status: string }>(marcados: T[], jaNoPortfolio: (v: T) => boolean): { elegiveis: T[]; ignorados: number } {
  const elegiveis = marcados.filter((v) => v.status === 'APROVADO' && !jaNoPortfolio(v));
  return { elegiveis, ignorados: marcados.length - elegiveis.length };
}
