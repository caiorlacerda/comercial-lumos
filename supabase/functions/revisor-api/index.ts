// revisor-api: o único caminho do bot "Revisor • Qualidade" até os dados do app.
//
// Deploy COM verificação de JWT (o padrão; sem --no-verify-jwt). Além disso, a função confere o login aqui: só
// passa o usuário ativo de papel 'revisor' vinculado ao Revisor em bot_contas. Qualquer outro login, inclusive admin, recebe 403, e a chave
// service_role nunca vale como credencial de quem chama. O service_role só é usado depois dessa checagem.
//
// Entrada: POST com JSON { "acao": "...", ... }. Ações e campos em _shared/revisorApi.mjs.
// O log registra a ação e o id do vídeo, nunca o JWT.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { ErroDoBanco, executarAcao, podeUsarApi, validarPedido } from '../_shared/revisorApi.mjs'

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
    if (!podeUsarApi(perfil)) return json({ error: 'sem_permissao' }, 403)
    // Os outros bots têm o mesmo papel: só o login vinculado ao Revisor (bot_contas) usa esta API.
    const { data: vinculo } = await db.from('bot_contas').select('bot').eq('app_user_id', perfil!.id).maybeSingle()
    if (vinculo?.bot !== 'revisor') return json({ error: 'sem_permissao' }, 403)

    const pedido = validarPedido(await req.json().catch(() => null))
    if (!pedido.ok) return json({ error: pedido.erro, ...(pedido.campo ? { campo: pedido.campo } : {}) }, 400)

    const { status, corpo } = await executarAcao(db, pedido, perfil)
    console.log('revisor-api', pedido.acao, pedido.dados.videoId ?? '-', status)
    return json(corpo, status)
  } catch (e) {
    if (e instanceof ErroDoBanco) console.error('revisor-api: erro no banco', e.onde, e.codigo)
    else console.error('revisor-api: erro', (e as Error)?.name)
    return json({ error: 'erro_interno' }, 500)
  }
})
