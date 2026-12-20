/**
 * Conversa com o banco para as respostas dos comentários da revisão.
 *
 * - Equipe interna: lê e grava direto em review_comment_replies (a RLS deixa só a equipe interna).
 * - Freela: nunca toca na tabela; responde pela função freela_responder_comentario (as respostas dele
 *   vêm no campo 'respostas' de freela_get_review).
 * A revisão pública do cliente não importa este arquivo: o cliente não responde nem vê respostas.
 */
import { supabase } from '@/lib/supabase';
import {
  agruparPorComentario, ehRespostasIndisponivel, normalizarResposta, validarResposta,
  type RespostaDoComentario,
} from '@/lib/respostasDeComentario';

const COLUNAS = 'id, comment_id, author_name, author_user_id, author_tipo, is_team, body, created_at';
const LOTE = 100;

export interface RespostasCarregadas {
  porComentario: Record<string, RespostaDoComentario[]>;
  /** false quando a tabela ainda não existe (migration não aplicada): a tela esconde o "Responder". */
  disponivel: boolean;
}

/**
 * Carrega as respostas de vários comentários numa consulta SEPARADA da dos comentários: se falhar, a tela de
 * revisão continua igual a antes (sem respostas). Nunca lança.
 */
export async function carregarRespostasDaEquipe(commentIds: string[]): Promise<RespostasCarregadas> {
  const ids = [...new Set(commentIds)];
  if (!ids.length) return { porComentario: {}, disponivel: true };
  const linhas: unknown[] = [];
  try {
    for (let i = 0; i < ids.length; i += LOTE) {
      const { data, error } = await supabase.from('review_comment_replies')
        .select(COLUNAS).in('comment_id', ids.slice(i, i + LOTE)).order('created_at', { ascending: true });
      if (error) return { porComentario: {}, disponivel: !ehRespostasIndisponivel(error) };
      linhas.push(...(data ?? []));
    }
  } catch {
    return { porComentario: {}, disponivel: true };
  }
  return { porComentario: agruparPorComentario(linhas), disponivel: true };
}

/** A equipe responde: author_user_id é o app_users.id de quem está logado. Lança em caso de erro. */
export async function responderComoEquipe(
  p: { commentId: string; authorName: string; authorUserId: string | null; texto: string },
): Promise<RespostaDoComentario> {
  const v = validarResposta(p.texto);
  if (!v.ok) throw new Error(v.mensagem);
  const { data, error } = await supabase.from('review_comment_replies')
    .insert({
      comment_id: p.commentId, author_name: p.authorName, author_user_id: p.authorUserId,
      author_tipo: 'equipe', is_team: true, body: v.texto,
    })
    .select(COLUNAS).single();
  if (error) throw error;
  const r = normalizarResposta(data, p.commentId);
  if (!r) throw new Error('resposta inválida');
  return r;
}

/** Apaga a PRÓPRIA resposta (a RLS só deixa ao autor). Devolve false se nada foi apagado. */
export async function apagarRespostaDaEquipe(id: string): Promise<boolean> {
  const { data, error } = await supabase.from('review_comment_replies').delete().eq('id', id).select('id');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

/** O freela responde pela função do banco, que confere o acesso a este comentário. Lança em caso de erro. */
export async function responderComoFreela(commentId: string, texto: string): Promise<RespostaDoComentario> {
  const v = validarResposta(texto);
  if (!v.ok) throw new Error(v.mensagem);
  const { data, error } = await supabase.rpc('freela_responder_comentario', { p_comment_id: commentId, p_body: v.texto });
  if (error) throw error;
  const r = normalizarResposta(data, commentId);
  if (!r) throw new Error('resposta inválida');
  return r;
}
