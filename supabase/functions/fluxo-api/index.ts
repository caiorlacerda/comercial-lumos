// fluxo-api: o único caminho dos bots Vitru, Shopee, Criação, Pós-produção e Produção até os dados do app.
//
// Deploy COM verificação de JWT (o padrão): supabase functions deploy fluxo-api --project-ref byntpekyfhzwfihjhzuo
// Além disso, a função confere o login aqui: só passa usuário ativo de papel 'revisor' vinculado em bot_contas a um
// dos cinco bots. Qualquer outro login, inclusive admin e o do Revisor, recebe 403, e a service_role nunca vale como
// credencial de quem chama.
//
// Entrada: POST com JSON { "acao": "...", ... }. Ações e campos em _shared/fluxoApi.mjs e docs/fluxo-api.md.
// O log registra o bot, a ação e o resultado, nunca o JWT nem o conteúdo.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { BOTS, ErroDoBanco, executarAcao, loginDeBot, validarPedido } from '../_shared/fluxoApi.mjs'

const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', SERVICE_ROLE_KEY)

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'use POST' }, 405)

  try {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
    if (!jwt) return json({ error: 'sem_login' }, 401)
    if (jwt === SERVICE_ROLE_KEY) return json({ error: 'sem_permissao' }, 403)

    const { data: auth, error: erroLogin } = await db.auth.getUser(jwt)
    if (erroLogin || !auth?.user) return json({ error: 'sessao_invalida' }, 401)

    const { data: perfil } = await db.from('app_users')
      .select('id, status, role').eq('auth_user_id', auth.user.id).maybeSingle()
    if (!perfil) return json({ error: 'sem_permissao' }, 403)
    const { data: vinculo } = await db.from('bot_contas').select('bot').eq('app_user_id', perfil.id).maybeSingle()
    if (!loginDeBot(perfil, vinculo, Object.keys(BOTS))) return json({ error: 'sem_permissao' }, 403)
    const bot = vinculo!.bot as string

    const pedido = validarPedido(bot, await req.json().catch(() => null))
    if (!pedido.ok) return json({ error: pedido.erro, ...(pedido.campo ? { campo: pedido.campo } : {}) }, pedido.erro === 'acao_nao_permitida' ? 403 : 400)

    const { status, corpo } = await executarAcao(db, pedido, { bot, perfil })
    console.log('fluxo-api', bot, pedido.acao, status)
    return json(corpo, status)
  } catch (e) {
    if (e instanceof ErroDoBanco) console.error('fluxo-api: erro no banco', e.onde, e.codigo)
    else console.error('fluxo-api: erro', (e as Error)?.name)
    return json({ error: 'erro_interno' }, 500)
  }
})
