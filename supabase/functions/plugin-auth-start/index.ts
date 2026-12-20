// Plugin de revisão (Premiere / DaVinci): passo 1 do login por código de dispositivo.
// Sem autenticação: cria um código curto "LULU-XXXX" (vale 10 min) e um secret que só o plugin conhece.
// Deploy: supabase functions deploy plugin-auth-start --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import {
  JANELA_DO_LIMITE_MS, LIMITE_DE_CODIGOS_POR_IP, MENSAGENS_DE_ERRO, VALIDADE_DO_CODIGO_MS,
  gerarCodigo, gerarSegredo, limitarTexto, sha256Hex,
} from '../_shared/pluginNle.mjs'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Max-Age': '86400',
}
const APP_URL = 'https://app.produtoralumos.com.br'
const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const erro = (codigo: string, status: number) =>
  json({ error: codigo, message: (MENSAGENS_DE_ERRO as Record<string, string>)[codigo] ?? codigo }, status)

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: CORS })
  if (req.method !== 'POST') return erro('metodo_nao_permitido', 405)

  try {
    // Corpo vazio é válido; só device_label é lido (até 80 caracteres).
    const corpo = await req.json().catch(() => ({}))
    const deviceLabel = limitarTexto(corpo?.device_label, 80)

    // Limpeza oportunista (sem cron novo): códigos vencidos há mais de 1 dia e sessões mortas há mais de 30.
    const agora = Date.now()
    const dia = new Date(agora - 24 * 60 * 60 * 1000).toISOString()
    const trintaDias = new Date(agora - 30 * 24 * 60 * 60 * 1000).toISOString()
    await db.from('plugin_auth_codes').delete().lt('expires_at', dia)
    await db.from('plugin_sessions').delete().lt('expires_at', trintaDias)
    await db.from('plugin_sessions').delete().lt('revoked_at', trintaDias)

    // Limite de abuso: no máximo 20 códigos por IP (só o hash fica guardado) em 10 minutos.
    const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'desconhecido'
    const ipHash = await sha256Hex(`plugin-nle:${ip}`)
    const { count } = await db.from('plugin_auth_codes')
      .select('id', { count: 'exact', head: true })
      .eq('created_ip_hash', ipHash)
      .gt('created_at', new Date(agora - JANELA_DO_LIMITE_MS).toISOString())
    if ((count ?? 0) >= LIMITE_DE_CODIGOS_POR_IP) return erro('muitas_tentativas', 429)

    const secret = gerarSegredo()
    const secretHash = await sha256Hex(secret)
    const expiraEm = new Date(agora + VALIDADE_DO_CODIGO_MS).toISOString()

    // Código vivo repetido viola o índice único parcial: sorteia outro.
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      const code = gerarCodigo()
      const { error } = await db.from('plugin_auth_codes').insert({
        code, secret_hash: secretHash, expires_at: expiraEm, device_label: deviceLabel, created_ip_hash: ipHash,
      })
      if (!error) {
        return json({ code, secret, authorize_url: `${APP_URL}/plugin/conectar?code=${code}`, expires_at: expiraEm })
      }
      if (error.code !== '23505') { console.error('plugin-auth-start: insert', error.code); break }
    }
    return erro('erro_interno', 500)
  } catch (e) {
    console.error('plugin-auth-start: erro', (e as Error)?.name)
    return erro('erro_interno', 500)
  }
})
