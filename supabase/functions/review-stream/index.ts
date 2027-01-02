// Streaming do vídeo de revisão para o player público (proxy do Drive).
// Valida o token do link → resolve o drive_file_id → transmite os bytes do
// Drive com Range (seek), sem expor o Drive nem exigir login.
// O portal do freela não tem token: pede um endereço assinado por POST, com o
// próprio login ({ action: 'freela_assinar' }), e o banco decide se pode.
// Deploy: --no-verify-jwt (é público; cada caminho confere o próprio acesso).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { limitarTrecho } from '../_shared/trechoDoVideo.mjs'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'range', 'Access-Control-Expose-Headers': 'content-range, accept-ranges, content-length' }

// --- Google auth (Service Account) ---------------------------------------
let cachedToken: { token: string; exp: number } | null = null
function b64url(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  let bin = ''; bytes.forEach(b => { bin += String.fromCharCode(b) })
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
async function googleToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  if (cachedToken && cachedToken.exp > now + 60) return cachedToken.token
  const sa = JSON.parse(Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON') ?? '{}')
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/drive.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))
  const pem = (sa.private_key as string).replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')
  const raw = Uint8Array.from(atob(pem), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', raw.buffer, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`)))
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${header}.${claims}.${b64url(sig)}` })
  const data = await res.json()
  cachedToken = { token: data.access_token, exp: now + 3500 }
  return data.access_token
}

// --- Cache da resolução token → arquivo ----------------------------------
// Tocar um vídeo dispara DEZENAS de requisições de trecho, e cada uma refazia
// as MESMAS três consultas ao banco antes de pedir o primeiro byte ao Drive.
// Era o grosso dos ~2s de espera que a equipe sentia como "buffer ruim".
// Guardamos o resultado por pouco tempo: 15s é curto o bastante para uma versão
// nova aparecer quase na hora e longo o bastante para sumir com o custo durante
// a reprodução.
const ETAPAS_SEM_DOWNLOAD = ['EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS', 'EM_REVISAO_CLIENTE', 'ALTERACOES_CLIENTE']
type Resolvido = { fileId: string; origId: string; mime: string; fileName: string; allowDownload: boolean; useProxy: boolean }
const TTL_MS = 15_000
const cacheLink = new Map<string, { valor: Resolvido | null; exp: number }>()

async function resolverToken(token: string, wantsDownload: boolean, versaoPedida?: string | null): Promise<Resolvido | null> {
  const chave = `${token}|${wantsDownload ? 'dl' : 'st'}|${versaoPedida ?? 'atual'}`
  const hit = cacheLink.get(chave)
  if (hit && hit.exp > Date.now()) return hit.valor

  const guardar = (valor: Resolvido | null) => {
    cacheLink.set(chave, { valor, exp: Date.now() + TTL_MS })
    if (cacheLink.size > 500) for (const [k, v] of cacheLink) { if (v.exp < Date.now()) cacheLink.delete(k) }
    return valor
  }

  const { data: link } = await db.from('review_links').select('video_version_id, group_id, allow_download').eq('token', token).eq('active', true).maybeSingle()
  if (!link) return guardar(null)
  // Download do arquivo original só se o link permitir. Antes só o cabeçalho
  // Content-Disposition dependia da flag: com ?download=1 o original saía igual.
  if (wantsDownload && !link.allow_download) return guardar(null)

  // Comparar versões: o player pode pedir uma versão ESPECÍFICA do mesmo grupo.
  // Sem isso, o token resolveria sempre a mais nova e o seletor de versões
  // mostraria o vídeo errado — pior que não ter o seletor.
  let version: any = null
  if (versaoPedida) {
    const { data } = await db.from('video_versions')
      .select('drive_file_id, mime_type, file_name, proxy_file_id, transcode_status, group_id, status, client_decision')
      .eq('id', versaoPedida).maybeSingle()
    // Só serve se for do MESMO grupo que o token autoriza.
    const grupoDoLink = link.group_id
      ?? (await db.from('video_versions').select('group_id').eq('id', link.video_version_id).maybeSingle()).data?.group_id
    if (data && data.group_id && data.group_id === grupoDoLink) version = data
  }
  // O link segue o GRUPO: resolve sempre a versão mais recente (maior versão).
  // Uma consulta só resolve os dois casos — antes eram duas.
  if (!version && link.group_id) {
    const { data } = await db.from('video_versions')
      .select('drive_file_id, mime_type, file_name, proxy_file_id, transcode_status, status, client_decision')
      .eq('group_id', link.group_id).order('versao', { ascending: false }).limit(1).maybeSingle()
    version = data
  }
  if (!version) {
    const { data } = await db.from('video_versions')
      .select('drive_file_id, mime_type, file_name, proxy_file_id, transcode_status, status, client_decision')
      .eq('id', link.video_version_id).maybeSingle()
    version = data
  }
  if (!version?.drive_file_id) return guardar(null)
  // O DOWNLOAD do original só existe depois da aprovação desta versão: pelo cliente, no link (client_decision =
  // 'aprovado'), ou marcada na mão pela equipe (status = 'APROVADO'). Antes disso o cliente só assiste. Ao aprovar,
  // o download abre sozinho (o cache daqui dura 15s). Reabrir a etapa limpa client_decision e muda o status, e o
  // download fecha de novo; as etapas de revisão e ajustes fecham mesmo com decisão antiga gravada, porque o gatilho
  // que move o vídeo junto com a tarefa não a limpa. Mesma regra de src/lib/downloadDoVideo.ts.
  // A equipe baixa pelo Drive/painel, não por este link.
  const aprovado = !ETAPAS_SEM_DOWNLOAD.includes(version.status)
    && (version.client_decision === 'aprovado' || version.status === 'APROVADO')
  if (wantsDownload && !aprovado) return guardar(null)

  // Se há um proxy MP4 pronto (transcode do ProRes/.mov), reproduz ele. O
  // download continua entregando o arquivo original.
  const useProxy = !!version.proxy_file_id && version.transcode_status === 'ready' && !wantsDownload
  return guardar({
    fileId: useProxy ? version.proxy_file_id : version.drive_file_id,
    origId: version.drive_file_id,
    mime: version.mime_type || '',
    fileName: version.file_name || '',
    allowDownload: !!link.allow_download,
    useProxy,
  })
}

// --- Busca assinada (para o Cloudflare Stream puxar o arquivo) -------------
// O Stream precisa de uma URL pública para copiar o vídeo, e nem toda versão
// tem link de revisão criado. Em vez de abrir a função, assinamos um endereço
// curto: vale para UMA versão e por pouco tempo. A chave é a mesma do webhook
// do Drive, que já mora só no servidor.
const PULL_SECRET = Deno.env.get('DRIVE_WEBHOOK_SECRET') ?? ''

async function assinatura(versionId: string, exp: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(PULL_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${versionId}.${exp}`))
  return [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('')
}

// --- Freela: endereço assinado para tocar ou baixar ------------------------
// Quem decide é o banco: a RPC freela_get_review, chamada COM O LOGIN DA PESSOA,
// só responde para um freela ativo com acesso válido a este vídeo. A assinatura
// de download é outra (termina em ".dl"): a de tocar não baixa, e vice-versa.
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const VALE_TOCAR_MS = 6 * 60 * 60_000
const VALE_BAIXAR_MS = 10 * 60_000
const CORS_FREELA = {
  ...CORS,
  'Access-Control-Allow-Headers': 'range, authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
}

async function assinarParaFreela(req: Request): Promise<Response> {
  const responder = (corpo: unknown, status = 200) =>
    new Response(JSON.stringify(corpo), { status, headers: { ...CORS_FREELA, 'Content-Type': 'application/json' } })

  const authorization = req.headers.get('authorization') ?? ''
  if (!authorization) return responder({ error: 'nao_autenticado' }, 401)

  let corpo: any = {}
  try { corpo = (await req.json()) ?? {} } catch (_) { /* corpo inválido */ }
  if (corpo.action !== 'freela_assinar' || typeof corpo.version_id !== 'string') return responder({ error: 'pedido inválido' }, 400)
  if (!PULL_SECRET) return responder({ error: 'assinatura desabilitada' }, 503)

  const comoUsuario = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authorization } } })
  const { data, error } = await comoUsuario.rpc('freela_get_review', { p_version_id: corpo.version_id })
  if (error || !data?.video?.id) return responder({ error: 'sem_acesso' }, 403)
  const baixar = corpo.download === true
  if (baixar && data.pode_baixar !== true) return responder({ error: 'sem_permissao' }, 403)

  const id = data.video.id as string
  const exp = String(Date.now() + (baixar ? VALE_BAIXAR_MS : VALE_TOCAR_MS))
  const sig = await assinatura(id, baixar ? `${exp}.dl` : exp)
  return responder({ url: `${SUPABASE_URL}/functions/v1/review-stream?v=${id}&exp=${exp}&sig=${sig}${baixar ? '&dl=1' : ''}` })
}

// Entrega o arquivo ORIGINAL como anexo, para quem recebeu a assinatura de download.
async function baixarAssinado(req: Request, vId: string, exp: string, sig: string): Promise<Response> {
  if (!PULL_SECRET) return new Response('pull desabilitado', { status: 503, headers: CORS })
  if (Number(exp) < Date.now()) return new Response('link expirado', { status: 403, headers: CORS })
  if (sig !== await assinatura(vId, `${exp}.dl`)) return new Response('assinatura inválida', { status: 403, headers: CORS })

  const { data: v } = await db.from('video_versions')
    .select('drive_file_id, mime_type, file_name').eq('id', vId).maybeSingle()
  if (!v?.drive_file_id) return new Response('not found', { status: 404, headers: CORS })
  const gt = await googleToken()
  const range = req.headers.get('range')
  const r = await fetch(
    `https://www.googleapis.com/drive/v3/files/${v.drive_file_id}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${gt}`, ...(range ? { Range: range } : {}) } },
  )
  const h = new Headers(CORS)
  h.set('Content-Type', v.mime_type || r.headers.get('content-type') || 'video/mp4')
  h.set('Accept-Ranges', 'bytes')
  const cr = r.headers.get('content-range'); if (cr) h.set('Content-Range', cr)
  const cl = r.headers.get('content-length'); if (cl) h.set('Content-Length', cl)
  // Mesmo cuidado do download por link: nome de fallback em ASCII e o real em filename*.
  const nome = (v.file_name || 'video').replace(/[\r\n]/g, '_')
  const ascii = nome.replace(/["\\]/g, '_').replace(/[^\x20-\x7E]/g, '_')
  h.set('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nome)}`)
  return new Response(r.body, { status: r.status, headers: h })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_FREELA })
  if (req.method === 'POST') return await assinarParaFreela(req)

  const url = new URL(req.url)

  // Caminho da cópia: ?v=<versao>&exp=<timestamp>&sig=<hmac>
  const vId = url.searchParams.get('v')
  const exp = url.searchParams.get('exp')
  const sig = url.searchParams.get('sig')
  // exp é sempre um número. Sem isso, a assinatura de download (v.exp.dl) passaria
  // no caminho de tocar com exp="<numero>.dl", e nunca expiraria.
  if (vId && exp && sig && !/^\d+$/.test(exp)) return new Response('assinatura inválida', { status: 403, headers: CORS })
  if (vId && exp && sig && url.searchParams.get('dl') === '1') return await baixarAssinado(req, vId, exp, sig)
  if (vId && exp && sig) {
    if (!PULL_SECRET) return new Response('pull desabilitado', { status: 503, headers: CORS })
    if (Number(exp) < Date.now()) return new Response('link expirado', { status: 403, headers: CORS })
    if (sig !== await assinatura(vId, exp)) return new Response('assinatura inválida', { status: 403, headers: CORS })

    const { data: v } = await db.from('video_versions')
      .select('drive_file_id, mime_type, file_name, proxy_file_id, transcode_status, client_decision').eq('id', vId).maybeSingle()
    if (!v?.drive_file_id) return new Response('not found', { status: 404, headers: CORS })
    const usaProxy = !!v.proxy_file_id && v.transcode_status === 'ready'
    const gt = await googleToken()
    const r = await fetch(
      `https://www.googleapis.com/drive/v3/files/${usaProxy ? v.proxy_file_id : v.drive_file_id}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${gt}`, ...(req.headers.get('range') ? { Range: req.headers.get('range')! } : {}) } },
    )
    const h = new Headers(CORS)
    h.set('Content-Type', 'video/mp4')
    h.set('Accept-Ranges', 'bytes')
    const cr2 = r.headers.get('content-range'); if (cr2) h.set('Content-Range', cr2)
    const cl2 = r.headers.get('content-length'); if (cl2) h.set('Content-Length', cl2)
    return new Response(r.body, { status: r.status, headers: h })
  }

  const token = url.searchParams.get('token') ?? ''
  if (!token) return new Response('missing token', { status: 400, headers: CORS })

  const wantsDownload = url.searchParams.get('download') === '1'

  const t0 = Date.now()
  const alvo = await resolverToken(token, wantsDownload, url.searchParams.get('versao'))
  const msResolver = Date.now() - t0
  if (!alvo) return new Response('invalid token', { status: 403, headers: CORS })

  const version = { mime_type: alvo.mime, file_name: alvo.fileName }
  const link = { allow_download: alvo.allowDownload }
  const useProxy = alvo.useProxy
  const fileId = alvo.fileId

  const t1 = Date.now()
  const gToken = await googleToken()
  const msToken = Date.now() - t1
  const t2 = Date.now()
  // Tocar: um trecho por pedido (ver trechoDoVideo.mjs). Baixar: o arquivo inteiro.
  const pedido = req.headers.get('range')
  const range = wantsDownload ? pedido : limitarTrecho(pedido)
  const driveRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${gToken}`, ...(range ? { Range: range } : {}) } }
  )

  const headers = new Headers(CORS)
  const rawType = version.mime_type || driveRes.headers.get('content-type') || 'video/mp4'
  // Proxy já é MP4. Para o original .mov/quicktime, servir como video/mp4 ajuda
  // o Chrome a tocar os que são H.264 (container compatível). No download,
  // mantém o tipo real.
  const isMov = /quicktime/i.test(rawType) || /\.mov$/i.test(version.file_name || '')
  headers.set('Content-Type', useProxy ? 'video/mp4' : ((isMov && !wantsDownload) ? 'video/mp4' : rawType))
  headers.set('Accept-Ranges', 'bytes')
  const cr = driveRes.headers.get('content-range'); if (cr) headers.set('Content-Range', cr)
  const cl = driveRes.headers.get('content-length'); if (cl) headers.set('Content-Length', cl)
  headers.set('Cache-Control', 'private, max-age=3600')
  // Deixa o custo de cada etapa visível no DevTools (aba Network → Timing) e
  // medível de fora, pra ninguém precisar adivinhar de novo onde o tempo foi.
  headers.set('Server-Timing', `resolver;dur=${msResolver}, gtoken;dur=${msToken}, drive;dur=${Date.now() - t2}`)
  headers.set('Access-Control-Expose-Headers', 'content-range, accept-ranges, content-length, server-timing')

  // Download direto (só se o link permitir): força "salvar como" com o nome real.
  // Content-Disposition só aceita ISO-8859-1 puro no valor "simples" — travessão
  // (–), aspas curvas ou emoji no nome do arquivo (comum em nome de projeto) faz
  // o Headers.set do runtime estourar uma exceção não tratada, e a função
  // inteira vira "Internal Server Error" pro usuário. RFC 6266: manda um nome
  // de fallback só em ASCII e o nome de verdade em filename* (percent-encoded,
  // sempre ASCII, então nunca quebra o Headers.set).
  if (wantsDownload && link.allow_download) {
    const nomeOriginal = (version.file_name || 'video').replace(/[\r\n]/g, '_')
    const asciiSeguro = nomeOriginal.replace(/["\\]/g, '_').replace(/[^\x20-\x7E]/g, '_')
    const utf8Percent = encodeURIComponent(nomeOriginal)
    headers.set('Content-Disposition', `attachment; filename="${asciiSeguro}"; filename*=UTF-8''${utf8Percent}`)
  }

  return new Response(driveRes.body, { status: driveRes.status, headers })
})
