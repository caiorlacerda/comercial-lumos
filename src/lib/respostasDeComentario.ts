/**
 * Respostas a comentários da revisão (thread). Só regra pura: nada de React nem de Supabase aqui,
 * para o teste em scripts/testes/respostasComentario.test.mjs carregar este arquivo direto no Node.
 * (A conversa com o banco fica em respostasDeComentarioApi.ts.)
 */

export type AutorDaResposta = 'equipe' | 'freela' | 'cliente';

export interface RespostaDoComentario {
  id: string;
  comment_id: string | null;
  author_name: string;
  author_tipo: AutorDaResposta;
  is_team: boolean;
  /** Só a equipe recebe este campo (o freela não vê o id interno de ninguém). */
  author_user_id: string | null;
  body: string;
  created_at: string;
}

export const LIMITE_RESPOSTA = 5000;

export const MENSAGEM_RESPOSTA_VAZIA = 'Escreva a resposta antes de enviar.';
export const MENSAGEM_RESPOSTA_LONGA = `A resposta pode ter até ${LIMITE_RESPOSTA} caracteres.`;
export const MENSAGEM_RESPOSTA_SEM_ACESSO = 'Você não tem permissão para responder a este comentário.';
export const MENSAGEM_RESPOSTA_INDISPONIVEL = 'As respostas ainda não estão disponíveis. Avise a equipe da Lumos.';
export const MENSAGEM_RESPOSTA_ERRO = 'Não foi possível enviar a resposta. Tente de novo.';

export type ValidacaoDaResposta =
  | { ok: true; texto: string }
  | { ok: false; motivo: 'vazio' | 'longo'; mensagem: string };

/** 1..5000 caracteres depois de tirar os espaços das pontas (o mesmo que o banco confere). */
export function validarResposta(texto: string | null | undefined): ValidacaoDaResposta {
  const limpo = (texto ?? '').trim();
  if (!limpo) return { ok: false, motivo: 'vazio', mensagem: MENSAGEM_RESPOSTA_VAZIA };
  if (limpo.length > LIMITE_RESPOSTA) return { ok: false, motivo: 'longo', mensagem: MENSAGEM_RESPOSTA_LONGA };
  return { ok: true, texto: limpo };
}

const TIPOS: AutorDaResposta[] = ['equipe', 'freela', 'cliente'];

export function rotuloDoAutorDaResposta(tipo: string | null | undefined): string {
  if (tipo === 'freela') return 'Freela';
  if (tipo === 'cliente') return 'Cliente';
  return 'Equipe';
}

/** Aceita a linha do banco ou o item de freela_get_review; devolve null se não for uma resposta de verdade. */
export function normalizarResposta(bruto: unknown, commentId?: string | null): RespostaDoComentario | null {
  if (!bruto || typeof bruto !== 'object') return null;
  const r = bruto as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.body !== 'string') return null;
  if (typeof r.created_at !== 'string' || !r.created_at) return null;
  const tipo: AutorDaResposta = TIPOS.includes(r.author_tipo as AutorDaResposta)
    ? (r.author_tipo as AutorDaResposta)
    : r.is_team === false ? 'cliente' : 'equipe';
  return {
    id: r.id,
    comment_id: typeof r.comment_id === 'string' ? r.comment_id : commentId ?? null,
    author_name: typeof r.author_name === 'string' && r.author_name.trim() ? r.author_name : rotuloDoAutorDaResposta(tipo),
    author_tipo: tipo,
    is_team: typeof r.is_team === 'boolean' ? r.is_team : tipo === 'equipe',
    author_user_id: typeof r.author_user_id === 'string' ? r.author_user_id : null,
    body: r.body,
    created_at: r.created_at,
  };
}

/** Mais antiga primeiro; o id desempata para a ordem não pular entre cargas. */
export function ordenarRespostas(lista: RespostaDoComentario[]): RespostaDoComentario[] {
  return [...lista].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

/** A lista de respostas de um comentário (o campo 'respostas' de freela_get_review). Qualquer coisa estranha vira lista vazia. */
export function normalizarRespostas(bruto: unknown, commentId?: string | null): RespostaDoComentario[] {
  if (!Array.isArray(bruto)) return [];
  return ordenarRespostas(bruto.flatMap(x => normalizarResposta(x, commentId) ?? []));
}

/** Junta a resposta que acabou de ser enviada à thread, sem duplicar (a carga seguinte do servidor traz a mesma). */
export function mesclarResposta(lista: RespostaDoComentario[], nova: RespostaDoComentario): RespostaDoComentario[] {
  return ordenarRespostas([...lista.filter(r => r.id !== nova.id), nova]);
}

/** Une a thread vinda do servidor com as respostas locais ainda não carregadas, sem repetir id. */
export function mesclarRespostas(base: RespostaDoComentario[], extras: RespostaDoComentario[]): RespostaDoComentario[] {
  return extras.reduce((acc, r) => mesclarResposta(acc, r), ordenarRespostas(base));
}

export function removerResposta(lista: RespostaDoComentario[], id: string): RespostaDoComentario[] {
  return lista.filter(r => r.id !== id);
}

/** Linhas soltas da tabela → { id do comentário: respostas em ordem }. */
export function agruparPorComentario(linhas: unknown): Record<string, RespostaDoComentario[]> {
  const grupos: Record<string, RespostaDoComentario[]> = {};
  if (!Array.isArray(linhas)) return grupos;
  for (const linha of linhas) {
    const r = normalizarResposta(linha);
    if (!r?.comment_id) continue;
    (grupos[r.comment_id] ||= []).push(r);
  }
  for (const id of Object.keys(grupos)) grupos[id] = ordenarRespostas(grupos[id]);
  return grupos;
}

/** "agora", "há 5 min", "há 3 h", "há 2 d" e, passada uma semana, a data (dd/mm/aaaa). */
export function tempoRelativo(iso: string | null | undefined, agora: number = Date.now()): string {
  const t = Date.parse(iso ?? '');
  if (Number.isNaN(t)) return '';
  const seg = Math.max(0, Math.floor((agora - t) / 1000));
  if (seg < 60) return 'agora';
  const min = Math.floor(seg / 60);
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `há ${d} d`;
  return new Date(t).toLocaleDateString('pt-BR');
}

function textoDoErro(erro: unknown): string {
  const e = erro as { message?: string; code?: string; details?: string } | null;
  return [e?.message, e?.code, e?.details].filter(Boolean).join(' ') || String(erro ?? '');
}

/**
 * A migration das respostas ainda não foi aplicada (tabela ou função inexistente). Nesse caso a tela
 * segue como era antes, sem respostas. 42P01 = tabela, 42883 = função, PGRST202/205 = o PostgREST não a conhece.
 */
export function ehRespostasIndisponivel(erro: unknown): boolean {
  return /42P01|42883|PGRST202|PGRST205|schema cache|does not exist|could not find the (function|table)/i
    .test(textoDoErro(erro));
}

/** O banco recusa com 'sem_acesso' ou 'sem_permissao'. */
export function ehRespostaSemAcesso(erro: unknown): boolean {
  return /sem_acesso|sem_permissao|row-level security|42501/i.test(textoDoErro(erro));
}

export function mensagemDeErroDaResposta(erro: unknown): string {
  if (ehRespostaSemAcesso(erro)) return MENSAGEM_RESPOSTA_SEM_ACESSO;
  if (ehRespostasIndisponivel(erro)) return MENSAGEM_RESPOSTA_INDISPONIVEL;
  const t = textoDoErro(erro);
  if (/vazi|empty|check constraint|min/i.test(t) && /resposta|body|texto/i.test(t)) return MENSAGEM_RESPOSTA_VAZIA;
  if (/longo|too long|5000|max/i.test(t) && /resposta|body|texto/i.test(t)) return MENSAGEM_RESPOSTA_LONGA;
  return MENSAGEM_RESPOSTA_ERRO;
}
