// Plugin de revisão (Premiere / DaVinci): GET /plugin-video-comments?version_id=<uuid>
// Dados da versão (fps, duração, miniatura) + comentários no timecode exato + anotações.
//   Sem versão ou sem acesso: 404 sem_acesso (a mesma resposta, para não revelar ids).
//   Freela sem ver_comentarios_cliente: os comentários do cliente (is_team = false) não saem.
//   V2: cada comentário traz `replies` (respostas de review_comment_replies por created_at e id; [] quando não há). Só
//   dos comentários que saem. Se a tabela ainda não existe (migration 2026122001 pendente), `replies` sai vazio.
// Deploy: supabase functions deploy plugin-video-comments --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import {
  MENSAGENS_DE_ERRO, acessoEstaValido, ehUuid, emBlocos, montarComentarios, montarVersao, permissoesParaVideo,
} from '../_shared/pluginNle.mjs'
import { exigirSessaoDoPlugin, lerPaginado } from '../_shared/pluginSessao.ts'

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

// deno-lint-ignore no-explicit-any
type Linha = Record<string, any>

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: CORS })
  if (req.method !== 'GET') return erro('metodo_nao_permitido', 405)

  try {
    const quem = await exigirSessaoDoPlugin(req, db, CORS)
    if (quem instanceof Response) return quem

    const versionId = new URL(req.url).searchParams.get('version_id')
    if (!ehUuid(versionId)) return erro('pedido_invalido', 400)

    const { data: versao } = await db.from('video_versions')
      .select('id, project_id, task_id, versao, file_name, fps, duration_ms, stream_uid, stream_status, stream_hls')
      .eq('id', versionId).maybeSingle()
    if (!versao) return erro('sem_acesso', 404)

    let acessos: Linha[] = []
    if (quem.tipo === 'freela') {
      const { data } = await db.from('freela_acessos')
        .select('project_id, task_id, ver_videos, ver_comentarios_cliente, ativo, valido_ate')
        .eq('app_user_id', quem.appUserId).eq('project_id', versao.project_id).eq('ativo', true)
      const agora = new Date()
      acessos = (data ?? []).filter((a: Linha) => acessoEstaValido(a, agora))
    }
    const permissoes = permissoesParaVideo(quem.tipo, acessos, versao)
    if (!permissoes) return erro('sem_acesso', 404)

    const comentarios = await lerPaginado<Linha>((de, ate) => db.from('review_comments')
      .select('id, timecode_ms, author_name, author_tipo, is_team, body, resolved, created_at')
      .eq('video_version_id', versionId).order('timecode_ms').order('created_at').order('id').range(de, ate))

    // Só dos comentários que vão sair (freela sem acesso ao cliente nem lê as anotações deles).
    const visiveis = comentarios.filter(c => permissoes.can_see_client_comments || c.is_team === true)
    const anotacoes: Record<string, Linha[]> = {}
    for (const bloco of emBlocos(visiveis.map(c => c.id), 100)) {
      // Colunas pontuais do JSON (cor e pontos): o conteúdo de uma anotação 'image' nunca é lido.
      const linhas = await lerPaginado<Linha>((de, ate) => db.from('review_annotations')
        .select('id, comment_id, type, created_at, color:data->>color, points:data->points')
        .in('comment_id', bloco).order('created_at').order('id').range(de, ate))
      for (const a of linhas) {
        let pontos = a.points
        if (typeof pontos === 'string') { try { pontos = JSON.parse(pontos) } catch { pontos = [] } }
        ;(anotacoes[a.comment_id] ||= []).push({ id: a.id, type: a.type, data: { color: a.color, points: pontos } })
      }
    }

    // Respostas só dos comentários visíveis. Falha na leitura (ex.: migration pendente) não derruba a rota: v0.1.0 segue.
    const respostas: Record<string, Linha[]> = {}
    try {
      for (const bloco of emBlocos(visiveis.map(c => c.id), 100)) {
        const linhas = await lerPaginado<Linha>((de, ate) => db.from('review_comment_replies')
          .select('id, comment_id, author_name, author_tipo, is_team, body, created_at')
          .in('comment_id', bloco).order('created_at').order('id').range(de, ate))
        for (const r of linhas) (respostas[r.comment_id] ||= []).push(r)
      }
    } catch (e) {
      console.error('plugin-video-comments: respostas', (e as Error)?.message)
    }

    return json({
      version: montarVersao(versao),
      permissions: permissoes,
      comments: montarComentarios(comentarios, anotacoes, permissoes, respostas),
    })
  } catch (e) {
    console.error('plugin-video-comments: erro', (e as Error)?.message)
    return erro('erro_interno', 500)
  }
})
