// Plugin de revisão (Premiere / DaVinci): POST /plugin-comment-reply  { comment_id, body }
// Responde a um comentário (thread). Grava em review_comment_replies como equipe (is_team = true).
//   Autor: SEMPRE pela sessão do plugin (nome e id vêm de app_users, nunca do corpo); author_tipo = 'equipe' | 'freela'.
//   Regra: a mesma de ver o comentário. Equipe responde tudo; freela precisa de ver_videos no vídeo e, em comentário
//   de cliente, de ver_comentarios_cliente. Sem permissão (ou comentário inexistente): 403 sem_permissao, igual nos dois
//   casos, para não revelar se o id existe.
//   Corpo: body de 1 a 5000 caracteres (depois do trim). Sucesso: 201 com a resposta no formato de `replies`.
// Deploy: supabase functions deploy plugin-comment-reply --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import {
  MENSAGENS_DE_ERRO, acessoEstaValido, lerPedidoDeResposta, montarResposta, permissoesParaVideo, podeResponderComentario,
} from '../_shared/pluginNle.mjs'
import { exigirSessaoDoPlugin } from '../_shared/pluginSessao.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Max-Age': '86400',
}
const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const MENSAGENS = MENSAGENS_DE_ERRO as Record<string, string>
const erro = (codigo: string, status: number, mensagem?: string) =>
  json({ error: codigo, message: mensagem ?? MENSAGENS[codigo] ?? codigo }, status)
const SEM_PERMISSAO = () => erro('sem_permissao', 403, MENSAGENS.sem_permissao_responder)

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: CORS })
  if (req.method !== 'POST') return erro('metodo_nao_permitido', 405)

  try {
    const quem = await exigirSessaoDoPlugin(req, db, CORS)
    if (quem instanceof Response) return quem

    const pedido = lerPedidoDeResposta(await req.json().catch(() => null))
    if (!pedido) return erro('pedido_invalido', 400)

    const { data: comentario } = await db.from('review_comments')
      .select('id, is_team, video_version_id').eq('id', pedido.comment_id).maybeSingle()
    const { data: versao } = comentario
      ? await db.from('video_versions').select('id, project_id, task_id').eq('id', comentario.video_version_id).maybeSingle()
      : { data: null }

    // deno-lint-ignore no-explicit-any
    let acessos: any[] = []
    if (versao && quem.tipo === 'freela') {
      const { data } = await db.from('freela_acessos')
        .select('project_id, task_id, ver_videos, ver_comentarios_cliente, ativo, valido_ate')
        .eq('app_user_id', quem.appUserId).eq('project_id', versao.project_id).eq('ativo', true)
      const agora = new Date()
      // deno-lint-ignore no-explicit-any
      acessos = (data ?? []).filter((a: any) => acessoEstaValido(a, agora))
    }
    const permissoes = versao ? permissoesParaVideo(quem.tipo, acessos, versao) : null
    if (!podeResponderComentario(comentario, permissoes)) return SEM_PERMISSAO()

    // Nome e id vêm do cadastro da sessão. O corpo só traz o texto.
    const { data: perfil } = await db.from('app_users').select('id, full_name').eq('id', quem.appUserId).maybeSingle()
    if (!perfil) return SEM_PERMISSAO()

    const { data: resposta, error } = await db.from('review_comment_replies').insert({
      comment_id: comentario.id,
      author_name: String(perfil.full_name ?? '').trim() || (quem.tipo === 'freela' ? 'Freela' : 'Equipe'),
      author_user_id: perfil.id,
      author_tipo: quem.tipo,
      is_team: true,
      body: pedido.body,
    }).select('id, author_name, author_tipo, is_team, body, created_at').single()
    if (error || !resposta) {
      console.error('plugin-comment-reply: insert', error?.code)
      return erro('erro_interno', 500)
    }

    return json(montarResposta(resposta), 201)
  } catch (e) {
    console.error('plugin-comment-reply: erro', (e as Error)?.name)
    return erro('erro_interno', 500)
  }
})
