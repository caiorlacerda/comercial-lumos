// BRUTO DA DIÁRIA: cria (ou reaproveita) a pasta de UMA diária dentro da 01_Bruto do projeto e registra o link
// em public.project_brutos.
//
//   Cliente › Projetos › … › NNN_NOME › 01_Bruto › AAAA-MM-DD - Local - Nome da diária
//
// REGRAS DE SEGURANÇA
//  · Só cria pasta DENTRO da 01_Bruto cujo ID o próprio app salvou (projects.drive_pastas.bruto, layout v2).
//    Nunca procura a 01_Bruto pelo nome, nunca cria em projeto do layout antigo.
//  · Nunca move, renomeia, copia ou apaga nada. As únicas escritas no Drive são "criar pasta".
//  · Confere o banco ANTES de tocar no Drive: sem a tabela (migration pendente) não cria pasta órfã.
//  · Idempotente: reconhece a pasta da diária pela marca `lumos_diaria` (vale mesmo se alguém a renomear) ou pelo
//    nome; clicar duas vezes não duplica.
//  · Só equipe ativa com permissão de produção (a mesma de gerir diárias). Cliente do portal não tem app_users.
//
// POST { diaria_id }   — exige login no app (publicar COM verificação de JWT).
// Secrets (os mesmos das outras funções do Drive): GOOGLE_SERVICE_ACCOUNT_JSON, DRIVE_SHARED_DRIVE_ID.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { nomeDaPastaDoBruto } from './nome.ts'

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
const recusa = (codigo: string, error: string, status = 409) => json({ codigo, error }, status)

const FOLDER_MIME = 'application/vnd.google-apps.folder'
const MARCA = 'lumos_diaria'
const linkDaPasta = (id: string) => `https://drive.google.com/drive/folders/${id}`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Papéis com permissão de produção (espelha ROLE_DEFAULTS de src/hooks/useAuth.tsx: quem tem 'ordem_do_dia').
const PAPEIS_DE_PRODUCAO = ['admin', 'producao', 'time', 'atendimento', 'editor', 'social_media']
function podeGerir(u: { role?: string | null; custom_permissions?: Record<string, unknown> | null }): boolean {
  const custom = u.custom_permissions
  if (custom && 'ordem_do_dia' in custom) return custom.ordem_do_dia === true
  return PAPEIS_DE_PRODUCAO.includes(u.role ?? '')
}

// --- Google auth (conta de serviço) ----------------------------------------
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

type Pasta = { id: string; name: string; createdTime?: string }

/** A pasta existe pelo ID, é pasta e não está na lixeira. */
async function pastaViva(id: string, token: string): Promise<boolean> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,mimeType,trashed&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) return false
  const f = await res.json().catch(() => ({}))
  return f?.mimeType === FOLDER_MIME && f?.trashed === false
}

const escapar = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")

async function buscarPastas(paiId: string, condicao: string, token: string): Promise<Pasta[]> {
  const q = encodeURIComponent(`'${paiId}' in parents and trashed=false and mimeType='${FOLDER_MIME}' and ${condicao}`)
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,createdTime)&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=drive&driveId=${DRIVE_ID}`, { headers: { Authorization: `Bearer ${token}` } })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`busca no Drive falhou ${res.status}`)
  return ((body.files ?? []) as Pasta[]).sort((a, b) => String(a.createdTime ?? '').localeCompare(String(b.createdTime ?? '')))
}

const daDiaria = (paiId: string, diariaId: string, token: string) =>
  buscarPastas(paiId, `appProperties has { key='${MARCA}' and value='${escapar(diariaId)}' }`, token)

async function criarPasta(paiId: string, nome: string, diariaId: string, token: string): Promise<void> {
  const res = await fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: nome, mimeType: FOLDER_MIME, parents: [paiId], appProperties: { [MARCA]: diariaId } }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body.id) throw new Error(`criar pasta falhou ${res.status}`)
}

const semTabela = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /project_brutos.*(does not exist|schema cache)|could not find the table/i.test(e.message ?? ''))

async function registrar(diariaId: string) {
  return await db.from('project_brutos').select('id, url, drive_folder_id, origem').eq('diaria_id', diariaId).maybeSingle()
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'use POST' }, 405)

  try {
    const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
    const { data: auth } = await db.auth.getUser(jwt)
    if (!auth?.user) return json({ error: 'sem login' }, 401)
    const { data: eu } = await db.from('app_users').select('id, status, role, custom_permissions').eq('auth_user_id', auth.user.id).maybeSingle()
    // Freela nunca gere brutos, mesmo que alguém tenha marcado uma permissão avulsa no perfil.
    if (!eu || eu.status !== 'ativo' || eu.role === 'freela' || eu.role === 'revisor' || !podeGerir(eu)) return json({ error: 'sem permissão' }, 403)

    let diariaId = ''
    try { diariaId = String((await req.json())?.diaria_id ?? '') } catch (_) { /* corpo inválido */ }
    if (!UUID.test(diariaId)) return json({ error: 'diaria_id obrigatório' }, 400)

    const { data: diaria } = await db.from('project_diarias').select('id, project_id, nome, data, local').eq('id', diariaId).maybeSingle()
    if (!diaria) return json({ error: 'diária não encontrada' }, 404)

    // 1) Banco primeiro: sem a tabela, não se cria nada no Drive.
    const registro = await registrar(diariaId)
    if (registro.error) {
      if (semTabela(registro.error)) return recusa('sem_tabela', 'Falta rodar a migration dos brutos no banco.')
      return json({ error: 'não foi possível ler o bruto no banco' }, 500)
    }
    const atual = registro.data as { id: string; url: string; drive_folder_id: string; origem: string } | null
    if (atual?.origem === 'link') return recusa('ja_tem_link', 'Esta diária já tem um link de bruto. Remova o link antes de criar a pasta.')

    const token = await googleToken()
    if (atual && await pastaViva(atual.drive_folder_id, token)) {
      return json({ ok: true, criada: false, url: atual.url, folder_id: atual.drive_folder_id })
    }

    // 2) Só dentro da 01_Bruto salva pelo app (layout v2).
    const { data: projeto } = await db.from('projects').select('drive_layout, drive_pastas').eq('id', diaria.project_id).maybeSingle()
    const brutoId = (projeto as { drive_layout?: string; drive_pastas?: { bruto?: string } } | null)?.drive_layout === 'v2'
      ? (projeto as { drive_pastas?: { bruto?: string } }).drive_pastas?.bruto : undefined
    if (!brutoId) return recusa('layout_antigo', 'Este projeto não tem a pasta 01_Bruto registrada (layout antigo ou pasta ainda não criada). Cole o link da pasta.')
    if (!await pastaViva(brutoId, token)) return recusa('bruto_sumiu', 'A pasta 01_Bruto deste projeto não foi encontrada ou está na lixeira.')

    // 3) Reaproveita a pasta da diária (pela marca, depois pelo nome) ou cria.
    const nome = nomeDaPastaDoBruto(diaria)
    let pasta: Pasta | undefined = (await daDiaria(brutoId, diariaId, token))[0]
      ?? (await buscarPastas(brutoId, `name='${escapar(nome)}'`, token))[0]
    let criada = false
    if (!pasta) {
      await criarPasta(brutoId, nome, diariaId, token)
      criada = true
      // Duas pessoas ao mesmo tempo: todas passam a usar a mais antiga (a sobra fica vazia; nada é apagado).
      pasta = (await daDiaria(brutoId, diariaId, token))[0]
      if (!pasta) throw new Error('a pasta foi criada mas não apareceu na busca')
    }

    // 4) Registra.
    const campos = { url: linkDaPasta(pasta.id), drive_folder_id: pasta.id, origem: 'pasta_criada', nome: diaria.nome, updated_by: eu.id }
    const gravacao = atual
      ? await db.from('project_brutos').update({ ...campos, updated_at: new Date().toISOString() }).eq('id', atual.id)
      : await db.from('project_brutos').insert({ ...campos, project_id: diaria.project_id, diaria_id: diariaId, created_by: eu.id })
    if (gravacao.error) {
      const outra = (await registrar(diariaId)).data as { url: string; drive_folder_id: string } | null
      if (outra) return json({ ok: true, criada: false, url: outra.url, folder_id: outra.drive_folder_id })
      return json({ error: 'a pasta existe no Drive, mas o link não foi gravado. Clique de novo.' }, 500)
    }
    try { await db.from('drive_sync_log').insert([{ entity_type: 'project', entity_id: diaria.project_id, action: criada ? 'bruto_criado' : 'bruto_vinculado', detail: `${pasta.name} (${pasta.id})`.slice(0, 900), status: 'ok' }]) } catch (_) { /* log nunca derruba */ }
    return json({ ok: true, criada, url: campos.url, folder_id: pasta.id, nome: pasta.name })
  } catch (err) {
    console.error('drive-bruto falhou:', err)
    return json({ error: String((err as Error)?.message || err).slice(0, 200) }, 500)
  }
})
