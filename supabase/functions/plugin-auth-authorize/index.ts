// Plugin de revisão (Premiere / DaVinci): passo 3 do login. Chamada pela tela /plugin/conectar com a sessão
// do Supabase Auth de quem está logado no app (Authorization: Bearer <access_token> + apikey).
// Aceita equipe interna ativa E freela ativo (diferente de exigirEquipeInterna, que recusa freela);
// login de cliente do portal (sem linha em app_users) é recusado pela própria função SQL.
// Deploy: supabase functions deploy plugin-auth-authorize --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { MENSAGENS_DE_ERRO, STATUS_DA_AUTORIZACAO, normalizarCodigo, tokenDoCabecalho } from '../_shared/pluginNle.mjs'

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
  if (req.method !== 'POST') return erro('metodo_nao_permitido', 405)

  try {
    // O JWT é validado AQUI (o deploy é --no-verify-jwt): getUser confere assinatura, validade e usuário.
    const jwt = tokenDoCabecalho(req.headers.get('Authorization'))
    if (!jwt) return erro('nao_autenticado', 401)
    const { data: auth, error: erroLogin } = await db.auth.getUser(jwt)
    if (erroLogin || !auth?.user) return erro('nao_autenticado', 401)

    const corpo = await req.json().catch(() => null)
    const code = normalizarCodigo(corpo?.code)
    if (!code) return erro('pedido_invalido', 400)

    const { data, error } = await db.rpc('plugin_auth_autorizar', { p_code: code, p_auth_user_id: auth.user.id })
    if (error || !data) { console.error('plugin-auth-authorize: rpc', error?.code); return erro('erro_interno', 500) }

    if (data.ok) return json({ ok: true, user: data.user })
    const status = (STATUS_DA_AUTORIZACAO as Record<string, number>)[data.error] ?? 400
    return erro(data.error, status)
  } catch (e) {
    console.error('plugin-auth-authorize: erro', (e as Error)?.name)
    return erro('erro_interno', 500)
  }
})
