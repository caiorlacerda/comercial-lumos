// Limpeza automática do Cloudflare Stream (rotina diária).
//
// Por quê: o Lulu manda todo vídeo novo para o Stream (trg_enviar_pro_stream → stream-ingest, ação 'auto') sem expiração, e
// a conta cobra por minuto ARMAZENADO (1.000 min no plano). Em 100% a Cloudflare bloqueia todo upload novo. Esta rotina
// apaga só a CÓPIA de reprodução no Stream; nada do Lulu (video_versions, comentários, links, portfólio) é apagado, e o
// player da revisão volta sozinho para o Drive quando stream_status deixa de ser 'pronto'.
//
// O que ela apaga (regras em _shared/streamLimpeza.mjs, com testes em scripts/testes/streamLimpeza.test.mjs):
//   1. VERSÕES ANTIGAS de vídeo aprovado há MAIS de 7 dias (a atual do grupo APROVADA + tarefa concluída; a antiga não está
//      aprovada; data de aprovação = a mais recente entre decisão do cliente, aviso, conclusão da tarefa e updated_at);
//   2. ÓRFÃOS do Stream (nem o uid nem o meta.version_id existem em video_versions), criados há mais de 24 h.
// REGRA #0: nada ligado ao PORTFÓLIO (versão promovida ou qualquer versão do grupo dela) é apagado, conferido de novo
// imediatamente antes de cada DELETE. Se a leitura do portfólio falhar, nada é apagado na rodada.
//
// Corpo (POST, JSON):
//   { "dry_run": false }   apaga de verdade. SÓ assim: dry_run ausente (ou qualquer outro valor) = SIMULAÇÃO, que calcula tudo,
//                          devolve o relatório e não chama DELETE nem grava no banco.
//   { "limite": 150 }      máximo de exclusões na rodada (padrão 150, teto 300); o que sobrar fica para o dia seguinte.
//
// Autenticação: header x-drive-secret == DRIVE_WEBHOOK_SECRET (o cron manda, vindo do Vault), ou um admin ativo logado.
// Secrets: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_STREAM_TOKEN e DRIVE_WEBHOOK_SECRET (os mesmos da stream-ingest). Nenhum novo.
//
// Deploy: COM --no-verify-jwt (o cron não tem sessão; quem protege é o código, acima).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { ehSimulacao, limiteDaRodada } from '../_shared/streamLimpeza.mjs'
import { criarBanco, criarCloudflare, rodarLimpeza } from '../_shared/streamLimpezaIO.mjs'

const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')
const SECRET = Deno.env.get('DRIVE_WEBHOOK_SECRET') ?? ''

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-drive-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

// Mesmo critério da stream-ingest: o token é conferido AQUI, no servidor de autenticação (esta função roda sem o portão de JWT).
async function ehAdmin(req: Request): Promise<boolean> {
  try {
    const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
    if (!jwt) return false
    const { data: { user }, error } = await db.auth.getUser(jwt)
    if (error || !user) return false
    const { data } = await db.from('app_users').select('role, status').eq('auth_user_id', user.id).maybeSingle()
    return data?.status === 'ativo' && data?.role === 'admin'
  } catch (_) { return false }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'use POST' }, 405)

  const comSegredo = !!SECRET && req.headers.get('x-drive-secret') === SECRET
  if (!comSegredo && !await ehAdmin(req)) return json({ error: 'unauthorized' }, 401)

  let corpo: any = {}
  try { corpo = (await req.json()) ?? {} } catch (_) {}

  try {
    const relatorio = await rodarLimpeza({
      banco: criarBanco(db),
      cloudflare: criarCloudflare({
        accountId: Deno.env.get('CLOUDFLARE_ACCOUNT_ID') ?? '',
        token: Deno.env.get('CLOUDFLARE_STREAM_TOKEN') ?? '',
      }),
      dryRun: ehSimulacao(corpo),
      limite: limiteDaRodada(corpo.limite),
    })
    return json(relatorio)
  } catch (err: any) {
    console.error('stream-cleanup falhou:', err)
    return json({ ok: false, error: String(err?.message || err).slice(0, 300) }, 500)
  }
})
