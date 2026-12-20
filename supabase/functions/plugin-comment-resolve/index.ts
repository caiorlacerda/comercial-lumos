// Plugin de revisão (Premiere / DaVinci): PATCH /plugin-comment-resolve  { comment_id, resolved }
// (POST com o mesmo corpo também vale: alguns ambientes CEP antigos lidam mal com PATCH).
// Só atualiza review_comments.resolved: não muda status do vídeo nem cria notificação.
// Mesma regra de freela_marcar_resolvido: freela precisa de ver_videos e, em comentário de cliente, de
// ver_comentarios_cliente. Sem acesso: 404 sem_acesso.
// Deploy: supabase functions deploy plugin-comment-resolve --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import {
  MENSAGENS_DE_ERRO, acessoEstaValido, lerPedidoDeResolver, permissoesParaVideo, podeResolverComentario,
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
const erro = (codigo: string, status: number) =>
  json({ error: codigo, message: (MENSAGENS_DE_ERRO as Record<string, string>)[codigo] ?? codigo }, status)

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: CORS })
  if (req.method !== 'PATCH' && req.method !== 'POST') return erro('metodo_nao_permitido', 405)

  try {
    const quem = await exigirSessaoDoPlugin(req, db, CORS)
    if (quem instanceof Response) return quem

    const pedido = lerPedidoDeResolver(await req.json().catch(() => null))
    if (!pedido) return erro('pedido_invalido', 400)

    const { data: comentario } = await db.from('review_comments')
      .select('id, is_team, video_version_id').eq('id', pedido.comment_id).maybeSingle()
    if (!comentario) return erro('sem_acesso', 404)
    const { data: versao } = await db.from('video_versions')
      .select('id, project_id, task_id').eq('id', comentario.video_version_id).maybeSingle()
    if (!versao) return erro('sem_acesso', 404)

    // deno-lint-ignore no-explicit-any
    let acessos: any[] = []
    if (quem.tipo === 'freela') {
      const { data } = await db.from('freela_acessos')
        .select('project_id, task_id, ver_videos, ver_comentarios_cliente, ativo, valido_ate')
        .eq('app_user_id', quem.appUserId).eq('project_id', versao.project_id).eq('ativo', true)
      const agora = new Date()
      // deno-lint-ignore no-explicit-any
      acessos = (data ?? []).filter((a: any) => acessoEstaValido(a, agora))
    }
    const permissoes = permissoesParaVideo(quem.tipo, acessos, versao)
    if (!permissoes || !podeResolverComentario(comentario, permissoes)) return erro('sem_acesso', 404)

    const { error } = await db.from('review_comments').update({ resolved: pedido.resolved }).eq('id', comentario.id)
    if (error) { console.error('plugin-comment-resolve: update', error.code); return erro('erro_interno', 500) }

    return json({ id: comentario.id, resolved: pedido.resolved })
  } catch (e) {
    console.error('plugin-comment-resolve: erro', (e as Error)?.name)
    return erro('erro_interno', 500)
  }
})
