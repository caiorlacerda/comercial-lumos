// Upload pela plataforma (proxy em streaming). O navegador manda o arquivo pra
// ESTA função (CORS liberado por nós) e ela repassa os bytes direto pro Drive
// via upload resumável — sem bufferizar o arquivo inteiro. Evita o problema de
// CORS do endpoint de upload do Google (que não libera o navegador).
//
// POST /drive-upload?project_id=..&file_name=..&mime_type=..  (corpo = o arquivo)
// Deploy SEM --no-verify-jwt? Não: precisa de --no-verify-jwt=false (padrão) p/
// exigir login. Mas o corpo é binário — o gateway exige apikey+Authorization,
// que o app envia.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { ERRO_PASTA_INDETERMINADA, ERRO_PASTA_LIXEIRA, classificarPasta, classificarStatus, resolverPastaRevisao } from './pasta.mjs'
import { exigirEquipeOuFreelaParaEnvio } from '../_shared/equipeInterna.ts'
import { propriedadesDoArquivo, rotuloDoFreela, urlDeUploadDoGoogleEhValida, validarPedidoDoFreela } from '../_shared/envioFreela.mjs'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const DRIVE_ID = Deno.env.get('DRIVE_SHARED_DRIVE_ID') ?? ''
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const FOLDER_MIME = 'application/vnd.google-apps.folder'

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
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/drive', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))
  const pem = (sa.private_key as string).replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')
  const raw = Uint8Array.from(atob(pem), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', raw.buffer, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`)))
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${header}.${claims}.${b64url(sig)}` })
  const data = await res.json()
  if (!data.access_token) throw new Error('token google falhou')
  cachedToken = { token: data.access_token, exp: now + 3500 }
  return data.access_token
}
async function findChildFolder(parentId: string, name: string, token: string): Promise<string | null> {
  const q = encodeURIComponent(`'${parentId}' in parents and trashed=false and mimeType='${FOLDER_MIME}' and name='${name.replace(/'/g, "\\'")}'`)
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=drive&driveId=${DRIVE_ID}`, { headers: { Authorization: `Bearer ${token}` } })
  // Erro do Drive não é "não achei": lança, e o resolvedor trata como indeterminado (sem concluir "lixeira").
  if (!res.ok) throw new Error(`Drive ${res.status} ao procurar a pasta ${name}`)
  const body = await res.json()
  return body.files?.[0]?.id ?? null
}

// Estado da pasta: 'viva', 'morta' (404, trashed:true ou não é pasta) ou 'indeterminada' (403, 5xx, rede...). O campo
// trashed também vale para pasta cujo pai está na lixeira. Só 'morta' deixa trocar de pasta (ver pasta.mjs).
async function pastaViva(id: string, token: string): Promise<string> {
  try {
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,mimeType,trashed&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) return classificarStatus(res.status)
    return classificarPasta(await res.json().catch(() => null))
  } catch (_) { return classificarStatus(0) }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const url = new URL(req.url)
  // Tarefa de origem, quando o vídeo é enviado de dentro dela. Viaja como
  // propriedade DO ARQUIVO: o registro no banco só nasce depois, no scan, e
  // amarrar por nome de arquivo seria frágil.
  let taskId = url.searchParams.get('task_id') || ''
  // Equipe interna passa como sempre. FREELA só passa para a tarefa atribuída a ele (o banco decide) ou, sem
  // tarefa, para o projeto em que tem acesso ao projeto inteiro (podeEnviarSemTarefa).
  const quem = await exigirEquipeOuFreelaParaEnvio(req, db, CORS, { taskId, projectId: url.searchParams.get('project_id') })
  if (quem instanceof Response) return quem
  if (req.method !== 'POST') return json({ error: 'use POST' }, 405)

  let projectId = url.searchParams.get('project_id') ?? ''
  let fileName = url.searchParams.get('file_name') ?? ''
  let mimeType = url.searchParams.get('mime_type') || 'video/mp4'
  if (quem.ehFreela) {
    // Freela: só init e probe (o caminho antigo, com o corpo passando por aqui, é da equipe), arquivo de vídeo,
    // tamanho conhecido e nome limpo. O projeto vem do BANCO pela tarefa; o project_id da URL é ignorado.
    const pedido = validarPedidoDoFreela({
      modo: url.searchParams.get('mode'), nomeArquivo: fileName, mime: mimeType, tamanho: url.searchParams.get('size'),
    })
    if (!pedido.ok) return json({ error: pedido.error }, pedido.status)
    projectId = quem.projectId as string
    // Sem tarefa: nenhum app_task_id vai no arquivo (a equipe vincula depois na Revisão de Vídeos).
    taskId = quem.tarefa ? quem.tarefa.id : ''
    if (pedido.modo === 'init') { fileName = pedido.nome as string; mimeType = pedido.mime as string }
  }
  // mode=init: não recebe o arquivo, só abre a sessão no Drive e devolve o
  // endereço dela. O navegador manda os bytes direto pro Google, sem atravessar
  // esta função — é o que permite arquivo grande e vários ao mesmo tempo sem
  // esbarrar em tempo/memória daqui. O caminho antigo (corpo por aqui) continua
  // valendo como plano B.
  const initOnly = url.searchParams.get('mode') === 'init'

  // mode=probe: o navegador manda os bytes direto pro Google, e o Google NÃO
  // devolve cabeçalho de CORS na resposta da sessão. Resultado: o upload chega
  // inteiro, mas o navegador enxerga "erro de rede" (status 0). Quem confiava
  // nesse erro reenviava o arquivo pela função e o projeto ficava com DUAS
  // cópias do mesmo vídeo, que é a "versão 2" que aparecia sozinha.
  // Aqui perguntamos ao Google, do servidor (sem CORS no caminho), quantos
  // bytes ele realmente recebeu. É a consulta de status do upload resumável.
  if (url.searchParams.get('mode') === 'probe') {
    let uploadUrl = '', size = 0
    try { const b = await req.json(); uploadUrl = b?.upload_url ?? ''; size = Number(b?.size ?? 0) } catch (_) { /* corpo inválido */ }
    if (!uploadUrl || !size) return json({ error: 'upload_url e size obrigatórios' }, 400)
    // Host exato (googleapis.com ou *.googleapis.com), lido com URL: regex solta aceitava "xgoogleapis.com".
    if (!urlDeUploadDoGoogleEhValida(uploadUrl)) return json({ error: 'upload_url inválida' }, 400)
    const st = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes */${size}`, 'Content-Length': '0' },
    })
    // 200/201 = o Google já tem o arquivo inteiro. 308 = faltou pedaço.
    if (st.status === 200 || st.status === 201) {
      const file = await st.json().catch(() => ({}))
      return json({ ok: true, complete: true, id: file.id ?? null })
    }
    if (st.status === 308) {
      const r = st.headers.get('range') // ex.: "bytes=0-12345"
      const recebido = r ? Number(r.split('-')[1] ?? 0) + 1 : 0
      return json({ ok: true, complete: false, received: recebido })
    }
    return json({ ok: true, complete: false, received: 0, status: st.status })
  }
  const contentLength = initOnly
    ? (url.searchParams.get('size') || null)
    : req.headers.get('content-length')
  if (!projectId || !fileName) return json({ error: 'project_id e file_name obrigatórios' }, 400)
  if (!initOnly && !req.body) return json({ error: 'sem corpo' }, 400)

  try {
    const token = await googleToken()

    // Identifica o usuário do app (pelo JWT do login) p/ atribuir o upload —
    // senão o "enviado por" ficaria a conta de serviço que sobe o arquivo.
    let uploaderName: string | null = null
    let uploaderId: string | null = null
    // Freela: "<Nome> (freela)". Não pode ser o nome puro: o revisor_fixo_ciclo transforma em responsável da tarefa
    // quem tiver o mesmo nome que o app_users, e a tarefa deixaria de ser do freela.
    if (quem.ehFreela) {
      uploaderName = rotuloDoFreela(quem.perfil.full_name)
      uploaderId = quem.perfil.id
    } else try {
      const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
      let p = jwt.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/') ?? ''
      while (p.length % 4) p += '='
      const claims = JSON.parse(atob(p))
      if (claims?.sub) {
        const { data: u } = await db.from('app_users').select('id, full_name').eq('auth_user_id', claims.sub).maybeSingle()
        uploaderName = u?.full_name || claims.email || null
        uploaderId = u?.id ?? null
      }
    } catch (_) { /* sem nome: cai no Google de quem subiu */ }

    // Resolve a pasta de revisão do projeto, NUNCA devolvendo uma pasta na lixeira (o Drive aceita upload pelo ID
    // de pasta na lixeira e o arquivo some das Entregas: pedido #14, Continuada). Se a pasta salva morreu, procura a
    // viva no layout do projeto (v1: 06_ENTREGA/01_REVISAO; v2: 03_Export/01_Revisao) e atualiza o banco; senão, erro claro.
    // Banco sem as colunas v2 (migration pendente): cai no select antigo.
    let proj: any = (await db.from('projects').select('drive_folder_id, drive_upload_folder_id, drive_layout, drive_pastas').eq('id', projectId).single()).data
    if (!proj) proj = (await db.from('projects').select('drive_folder_id, drive_upload_folder_id').eq('id', projectId).single()).data
    const pasta = await resolverPastaRevisao({
      proj,
      drive: {
        estaViva: (id: string) => pastaViva(id, token),
        achar: (paiId: string, nome: string) => findChildFolder(paiId, nome, token),
      },
    })
    if (!pasta.ok) return json({ error: pasta.mensagem, code: pasta.codigo }, pasta.codigo === ERRO_PASTA_LIXEIRA ? 409 : pasta.codigo === ERRO_PASTA_INDETERMINADA ? 503 : 400)
    const folderId = pasta.folderId as string
    if (pasta.mudou && pasta.gravar) {
      const { error: eGrava } = await db.from('projects').update(pasta.gravar).eq('id', projectId)
      if (eGrava) await db.from('projects').update({ drive_upload_folder_id: folderId }).eq('id', projectId)
      console.warn(`drive-upload: pasta de revisão do projeto ${projectId} trocada de ${pasta.trocouDe ?? '(nenhuma)'} para ${folderId}`)
    }

    // 1) Abre a sessão resumável
    const initRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        ...(contentLength ? { 'X-Upload-Content-Length': contentLength } : {}),
      },
      body: JSON.stringify({
        name: fileName, parents: [folderId],
        properties: propriedadesDoArquivo({ taskId, uploader: uploaderName, uploaderId, ehFreela: quem.ehFreela }),
      }),
    })
    const session = initRes.headers.get('location')
    if (!session) return json({ error: `init falhou ${initRes.status}` }, 502)

    // Devolve a sessão e sai de cena: quem carrega o arquivo é o navegador.
    if (initOnly) return json({ ok: true, upload_url: session })

    // 2) Repassa o corpo (streaming) direto pro Google
    const putRes = await fetch(session, {
      method: 'PUT',
      headers: { 'Content-Type': mimeType, ...(contentLength ? { 'Content-Length': contentLength } : {}) },
      body: req.body,
      // deno-lint-ignore no-explicit-any
      ...( { duplex: 'half' } as any ),
    })
    if (putRes.status < 200 || putRes.status >= 300) return json({ error: `upload falhou ${putRes.status}` }, 502)
    const file = await putRes.json().catch(() => ({}))
    return json({ ok: true, id: file.id ?? null })
  } catch (err) {
    return json({ error: String((err as Error)?.message || err).slice(0, 200) }, 500)
  }
})
