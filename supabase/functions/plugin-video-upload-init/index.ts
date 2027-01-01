// Plugin de revisão (Premiere / DaVinci): POST /plugin-video-upload-init
//   { video_version_id, file_name, mime_type, size_bytes }   → 201 { upload_id, upload_url, file_name_final }
// Abre a sessão de upload resumível no Google Drive para uma NOVA VERSÃO do vídeo `video_version_id`. O plugin manda os
// bytes direto ao Google (upload_url) e depois chama plugin-video-upload-complete com o upload_id.
//   Nome final: "<nome-base>_vNN.<ext>" (NN = maior versão do grupo + 1), calculado AQUI com a mesma regra do gatilho
//   autolink_video_to_task, para o vídeo cair no mesmo grupo (v02, v03...). O nome que o plugin mandar só vale pela extensão.
//   Só MP4 e MOV (extensão E tipo), até 10 GB.
//   Quem pode: equipe interna sempre; freela só se a versão tem tarefa E o banco diz que ele pode enviar nela
//   (freela_envio_permitido). Sem permissão ou versão inexistente: 403 sem_permissao (a mesma resposta).
//   O upload_url é um SEGREDO (quem o tem escreve no arquivo): sai UMA vez, nesta resposta; fica em plugin_video_uploads e
//   nunca vai para log. Nenhuma credencial do Google sai desta função.
// Erros: 400 pedido_invalido | arquivo_nao_e_video | tamanho_invalido, 401 nao_autenticado | sessao_invalida,
//   403 sem_permissao, 413 arquivo_grande_demais, 422 nome_base_invalido, 429 muitas_tentativas, 405 metodo_nao_permitido,
//   409 pasta_revisao_na_lixeira, 400 sem_pasta_revisao, 503 pasta_revisao_indeterminada, 502 drive_indisponivel, 500 erro_interno.
// Deploy: supabase functions deploy plugin-video-upload-init --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import {
  ERRO_PASTA_INDETERMINADA, ERRO_PASTA_LIXEIRA, classificarPasta, classificarStatus, resolverPastaRevisao,
} from '../drive-upload/pasta.mjs'
import { propriedadesDoArquivo, rotuloDoFreela, urlDeUploadDoGoogleEhValida } from '../_shared/envioFreela.mjs'
import {
  LIMITE_DE_UPLOADS_POR_HORA, MENSAGENS_DE_ERRO, VALIDADE_DO_UPLOAD_PENDENTE_MS, lerPedidoDeUploadInit,
  planejarProximaVersao, podeEnviarVersao, validarArquivoDoUpload,
} from '../_shared/pluginNle.mjs'
import { exigirSessaoDoPlugin, lerPaginado } from '../_shared/pluginSessao.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Max-Age': '86400',
}
const DRIVE_ID = Deno.env.get('DRIVE_SHARED_DRIVE_ID') ?? ''
const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const MENSAGENS = MENSAGENS_DE_ERRO as Record<string, string>
const erro = (codigo: string, status: number, mensagem?: string) =>
  json({ error: codigo, message: mensagem ?? MENSAGENS[codigo] ?? codigo }, status)
const SEM_PERMISSAO = () => erro('sem_permissao', 403, MENSAGENS.sem_permissao_enviar)

// deno-lint-ignore no-explicit-any
type Linha = Record<string, any>

// --- Google (conta de serviço): mesmo caminho do drive-upload, sem alterar aquela função --------------------------
const FOLDER_MIME = 'application/vnd.google-apps.folder'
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
  if (!res.ok) throw new Error(`Drive ${res.status} ao procurar a pasta`)
  const body = await res.json()
  return body.files?.[0]?.id ?? null
}
// 'viva', 'morta' (404, trashed:true ou não é pasta) ou 'indeterminada' (403, 5xx, rede...). Ver drive-upload/pasta.mjs.
async function pastaViva(id: string, token: string): Promise<string> {
  try {
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,mimeType,trashed&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) return classificarStatus(res.status)
    return classificarPasta(await res.json().catch(() => null))
  } catch (_) { return classificarStatus(0) }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: CORS })
  if (req.method !== 'POST') return erro('metodo_nao_permitido', 405)

  try {
    const quem = await exigirSessaoDoPlugin(req, db, CORS)
    if (quem instanceof Response) return quem

    const pedido = lerPedidoDeUploadInit(await req.json().catch(() => null))
    if (!pedido) return erro('pedido_invalido', 400)
    const arquivo = validarArquivoDoUpload(pedido)
    if (!arquivo.ok) return erro(arquivo.error, arquivo.status)

    // Quem tem a sessão aberta há muito envio sem terminar: freia (cada init abre uma sessão no Drive).
    const umaHoraAtras = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { count: recentes } = await db.from('plugin_video_uploads')
      .select('id', { count: 'exact', head: true }).eq('plugin_session_id', quem.sessaoId).gte('created_at', umaHoraAtras)
    if ((recentes ?? 0) >= LIMITE_DE_UPLOADS_POR_HORA) return erro('muitas_tentativas', 429)

    const { data: versao } = await db.from('video_versions')
      .select('id, project_id, task_id, group_id, versao, file_name').eq('id', pedido.video_version_id).maybeSingle()
    const { data: perfil } = await db.from('app_users').select('id, full_name, auth_user_id').eq('id', quem.appUserId).maybeSingle()
    if (!versao || !perfil) return SEM_PERMISSAO()

    // A regra do freela (tarefa atribuída, projeto ativo e com pasta, acesso válido, tarefa não fechada) é do banco.
    let freelaPermitido = false
    if (quem.tipo === 'freela' && versao.task_id && perfil.auth_user_id) {
      const { data: permitido, error: erroRegra } = await db.rpc('freela_envio_permitido', {
        p_auth_user_id: perfil.auth_user_id, p_task_id: versao.task_id,
      })
      if (erroRegra) console.error('plugin-video-upload-init: freela_envio_permitido', erroRegra.code)
      freelaPermitido = !erroRegra && permitido === true
    }
    if (!podeEnviarVersao({ tipo: quem.tipo, versao, freelaPermitido })) return SEM_PERMISSAO()

    // Nome e grupo: mesma regra do gatilho (nome-base normalizado, no projeto todo).
    const versoes = await lerPaginado<Linha>((de, ate) => db.from('video_versions')
      .select('id, group_id, versao, file_name').eq('project_id', versao.project_id)
      .order('created_at').order('id').range(de, ate))
    const { data: pendentes } = await db.from('plugin_video_uploads')
      .select('file_name_final').eq('project_id', versao.project_id).is('version_id', null)
      .gte('created_at', new Date(Date.now() - VALIDADE_DO_UPLOAD_PENDENTE_MS).toISOString())
    const plano = planejarProximaVersao({
      nomeAtual: versao.file_name,
      versaoAtualId: versao.id,
      versoesDoProjeto: versoes,
      nomesPendentes: (pendentes ?? []).map((p: Linha) => p.file_name_final),
      extensao: arquivo.extensao,
    })
    if (!plano.ok) return erro(plano.error, 422)

    // Pasta de revisão do projeto, sem nunca devolver pasta na lixeira (igual ao drive-upload).
    const token = await googleToken()
    let proj: Linha | null = (await db.from('projects')
      .select('drive_folder_id, drive_upload_folder_id, drive_layout, drive_pastas').eq('id', versao.project_id).single()).data
    if (!proj) proj = (await db.from('projects').select('drive_folder_id, drive_upload_folder_id').eq('id', versao.project_id).single()).data
    const pasta = await resolverPastaRevisao({
      proj,
      drive: {
        estaViva: (id: string) => pastaViva(id, token),
        achar: (paiId: string, nome: string) => findChildFolder(paiId, nome, token),
      },
    })
    if (!pasta.ok) {
      const status = pasta.codigo === ERRO_PASTA_LIXEIRA ? 409 : pasta.codigo === ERRO_PASTA_INDETERMINADA ? 503 : 400
      return erro(pasta.codigo, status, pasta.mensagem)
    }
    if (pasta.mudou && pasta.gravar) {
      const { error: eGrava } = await db.from('projects').update(pasta.gravar).eq('id', versao.project_id)
      if (eGrava) await db.from('projects').update({ drive_upload_folder_id: pasta.folderId }).eq('id', versao.project_id)
    }

    // Quem enviou fica numa propriedade do ARQUIVO (o drive-watch lê ao registrar). Freela: "<Nome> (freela)", para o
    // revisor_fixo_ciclo não o tornar responsável da tarefa. A tarefa vai junto: a versão nova já nasce vinculada.
    const ehFreela = quem.tipo === 'freela'
    const uploader = ehFreela ? rotuloDoFreela(perfil.full_name) : (String(perfil.full_name ?? '').trim() || null)
    const initRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': arquivo.mime,
        'X-Upload-Content-Length': String(pedido.size_bytes),
      },
      body: JSON.stringify({
        name: plano.file_name_final,
        parents: [pasta.folderId],
        properties: propriedadesDoArquivo({ taskId: versao.task_id ?? '', uploader, uploaderId: quem.appUserId, ehFreela }),
      }),
    })
    const sessaoDoGoogle = initRes.headers.get('location')
    if (!sessaoDoGoogle || !urlDeUploadDoGoogleEhValida(sessaoDoGoogle)) {
      console.error('plugin-video-upload-init: drive init', initRes.status)
      return erro('drive_indisponivel', 502)
    }

    const { data: envio, error: eInsere } = await db.from('plugin_video_uploads').insert({
      plugin_session_id: quem.sessaoId,
      app_user_id: quem.appUserId,
      source_version_id: versao.id,
      project_id: versao.project_id,
      task_id: versao.task_id ?? null,
      file_name_final: plano.file_name_final,
      mime_type: arquivo.mime,
      size_bytes: pedido.size_bytes,
      upload_url: sessaoDoGoogle,
      user_kind: quem.tipo,
    }).select('id').single()
    if (eInsere || !envio) {
      console.error('plugin-video-upload-init: insert', eInsere?.code)
      return erro('erro_interno', 500)
    }

    // Única vez em que o upload_url sai do servidor.
    return json({ upload_id: envio.id, upload_url: sessaoDoGoogle, file_name_final: plano.file_name_final }, 201)
  } catch (e) {
    console.error('plugin-video-upload-init: erro', (e as Error)?.name)
    return erro('erro_interno', 500)
  }
})
