// Revisão de vídeo — Fase 2: monitor do dropzone + ação de finalizar.
//
// Chamada 1 (pg_cron, body {}): varre a pasta de revisão de cada projeto ativo
//   (v2: drive_pastas.revisao = 03_Export/01_Revisao, pelo ID; v1: 06_ENTREGA/01_REVISAO,
//   pelo nome), acha vídeos [NNN]_[PROJETO]_vNN.(mp4|mov) e registra os novos como
//   EM_REVISAO_INTERNA em video_versions (idempotente por drive_file_id).
// Chamada 2 (body {"action":"finalize","version_id":"..."}): copia o arquivo
//   da versão para a pasta de aprovados (v2: 03_Export/02_Final, pelo ID; v1: 06_ENTREGA/02_APROVADO)
//   como vFINAL e marca APROVADO.
//
// Auth: header x-drive-secret == DRIVE_WEBHOOK_SECRET. Deploy --no-verify-jwt.
// Reusa os secrets/Service Account de drive-provision.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { ERRO_PASTA_INDETERMINADA, ERRO_PASTA_LIXEIRA, classificarPasta, classificarStatus, motivoDoErro, resolverPastaRevisao } from './pasta.mjs'
import { ACAO_PASTA_INDETERMINADA, ACAO_PASTA_LIXEIRA, detalheDaPastaIndeterminada, detalheDaPastaNaLixeira, logarUmaVezPorDia } from './avisos.mjs'
import { emConcorrencia } from './concorrencia.mjs'
import { escolherDestinatarios, filtroDeTarefaAindaAberta, idDoUploader, montarAvisoDoVideoDoFreela } from '../_shared/envioFreela.mjs'
import { apagarCopiasDoStreamAposExclusao, capturarAntesDeExcluir, criarBanco, criarCloudflare } from '../_shared/streamLimpezaIO.mjs'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const DRIVE_ID = Deno.env.get('DRIVE_SHARED_DRIVE_ID') ?? ''
const WEBHOOK_SECRET = Deno.env.get('DRIVE_WEBHOOK_SECRET') ?? ''

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)

const FOLDER_MIME = 'application/vnd.google-apps.folder'
const SYSTEM_FILES = new Set(['.DS_Store', 'desktop.ini', 'Thumbs.db'])

// Qualquer vídeo serve — sem trava de nome. Detecta por mimeType de vídeo ou
// pela extensão (o Drive nem sempre preenche o mimeType de imediato no upload).
const VIDEO_EXT = /\.(mp4|mov|m4v|webm|avi|mkv|mpg|mpeg|wmv|mts|m2ts)$/i
function isVideoFile(file: any): boolean {
  return (typeof file.mimeType === 'string' && file.mimeType.startsWith('video/')) || VIDEO_EXT.test(file.name || '')
}

// --- Google auth (Service Account, JWT RS256) -----------------------------
let cachedToken: { token: string; exp: number } | null = null
function b64url(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  let bin = ''; bytes.forEach(b => { bin += String.fromCharCode(b) })
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
async function googleAccessToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  if (cachedToken && cachedToken.exp > now + 60) return cachedToken.token
  const sa = JSON.parse(Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON') ?? '{}')
  if (!sa.client_email || !sa.private_key) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON ausente')
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/drive',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }))
  const pem = (sa.private_key as string).replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')
  const raw = Uint8Array.from(atob(pem), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', raw.buffer, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`)))
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${header}.${claims}.${b64url(sig)}`,
  })
  const data = await res.json()
  if (!data.access_token) throw new Error(`Token Google falhou: ${JSON.stringify(data).slice(0, 150)}`)
  cachedToken = { token: data.access_token, exp: now + 3500 }
  return data.access_token
}

// Medição da rodada (vai na resposta como `tempos_ms`): quantas chamadas ao Drive e quanto tempo elas somam. Com chamadas
// em paralelo a soma passa do tempo real da rodada; a comparação serve para ver ONDE o tempo vai.
const medida = { chamadas: 0, ms: 0 }

async function driveFetch(path: string, init: RequestInit = {}, attempt = 1): Promise<any> {
  const t0 = Date.now()
  try { return await driveFetchSemMedir(path, init, attempt) } finally { medida.chamadas++; medida.ms += Date.now() - t0 }
}

async function driveFetchSemMedir(path: string, init: RequestInit = {}, attempt = 1): Promise<any> {
  const token = await googleAccessToken()
  const sep = path.includes('?') ? '&' : '?'
  const res = await fetch(`https://www.googleapis.com/drive/v3/${path}${sep}supportsAllDrives=true`, {
    ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  })
  if ((res.status === 429 || res.status >= 500) && attempt <= 3) {
    await new Promise(r => setTimeout(r, attempt * 1000)); return driveFetchSemMedir(path, init, attempt + 1)
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(`Drive ${res.status}: ${JSON.stringify(body.error?.message || body).slice(0, 200)}`), { status: res.status })
  return body
}

async function listChildren(parentId: string): Promise<any[]> {
  const items: any[] = []; let pageToken = ''
  do {
    const q = encodeURIComponent(`'${parentId}' in parents and trashed=false`)
    const page = await driveFetch(`files?q=${q}&fields=files(id,name,mimeType,webViewLink,size,videoMediaMetadata,createdTime,owners(displayName),lastModifyingUser(displayName),properties),nextPageToken&pageSize=200&includeItemsFromAllDrives=true&corpora=drive&driveId=${DRIVE_ID}${pageToken ? `&pageToken=${pageToken}` : ''}`)
    items.push(...(page.files || [])); pageToken = page.nextPageToken || ''
  } while (pageToken)
  return items
}
async function findChildFolder(parentId: string, name: string): Promise<string | null> {
  return (await listChildren(parentId)).find(c => c.mimeType === FOLDER_MIME && c.name === name)?.id ?? null
}
async function ensureFolder(parentId: string, name: string): Promise<string> {
  const found = await findChildFolder(parentId, name)
  if (found) return found
  const body = await driveFetch('files?fields=id', { method: 'POST', body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }) })
  return body.id
}

async function log(entity_id: string | null, action: string, detail: string, status: 'ok' | 'error' = 'ok') {
  try { await db.from('drive_sync_log').insert([{ entity_type: 'video', entity_id, action, detail: detail.slice(0, 900), status }]) } catch (_) {}
}

// --- Cópia no Cloudflare Stream ---------------------------------------------
// Excluir/unificar uma versão no Lulu também apaga a cópia dela no Stream (a conta cobra por minuto armazenado). Regras
// em _shared/streamLimpeza.mjs, com testes. Três garantias:
//  · o PORTFÓLIO é lido ANTES de apagar a linha (portfolio_videos tem ON DELETE CASCADE) e nada dele, nem do grupo dele,
//    sai do Stream;
//  · só apaga se nenhuma outra video_versions ainda usa o mesmo stream_uid;
//  · falha do Stream (rede, 429, 5xx, sem credencial) NUNCA quebra a exclusão no Lulu: vira registro em drive_sync_log e o que
//    sobrar é pego pela varredura diária de órfãos (stream-cleanup) depois de 24 h.
const bancoDoStream = criarBanco(db)
const cloudflare = criarCloudflare({
  accountId: Deno.env.get('CLOUDFLARE_ACCOUNT_ID') ?? '',
  token: Deno.env.get('CLOUDFLARE_STREAM_TOKEN') ?? '',
})

// --- FPS: lê o cabeçalho (moov) do arquivo no Drive e calcula o frame rate ---
// O Drive não expõe FPS; parseamos as boxes MP4/MOV via Range (sem baixar tudo).
function snapFps(x: number): number {
  const common = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120]
  let best = x, bd = Infinity
  for (const c of common) { const d = Math.abs(c - x); if (d < bd) { bd = d; best = c } }
  return bd < 0.6 ? best : Math.round(x * 100) / 100
}
// Lista as boxes (atoms) filhas dentro de [start,end) de um buffer.
function mp4Boxes(buf: Uint8Array, start: number, end: number): { type: string; ds: number; de: number }[] {
  const out: { type: string; ds: number; de: number }[] = []
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let o = start
  while (o + 8 <= end) {
    let size = dv.getUint32(o)
    const type = String.fromCharCode(buf[o + 4], buf[o + 5], buf[o + 6], buf[o + 7])
    let hdr = 8
    if (size === 1) { const hi = dv.getUint32(o + 8), lo = dv.getUint32(o + 12); size = hi * 4294967296 + lo; hdr = 16 }
    else if (size === 0) size = end - o
    if (size < hdr || o + size > end) break
    out.push({ type, ds: o + hdr, de: o + size })
    o += size
  }
  return out
}
interface VideoMeta { fps: number | null; width: number | null; height: number | null; durationMs: number | null }
function metaFromMoov(buf: Uint8Array, start: number, end: number): VideoMeta {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const top = mp4Boxes(buf, start, end)
  let durationMs: number | null = null
  const mvhd = top.find(b => b.type === 'mvhd')
  if (mvhd) {
    if (buf[mvhd.ds] === 1) { const ts = dv.getUint32(mvhd.ds + 20); const dur = dv.getUint32(mvhd.ds + 24) * 4294967296 + dv.getUint32(mvhd.ds + 28); if (ts) durationMs = Math.round(dur / ts * 1000) }
    else { const ts = dv.getUint32(mvhd.ds + 12); const dur = dv.getUint32(mvhd.ds + 16); if (ts) durationMs = Math.round(dur / ts * 1000) }
  }
  let fps: number | null = null, width: number | null = null, height: number | null = null
  for (const trak of top.filter(b => b.type === 'trak')) {
    const kids = mp4Boxes(buf, trak.ds, trak.de)
    const mdia = kids.find(b => b.type === 'mdia'), tkhd = kids.find(b => b.type === 'tkhd')
    if (!mdia) continue
    const mk = mp4Boxes(buf, mdia.ds, mdia.de)
    const hdlr = mk.find(b => b.type === 'hdlr'), mdhd = mk.find(b => b.type === 'mdhd'), minf = mk.find(b => b.type === 'minf')
    if (!hdlr || !mdhd || !minf) continue
    if (String.fromCharCode(buf[hdlr.ds + 8], buf[hdlr.ds + 9], buf[hdlr.ds + 10], buf[hdlr.ds + 11]) !== 'vide') continue
    const timescale = buf[mdhd.ds] === 1 ? dv.getUint32(mdhd.ds + 20) : dv.getUint32(mdhd.ds + 12)
    const stbl = mp4Boxes(buf, minf.ds, minf.de).find(b => b.type === 'stbl')
    const stts = stbl && mp4Boxes(buf, stbl.ds, stbl.de).find(b => b.type === 'stts')
    if (stts && dv.getUint32(stts.ds + 4) >= 1) {
      const sampleDelta = dv.getUint32(stts.ds + 12)
      if (timescale && sampleDelta) fps = snapFps(timescale / sampleDelta)
    }
    if (tkhd) {
      const wOff = buf[tkhd.ds] === 1 ? tkhd.ds + 88 : tkhd.ds + 76
      const w = dv.getUint32(wOff) / 65536, h = dv.getUint32(wOff + 4) / 65536
      if (w > 0 && h > 0) { width = Math.round(w); height = Math.round(h) }
    }
    break
  }
  return { fps, width, height, durationMs }
}
async function probeVideoMeta(driveFileId: string): Promise<VideoMeta | null> {
  const token = await googleAccessToken()
  const url = `https://www.googleapis.com/drive/v3/files/${driveFileId}?alt=media&supportsAllDrives=true`
  const read = async (a: number, b: number): Promise<Uint8Array> => {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Range: `bytes=${a}-${b}` } })
    return new Uint8Array(await res.arrayBuffer())
  }
  let offset = 0
  for (let i = 0; i < 96; i++) {
    const head = await read(offset, offset + 15)
    if (head.length < 8) break
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength)
    let size = dv.getUint32(0); let hdr = 8
    const type = String.fromCharCode(head[4], head[5], head[6], head[7])
    if (size === 1) { const hi = dv.getUint32(8), lo = dv.getUint32(12); size = hi * 4294967296 + lo; hdr = 16 }
    if (type === 'moov') {
      if (size > 12_000_000) return null // moov gigante: aborta p/ não baixar demais
      const moov = await read(offset, offset + size - 1)
      return metaFromMoov(moov, hdr, moov.length)
    }
    if (size <= 0) break
    offset += size
  }
  return null
}

// --- Aviso de vídeo enviado por freela --------------------------------------
// Tarefa de freela não tem responsável interno, então o aviso padrão de vídeo novo (trg_notify_video_novo)
// quase não chega a ninguém. Aqui avisamos admin, produção e os membros do projeto, sem repetir quem já
// recebeu o aviso padrão deste vídeo. Roda com service role (a RLS de notifications não deixa o freela inserir).
// Qualquer falha é só registrada: nunca derruba o registro do vídeo.
async function avisarVideoDoFreela(a: { versionId: string; projectId: string; taskId: string | null; arquivo: string; uploader: string | null }) {
  try {
    const [{ data: proj }, tarefa, { data: usuarios }, { data: membros }, { data: avisados }] = await Promise.all([
      db.from('projects').select('name').eq('id', a.projectId).maybeSingle(),
      a.taskId ? db.from('project_tasks').select('titulo').eq('id', a.taskId).maybeSingle() : Promise.resolve({ data: null }),
      db.from('app_users').select('id, role, status').eq('status', 'ativo').neq('role', 'freela'),
      db.from('project_members').select('user_id').eq('project_id', a.projectId),
      db.from('notifications').select('user_id').eq('event_type', 'video_novo').eq('data->>video_version_id', a.versionId),
    ])
    const ids = escolherDestinatarios({
      usuarios: usuarios ?? [],
      membrosIds: (membros ?? []).map((m: any) => m.user_id),
      jaAvisados: (avisados ?? []).map((n: any) => n.user_id),
    })
    if (!ids.length) return
    const aviso = montarAvisoDoVideoDoFreela({
      arquivo: a.arquivo, uploader: a.uploader, projeto: proj?.name ?? null, tarefa: (tarefa as any)?.data?.titulo ?? null,
      versionId: a.versionId, projectId: a.projectId, taskId: a.taskId,
    })
    const { error } = await db.from('notifications').insert(ids.map((user_id: string) => ({ user_id, ...aviso })))
    if (error) await log(a.projectId, 'error', `Aviso de vídeo do freela não saiu: ${error.message}`, 'error')
  } catch (err: any) {
    await log(a.projectId, 'error', `Aviso de vídeo do freela falhou: ${String(err?.message || err).slice(0, 200)}`, 'error')
  }
}

// Quem subiu, pelo id gravado no arquivo. Propriedade ausente, mal formada, de um cadastro que não existe ou
// erro na consulta = null: o registro do vídeo nunca depende disso.
async function uploaderDoArquivo(properties: unknown): Promise<string | null> {
  const id = idDoUploader(properties)
  if (!id) return null
  try {
    const { data } = await db.from('app_users').select('id').eq('id', id).maybeSingle()
    return data?.id ?? null
  } catch (_) { return null }
}

// --- Monitor do dropzone --------------------------------------------------
// Estado da pasta: 'viva' (existe, é pasta, fora da lixeira; trashed também vale para pasta cujo pai está na lixeira),
// 'morta' (404, trashed:true ou não é pasta) ou 'indeterminada' (403, 429, 5xx, rede: não dá para saber). Só 'morta'
// deixa procurar substituta e trocar a pasta; erro passageiro do Google não pode virar "pasta na lixeira".
// Quando é 'indeterminada', o motivo (ex.: "HTTP 403") fica guardado por ID de pasta para ir no aviso do log.
const motivoPorPasta = new Map<string, string>()
async function pastaViva(id: string): Promise<string> {
  try {
    const estado = classificarPasta(await driveFetch(`files/${encodeURIComponent(id)}?fields=id,mimeType,trashed`))
    if (estado === 'indeterminada') motivoPorPasta.set(id, 'resposta inesperada do Drive')
    return estado
  } catch (e: any) {
    const estado = classificarStatus(e?.status)
    if (estado === 'indeterminada') motivoPorPasta.set(id, motivoDoErro(e))
    return estado
  }
}

// Quantos projetos o scan confere ao mesmo tempo (cada um faz 1 a 2 chamadas ao Drive; antes era um de cada vez).
const CONCORRENCIA_DO_SCAN = 4

async function scanDropzones(onlyProjectId?: string): Promise<{ found: number; problemas: { project_id: string; codigo: string; mensagem: string }[]; pulados: string[] }> {
  // Banco sem as colunas v2 (migration pendente): cai no select antigo.
  const montar = (cols: string) => {
    let q = db.from('projects').select(cols).eq('status', 'ativo').not('drive_folder_id', 'is', null)
    if (onlyProjectId) q = q.eq('id', onlyProjectId)
    return q
  }
  let { data: projects, error: erroProjetos } = await montar('id, drive_folder_id, drive_upload_folder_id, drive_layout, drive_pastas')
  if (erroProjetos) ({ data: projects } = await montar('id, drive_folder_id, drive_upload_folder_id'))
  const { data: known } = await db.from('video_versions').select('drive_file_id')
  const knownIds = new Set((known || []).map((k: any) => k.drive_file_id))

  let found = 0
  const problemas: { project_id: string; codigo: string; mensagem: string }[] = []
  const pulados: string[] = []
  await emConcorrencia(projects || [], CONCORRENCIA_DO_SCAN, async (proj: any) => {
    try {
      // Pasta de revisão VIVA: nunca registra (nem segue) pasta na lixeira. Se a salva morreu, procura a viva no layout
      // do projeto e atualiza o banco; sem substituta, registra o problema (antes era um `continue` silencioso).
      const pasta = await resolverPastaRevisao({
        proj,
        drive: { estaViva: pastaViva, achar: findChildFolder },
      })
      if (!pasta.ok) {
        if (pasta.codigo === ERRO_PASTA_LIXEIRA) {
          // O problema continua na resposta a cada rodada, mas o registro no log é no máximo um por projeto por dia.
          problemas.push({ project_id: proj.id, codigo: pasta.codigo, mensagem: pasta.mensagem })
          await logarUmaVezPorDia(db, { entityId: proj.id, action: ACAO_PASTA_LIXEIRA, detail: detalheDaPastaNaLixeira(pasta.salvo) })
        } else if (pasta.codigo === ERRO_PASTA_INDETERMINADA) {
          // Erro passageiro do Drive: pula o projeto nesta rodada (sem concluir "lixeira" e sem trocar pasta). Registra
          // um aviso com o motivo, no máximo 1 por projeto a cada 24 h (qualquer motivo conta como o mesmo aviso).
          pulados.push(proj.id)
          const motivo = pasta.motivo ?? motivoPorPasta.get(pasta.salvo) ?? 'motivo desconhecido'
          await logarUmaVezPorDia(db, { entityId: proj.id, action: ACAO_PASTA_INDETERMINADA, chave: 'acao', detail: detalheDaPastaIndeterminada(pasta.salvo, motivo) })
          // Pedido manual (botão "Verificar agora"): avisa a pessoa em vez de dizer "tudo em dia".
          if (onlyProjectId) problemas.push({ project_id: proj.id, codigo: pasta.codigo, mensagem: pasta.mensagem })
          console.warn(`drive-watch: não consegui confirmar a pasta de revisão do projeto ${proj.id}; fica para a próxima rodada`)
        }
        return
      }
      if (pasta.mudou && pasta.gravar) {
        const { error: eGrava } = await db.from('projects').update(pasta.gravar).eq('id', proj.id)
        if (eGrava) await db.from('projects').update({ drive_upload_folder_id: pasta.folderId }).eq('id', proj.id)
        await log(proj.id, 'pasta_revisao_trocada', `Pasta de revisão trocada de ${pasta.trocouDe ?? '(nenhuma)'} para ${pasta.folderId} (a antiga não estava viva)`)
      }
      const revisaoId = pasta.folderId as string

      // Vídeos novos (qualquer nome). Cada upload nasce como um VÍDEO separado
      // (grupo próprio, versão 1) — a equipe empilha versões manualmente no app.
      const novos = (await listChildren(revisaoId))
        // Ignora os proxies gerados pelo transcode (__proxy.mp4): eles ficam
        // "colados" na versão original (proxy_file_id), não são vídeos próprios.
        .filter((f: any) => f.mimeType !== FOLDER_MIME && !SYSTEM_FILES.has(f.name) && !knownIds.has(f.id) && !String(f.name || '').includes('__proxy') && isVideoFile(f))
        .sort((a: any, b: any) => String(a.createdTime || '').localeCompare(String(b.createdTime || '')))
      if (!novos.length) return

      for (const file of novos) {
        const vmm = file.videoMediaMetadata || {}
        // Drive só calcula width/height/duração um tempo DEPOIS do upload; então
        // lemos direto do cabeçalho (moov) como fonte imediata. FPS o Drive nunca dá.
        const pm = await probeVideoMeta(file.id).catch(() => null)
        const linha = {
          project_id: proj.id,
          versao: 1, // grupo próprio → sempre começa em v01 (group_id = DEFAULT)
          file_name: file.name,
          drive_file_id: file.id,
          drive_web_link: file.webViewLink ?? null,
          status: 'EM_REVISAO_INTERNA',
          width: vmm.width ?? pm?.width ?? null,
          height: vmm.height ?? pm?.height ?? null,
          duration_ms: vmm.durationMillis ? Number(vmm.durationMillis) : (pm?.durationMs ?? null),
          size_bytes: file.size ? Number(file.size) : null,
          mime_type: file.mimeType ?? null,
          // uploads pela plataforma gravam o nome do usuário do app numa propriedade;
          // uploads direto no Drive usam o Google de quem subiu.
          uploaded_by: file.properties?.app_uploader ?? file.lastModifyingUser?.displayName ?? file.owners?.[0]?.displayName ?? null,
          // Subiu de dentro de uma tarefa: já nasce vinculado, sem ninguém ter
          // que lembrar de escolher no seletor depois.
          task_id: file.properties?.app_task_id || null,
          uploaded_at: file.createdTime ?? null,
          fps: pm?.fps ?? null,
        }
        const uploaderId = await uploaderDoArquivo(file.properties)
        let { data: criada, error } = await db.from('video_versions')
          .insert([uploaderId ? { ...linha, uploaded_by_user_id: uploaderId } : linha]).select('id')
        // Coluna ainda sem a migration, ou cadastro apagado no meio do caminho: o vídeo entra sem o id.
        if (error && uploaderId && !String(error.message).includes('duplicate')) {
          ({ data: criada, error } = await db.from('video_versions').insert([linha]).select('id'))
        }
        if (!error) {
          found++; knownIds.add(file.id)
          // Veio de uma tarefa: ela entra em revisão interna junto. É o "muda
          // tudo automaticamente" — quem subiu não precisa lembrar de arrastar
          // o cartão depois, e o vídeo e a tarefa nunca contam histórias
          // diferentes. Mesmo mapa do painel (STATUS_TO_TASK).
          const daTarefa = file.properties?.app_task_id
          if (daTarefa) {
            // O upload do FREELA não pode desfazer uma entrega: se a tarefa já está concluída, entregue, em revisão do
            // cliente ou aprovada internamente, o status fica como está (o vídeo é registrado do mesmo jeito). O filtro
            // vai no próprio UPDATE, então não há brecha entre ler o status e trocá-lo. Equipe interna: como sempre.
            const doFreela = file.properties?.app_freela === '1'
            let upT = db.from('project_tasks').update({ status: 'revisao_interna' }).eq('id', daTarefa)
            if (doFreela) upT = upT.or(filtroDeTarefaAindaAberta())
            const { data: movidas, error: eT } = await upT.select('id')
            if (eT) await log(proj.id, 'error', `Tarefa ${daTarefa} não mudou de etapa: ${eT.message}`, 'error')
            else if (doFreela && !movidas?.length) await log(proj.id, 'tarefa_mantida', `Tarefa ${daTarefa} já estava fechada: o vídeo do freela foi registrado sem mudar o status dela`)
          }
          await log(proj.id, 'new_version', `Novo vídeo detectado: ${file.name}${daTarefa ? ' (da tarefa)' : ''}`)
          // Enviado pelo portal do freela: avisa a equipe (ver avisarVideoDoFreela).
          if (file.properties?.app_freela === '1' && criada?.[0]?.id) {
            await avisarVideoDoFreela({
              versionId: criada[0].id, projectId: proj.id, taskId: daTarefa || null,
              arquivo: file.name, uploader: file.properties?.app_uploader ?? null,
            })
          }
        }
        else if (!String(error.message).includes('duplicate')) await log(proj.id, 'error', `Insert falhou p/ ${file.name}: ${error.message}`, 'error')
      }
    } catch (err: any) {
      await log(proj.id, 'error', `Scan falhou: ${err.message}`, 'error')
    }
  })
  return { found, problemas, pulados }
}

// --- Finalizar (copiar vFINAL para 02_APROVADO) ---------------------------
async function finalizeVersion(versionId: string): Promise<void> {
  // Banco sem as colunas v2 (migration pendente): cai no select antigo.
  let { data: v, error } = await db
    .from('video_versions').select('*, project:projects(drive_folder_id, drive_layout, drive_pastas)').eq('id', versionId).single()
  if (error || !v) ({ data: v, error } = await db
    .from('video_versions').select('*, project:projects(drive_folder_id)').eq('id', versionId).single())
  if (error || !v) throw new Error(`Versão ${versionId} não encontrada`)
  if (v.approved_file_id) return // já finalizada (idempotência)
  const projFolderId = v.project?.drive_folder_id
  if (!projFolderId) throw new Error('Projeto sem pasta no Drive')

  // v2: 03_Export/02_Final pelo ID. NUNCA cria pasta por nome (recriaria 06_ENTREGA num projeto novo).
  // v1: 06_ENTREGA/02_APROVADO pelo nome, criando se faltar, como sempre foi.
  const ehV2 = v.project?.drive_layout === 'v2'
  let aprovadoId: string
  if (ehV2) {
    aprovadoId = v.project?.drive_pastas?.final
    if (!aprovadoId) throw new Error('Projeto v2 sem a pasta 02_Final registrada')
  } else {
    const entregaId = await ensureFolder(projFolderId, '06_ENTREGA')
    aprovadoId = await ensureFolder(entregaId, '02_APROVADO')
  }
  // Nome do aprovado: insere _APROVADO antes da extensão (funciona com qualquer nome)
  const dot = (v.file_name as string).lastIndexOf('.')
  const finalName = dot > 0
    ? `${(v.file_name as string).slice(0, dot)}_APROVADO${(v.file_name as string).slice(dot)}`
    : `${v.file_name}_APROVADO`

  const copy = await driveFetch(`files/${v.drive_file_id}/copy?fields=id`, {
    method: 'POST', body: JSON.stringify({ name: finalName, parents: [aprovadoId] }),
  })
  await db.from('video_versions').update({ approved_file_id: copy.id, status: 'APROVADO', updated_at: new Date().toISOString() }).eq('id', versionId)
  await log(v.project_id, 'finalize', `vFINAL "${finalName}" copiado para ${ehV2 ? '03_Export/02_Final' : '02_APROVADO'}`)
}

// Finaliza versões que o app marcou como APROVADO mas ainda não têm o vFINAL
// copiado (o cliente não tem o segredo p/ chamar direto — o cron resolve).
async function finalizePending(): Promise<number> {
  const { data: pend } = await db
    .from('video_versions').select('id').eq('status', 'APROVADO').is('approved_file_id', null)
  let done = 0
  for (const v of pend || []) {
    try { await finalizeVersion(v.id); done++ } catch (err: any) { await log(v.id, 'error', `Finalize falhou: ${err.message}`, 'error') }
  }
  return done
}

// Backfill: preenche quem subiu / data / FPS nos vídeos que ainda não têm.
// Processa poucos por vez (auto-cura a cada ciclo). Sentinela '' / 0 evita
// reprocessar arquivos sem info / sem FPS legível para sempre.
async function backfillMeta(limit = 8): Promise<number> {
  const COLUNAS = 'id, drive_file_id, uploaded_by, uploaded_at, fps, width, duration_ms, size_bytes'
  const pendentes = (colunas: string) => db.from('video_versions').select(colunas)
    .or('uploaded_by.is.null,fps.is.null,width.is.null,duration_ms.is.null').limit(limit)
  let { data: rows, error: erroColunas } = await pendentes(`${COLUNAS}, uploaded_by_user_id`)
  // Banco sem uploaded_by_user_id (migration pendente): segue como antes.
  const temUploaderId = !erroColunas
  if (erroColunas) ({ data: rows } = await pendentes(COLUNAS))
  let done = 0
  for (const r of (rows || []) as any[]) {
    try {
      const patch: Record<string, unknown> = {}
      const meta = await driveFetch(`files/${r.drive_file_id}?fields=createdTime,size,owners(displayName),lastModifyingUser(displayName),properties,videoMediaMetadata`)
      const vmm = meta.videoMediaMetadata || {}
      if (!r.uploaded_by) patch.uploaded_by = meta.properties?.app_uploader ?? meta.lastModifyingUser?.displayName ?? meta.owners?.[0]?.displayName ?? ''
      if (!r.uploaded_at) patch.uploaded_at = meta.createdTime ?? null
      if (temUploaderId && !r.uploaded_by_user_id) {
        const uploaderId = await uploaderDoArquivo(meta.properties)
        if (uploaderId) patch.uploaded_by_user_id = uploaderId
      }
      if (r.size_bytes == null && meta.size) patch.size_bytes = Number(meta.size)
      const needProbe = r.fps == null || (r.width == null && !vmm.width) || (r.duration_ms == null && !vmm.durationMillis)
      const pm = needProbe ? await probeVideoMeta(r.drive_file_id).catch(() => null) : null
      if (r.width == null && (vmm.width || pm?.width)) { patch.width = vmm.width ?? pm!.width; patch.height = vmm.height ?? pm!.height }
      if (r.duration_ms == null && (vmm.durationMillis || pm?.durationMs)) patch.duration_ms = vmm.durationMillis ? Number(vmm.durationMillis) : pm!.durationMs
      if (r.fps == null) patch.fps = pm?.fps ?? 0
      if (Object.keys(patch).length) { await db.from('video_versions').update(patch).eq('id', r.id); done++ }
    } catch (_) { /* tenta no próximo ciclo */ }
  }
  return done
}

// Renomeia o arquivo no Drive + espelha o file_name no banco.
// --- Faxina das cópias duplicadas -----------------------------------------
// Duas linhas do MESMO grupo, com o MESMO nome de arquivo e criadas com pouco
// tempo de diferença, são o mesmo upload contado duas vezes. Fica a mais
// antiga; a mais nova sai de cena.
//
// Nada é apagado do Drive: o arquivo repetido é movido para 99_DUPLICADOS na
// raiz do drive compartilhado, de onde dá pra recuperar se algo escapar.
// E a duplicata só sai se não tiver nada preso nela — comentário, link de
// revisão ou cópia aprovada. Se tiver, ela é preservada e aparece no relatório.
const JANELA_MS = 120_000

async function dedupe(dryRun: boolean): Promise<Record<string, unknown>> {
  const { data: todas } = await db.from('video_versions')
    .select('id, project_id, group_id, versao, file_name, drive_file_id, approved_file_id, status, created_at, size_bytes, stream_uid')
    .order('created_at', { ascending: true })

  // Junta por grupo + nome do arquivo e acha os pares coladinhos no tempo.
  const porChave = new Map<string, any[]>()
  for (const v of todas || []) {
    const k = `${v.group_id}|${v.file_name}`
    if (!porChave.has(k)) porChave.set(k, [])
    porChave.get(k)!.push(v)
  }
  const candidatas: any[] = []
  for (const vs of porChave.values()) {
    for (let i = 1; i < vs.length; i++) {
      const dt = new Date(vs[i].created_at).getTime() - new Date(vs[i - 1].created_at).getTime()
      if (dt >= 0 && dt <= JANELA_MS) candidatas.push({ ...vs[i], ficou: vs[i - 1].id })
    }
  }
  if (!candidatas.length) return { encontradas: 0, movidas: 0, preservadas: [] }

  // Trava de segurança: o que tem histórico preso não sai.
  const ids = candidatas.map(c => c.id)
  const { data: comentarios } = await db.from('review_comments').select('video_version_id').in('video_version_id', ids)
  const { data: links } = await db.from('review_links').select('video_version_id').in('video_version_id', ids)
  const presos = new Set([
    ...(comentarios || []).map((c: any) => c.video_version_id),
    ...(links || []).map((l: any) => l.video_version_id),
  ])

  // As duas cópias são o MESMO upload, byte a byte. Então comentário e link que
  // caíram na cópia repetida valem igual na que fica: os tempos batem, o vídeo
  // é o mesmo. Em vez de abandonar essas, a gente transfere o histórico para a
  // gêmea e segue. A conferência de tamanho é a garantia de que são de fato o
  // mesmo arquivo, e não um corte diferente subido com o mesmo nome.
  const porId = new Map((todas || []).map((v: any) => [v.id, v]))
  const mesmoArquivo = (c: any) => {
    const ficou = porId.get(c.ficou)
    return ficou && Number(ficou.size_bytes || -1) === Number(c.size_bytes || -2)
  }

  // Quando foi a cópia repetida que acabou sendo aprovada, a aprovação (e o
  // status) passam para a gêmea. O arquivo em 02_APROVADO não se mexe: só muda
  // qual linha responde por ele. Se a gêmea já tiver a própria aprovação, aí
  // são coisas distintas e a gente não encosta.
  const podeHerdarAprovacao = (c: any) => {
    if (!c.approved_file_id) return true
    const ficou = porId.get(c.ficou)
    return !!ficou && !ficou.approved_file_id && mesmoArquivo(c)
  }

  const seguras = candidatas.filter(c => (!presos.has(c.id) || mesmoArquivo(c)) && podeHerdarAprovacao(c))
  const comHistorico = seguras.filter(c => presos.has(c.id))
  const comAprovacao = seguras.filter(c => !!c.approved_file_id)
  const preservadas = candidatas.filter(c => !seguras.includes(c))
    .map(c => ({
      arquivo: c.file_name,
      motivo: c.approved_file_id ? 'a gêmea também tem aprovação própria, são vídeos distintos'
        : 'tem histórico e o tamanho não bate com a gêmea, pode ser outro corte',
    }))

  const bytes = seguras.reduce((s, c) => s + Number(c.size_bytes || 0), 0)
  if (dryRun) {
    return {
      encontradas: candidatas.length,
      seriamMovidas: seguras.length,
      comHistoricoTransferido: comHistorico.length,
      comAprovacaoTransferida: comAprovacao.length,
      gigas: +(bytes / 1e9).toFixed(2),
      preservadas,
      amostra: seguras.slice(0, 8).map(c => ({ arquivo: c.file_name, versao: c.versao })),
    }
  }

  const pastaDup = await ensureFolder(DRIVE_ID, '99_DUPLICADOS')
  let movidas = 0
  const falhas: string[] = []
  const gruposMexidos = new Set<string>()

  let historicoMovido = 0
  for (const c of seguras) {
    try {
      // A aprovação também muda de dono, senão o vídeo "desaprovaria" sozinho.
      if (c.approved_file_id) {
        await db.from('video_versions')
          .update({ approved_file_id: c.approved_file_id, status: c.status })
          .eq('id', c.ficou)
      }
      // Primeiro o histórico muda de dono, senão ele iria embora junto.
      if (presos.has(c.id)) {
        const a = await db.from('review_comments').update({ video_version_id: c.ficou }).eq('video_version_id', c.id).select('id')
        const b = await db.from('review_links').update({ video_version_id: c.ficou }).eq('video_version_id', c.id).select('id')
        historicoMovido += (a.data?.length || 0) + (b.data?.length || 0)
      }
      if (c.drive_file_id) {
        // Descobre onde o arquivo está hoje pra tirar dessa pasta ao mover.
        const info = await driveFetch(`files/${c.drive_file_id}?fields=parents`)
        const pais = (info.parents || []).join(',')
        await driveFetch(
          `files/${c.drive_file_id}?addParents=${pastaDup}${pais ? `&removeParents=${pais}` : ''}&fields=id`,
          { method: 'PATCH', body: JSON.stringify({}) },
        )
      }
      // O portfólio é lido ANTES de apagar a linha (ver o bloco da cópia no Stream, acima).
      const antes = await capturarAntesDeExcluir(bancoDoStream, [c.id])
      await db.from('video_versions').delete().eq('id', c.id)
      gruposMexidos.add(c.group_id)
      movidas++
      // A gêmea que ficou tem outro stream_uid; só some a cópia desta, e só se não for do portfólio.
      await apagarCopiasDoStreamAposExclusao({
        banco: bancoDoStream, cloudflare, versoesApagadas: antes.versoes.length ? antes.versoes : [{ id: c.id, group_id: c.group_id, stream_uid: c.stream_uid }],
        protecaoAntes: antes.protecaoAntes, registrar: log, origem: 'stream_cleanup_dedupe',
      })
    } catch (err: any) {
      falhas.push(`${c.file_name}: ${String(err?.message || err).slice(0, 120)}`)
    }
  }

  // Renumera o que sobrou, senão o grupo fica com buraco (v1, v3, v5...).
  let renumeradas = 0
  for (const g of gruposMexidos) {
    const { data: restantes } = await db.from('video_versions')
      .select('id').eq('group_id', g).order('created_at', { ascending: true })
    let n = 0
    for (const r of restantes || []) {
      n++
      await db.from('video_versions').update({ versao: n }).eq('id', r.id)
      renumeradas++
    }
  }

  await log(null, 'dedupe', `Movidas ${movidas} cópias para 99_DUPLICADOS (${(bytes / 1e9).toFixed(2)} GB)`)
  return { encontradas: candidatas.length, movidas, gigas: +(bytes / 1e9).toFixed(2), historicoMovido, renumeradas, preservadas, falhas }
}

async function renameVersion(versionId: string, newName: string): Promise<void> {
  const clean = newName.trim(); if (!clean) throw new Error('nome vazio')
  const { data: v, error } = await db.from('video_versions').select('drive_file_id').eq('id', versionId).single()
  if (error || !v?.drive_file_id) throw new Error('versão não encontrada')
  await driveFetch(`files/${v.drive_file_id}?fields=id`, { method: 'PATCH', body: JSON.stringify({ name: clean }) })
  await db.from('video_versions').update({ file_name: clean }).eq('id', versionId)
}

// --- HTTP -----------------------------------------------------------------
serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok', { status: 200 })
  if (!WEBHOOK_SECRET || req.headers.get('x-drive-secret') !== WEBHOOK_SECRET)
    return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })

  let payload: any = {}
  try { payload = await req.json() } catch (_) {}

  try {
    // Ação explícita (opcional/manual)
    if (payload?.action === 'finalize' && payload?.version_id) {
      await finalizeVersion(payload.version_id)
      return new Response(JSON.stringify({ ok: true, finalized: payload.version_id }), { status: 200 })
    }
    if (payload?.action === 'rename' && payload?.version_id && payload?.new_name) {
      await renameVersion(payload.version_id, payload.new_name)
      return new Response(JSON.stringify({ ok: true, renamed: payload.version_id }), { status: 200 })
    }
    // Excluir vídeo(s): manda o arquivo (e o vFINAL) pra lixeira no Drive e apaga
    // o registro. Como o scan ignora trashed=true, não volta a ser detectado.
    if (payload?.action === 'delete' && Array.isArray(payload?.version_ids) && payload.version_ids.length) {
      const { data: vers } = await db.from('video_versions').select('id, drive_file_id, approved_file_id').in('id', payload.version_ids)
      // Antes de apagar as linhas: grupo e stream_uid de cada versão e o vínculo com o portfólio.
      const antes = await capturarAntesDeExcluir(bancoDoStream, payload.version_ids)
      for (const v of vers || []) {
        for (const fid of [v.drive_file_id, v.approved_file_id]) {
          if (!fid) continue
          try { await driveFetch(`files/${fid}?fields=id`, { method: 'PATCH', body: JSON.stringify({ trashed: true }) }) } catch (_) { /* já sumiu */ }
        }
      }
      await db.from('video_versions').delete().in('id', payload.version_ids)
      // Depois: a cópia no Stream, se não for do portfólio e ninguém mais usar. Erro aqui nunca muda a resposta.
      await apagarCopiasDoStreamAposExclusao({
        banco: bancoDoStream, cloudflare, versoesApagadas: antes.versoes, protecaoAntes: antes.protecaoAntes,
        registrar: log, origem: 'stream_cleanup_delete',
      })
      return new Response(JSON.stringify({ ok: true, deleted: (vers || []).length }), { status: 200 })
    }
    // Faxina das cópias que o bug do upload deixou pra trás (ver drive-upload:
    // o navegador cegava com o CORS do Google e o arquivo subia duas vezes).
    // Não apaga nada: o arquivo repetido vai pra pasta 99_DUPLICADOS na raiz do
    // drive compartilhado, e a linha some do app. Com dry_run:true só relata.
    if (payload?.action === 'dedupe') {
      const seco = payload.dry_run !== false
      const res = await dedupe(seco)
      return new Response(JSON.stringify({ ok: true, dry_run: seco, ...res }), { status: 200 })
    }
    // Scan sob demanda de um projeto (botão "Verificar agora" no app)
    if (payload?.action === 'scan') {
      const res = await scanDropzones(payload.project_id)
      const finalized = await finalizePending()
      return new Response(JSON.stringify({ ok: true, ...res, finalized }), { status: 200 })
    }
    // Varredura periódica: detecta novos vídeos + finaliza aprovados + backfill
    medida.chamadas = 0; medida.ms = 0 // a instância pode ser reaproveitada entre rodadas: mede só esta
    const t0 = Date.now()
    const res = await scanDropzones()
    const t1 = Date.now()
    const finalized = await finalizePending()
    const t2 = Date.now()
    const filled = await backfillMeta()
    const t3 = Date.now()
    const tempos_ms = { scan: t1 - t0, finalize: t2 - t1, backfill: t3 - t2, total: t3 - t0, chamadas_drive: medida.chamadas, soma_das_chamadas: medida.ms }
    console.log('drive-watch tempos_ms', JSON.stringify(tempos_ms))
    return new Response(JSON.stringify({ ok: true, ...res, finalized, filled, tempos_ms }), { status: 200 })
  } catch (err: any) {
    console.error('drive-watch falhou:', err)
    await log(null, 'error', String(err?.message || err), 'error')
    return new Response(JSON.stringify({ error: String(err?.message || err) }), { status: 500 })
  }
})
