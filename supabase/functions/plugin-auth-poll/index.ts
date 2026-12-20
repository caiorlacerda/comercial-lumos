// Plugin de revisão (Premiere / DaVinci): passo 4 do login. O plugin consulta com { code, secret}.
// Sem autenticação: quem prova que é o plugin é o secret (guardado só como SHA-256). O código autorizado
// é consumido UMA vez e devolve o token opaco do plugin (só o hash dele fica no banco).
// Deploy: supabase functions deploy plugin-auth-poll --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { MENSAGENS_DE_ERRO, gerarToken, normalizarCodigo, sha256Hex } from '../_shared/pluginNle.mjs'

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
    const corpo = await req.json().catch(() => null)
    const code = normalizarCodigo(corpo?.code)
    const secret = corpo?.secret
    if (typeof secret !== 'string' || !secret || secret.length > 200) return erro('pedido_invalido', 400)
    // Código em formato errado: mesma resposta de código desconhecido (não revela nada).
    if (!code) return json({ status: 'expired' })

    // O token nasce aqui e só o hash vai ao banco; se o código não estiver autorizado, o token é descartado.
    const token = gerarToken()
    const { data, error } = await db.rpc('plugin_auth_consumir', {
      p_code: code, p_secret_hash: await sha256Hex(secret), p_token_hash: await sha256Hex(token),
    })
    if (error || !data) { console.error('plugin-auth-poll: rpc', error?.code); return erro('erro_interno', 500) }

    if (data.status === 'authorized') {
      return json({ status: 'authorized', token, expires_at: data.expires_at, user: data.user })
    }
    return json({ status: data.status === 'pending' ? 'pending' : 'expired' })
  } catch (e) {
    console.error('plugin-auth-poll: erro', (e as Error)?.name)
    return erro('erro_interno', 500)
  }
})
