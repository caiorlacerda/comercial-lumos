// Plugin de revisão (Premiere / DaVinci): GET /plugin-projects[?q=...]
// Árvore projeto → vídeo → versões, com as contagens de comentários de cada versão.
//   equipe: todos os projetos que têm versão de vídeo.
//   freela: só o que o acesso dele cobre (ver_videos), pela mesma regra de freela_acesso_para.
// Deploy: supabase functions deploy plugin-projects --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import {
  MENSAGENS_DE_ERRO, acessoEstaValido, aplicarContagens, contarComentarios, emBlocos, filtrarPorBusca,
  montarArvore, permissoesParaVideo,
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
    const q = new URL(req.url).searchParams.get('q')?.slice(0, 100) ?? ''

    // Freela: as linhas de acesso DELE (lidas a cada chamada: nada fica congelado na sessão).
    let acessos: Linha[] = []
    if (quem.tipo === 'freela') {
      acessos = await lerPaginado<Linha>((de, ate) => db.from('freela_acessos')
        .select('id, project_id, task_id, ver_videos, ver_comentarios_cliente, ativo, valido_ate')
        .eq('app_user_id', quem.appUserId).eq('ativo', true).order('id').range(de, ate))
      const agora = new Date()
      acessos = acessos.filter(a => acessoEstaValido(a, agora))
      if (!acessos.length) return json({ projects: [] })
    }

    // Versões de vídeo (787 hoje: paginado).
    const idsDeProjeto = [...new Set(acessos.map(a => a.project_id))]
    let versoes = await lerPaginado<Linha>((de, ate) => {
      let c = db.from('video_versions')
        .select('id, project_id, task_id, group_id, versao, file_name, fps, duration_ms, stream_uid, created_at')
        .order('id').range(de, ate)
      if (quem.tipo === 'freela') c = c.in('project_id', idsDeProjeto)
      return c
    })

    // Permissões por versão (equipe: tudo; freela: precisa de ver_videos para aquele vídeo).
    const permissoes: Record<string, { can_see_client_comments: boolean; can_resolve: boolean }> = {}
    versoes = versoes.filter(v => {
      const p = permissoesParaVideo(quem.tipo, acessos, v)
      if (p) permissoes[v.id] = p
      return !!p
    })
    if (!versoes.length) return json({ projects: [] })

    // Projetos e clientes.
    const projetos: Linha[] = []
    for (const bloco of emBlocos([...new Set(versoes.map(v => v.project_id))], 100)) {
      const { data, error } = await db.from('projects').select('id, code, name, client_id').in('id', bloco)
      if (error) throw new Error(`projects: ${error.code}`)
      projetos.push(...(data ?? []))
    }
    const nomesDeCliente = new Map<string, string>()
    for (const bloco of emBlocos([...new Set(projetos.map(p => p.client_id).filter(Boolean))], 100)) {
      const { data, error } = await db.from('clients').select('id, name').in('id', bloco)
      if (error) throw new Error(`clients: ${error.code}`)
      for (const c of data ?? []) nomesDeCliente.set(c.id, c.name)
    }
    for (const p of projetos) p.clients = p.client_id && nomesDeCliente.has(p.client_id) ? { name: nomesDeCliente.get(p.client_id) } : null

    // Árvore + busca primeiro; só depois as contagens, das versões que sobraram.
    const arvore = filtrarPorBusca(montarArvore({ projetos, versoes, contagens: {} }), q)
    const idsVisiveis = arvore.projects.flatMap((p: Linha) => p.videos.flatMap((v: Linha) => v.versoes.map((x: Linha) => x.id as string)))

    const porVersao: Record<string, Linha[]> = {}
    for (const bloco of emBlocos(idsVisiveis, 100)) {
      const linhas = await lerPaginado<Linha>((de, ate) => db.from('review_comments')
        .select('id, video_version_id, is_team, resolved')
        .in('video_version_id', bloco).order('id').range(de, ate))
      for (const c of linhas) (porVersao[c.video_version_id] ||= []).push(c)
    }
    const contagens: Record<string, { comment_count: number; unresolved_count: number }> = {}
    for (const id of idsVisiveis) contagens[id] = contarComentarios(porVersao[id], permissoes[id])

    return json(aplicarContagens(arvore, contagens))
  } catch (e) {
    console.error('plugin-projects: erro', (e as Error)?.message)
    return erro('erro_interno', 500)
  }
})
