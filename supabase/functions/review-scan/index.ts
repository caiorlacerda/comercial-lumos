// "Verificar agora" — entrada autenticada p/ o app disparar um scan imediato
// do dropzone de um projeto. Deploy SEM --no-verify-jwt: o gateway do Supabase
// já exige um usuário logado (o segredo do drive-watch fica só no servidor).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { exigirEquipeOuFreelaParaEnvio } from '../_shared/equipeInterna.ts'
import { desdeDoPedidoDeScan, nomesDoPedidoDeScan, respostaDoScanParaFreela } from '../_shared/envioFreela.mjs'

const DRIVE_WATCH_URL = `${Deno.env.get('SUPABASE_URL') ?? ''}/functions/v1/drive-watch`
const WEBHOOK_SECRET = Deno.env.get('DRIVE_WEBHOOK_SECRET') ?? ''
const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')

// Quem está pedindo? A entrada já exige equipe interna; a faxina de duplicados
// mexe em arquivo e não é pra qualquer um, então ela exige admin.
async function ehAdmin(req: Request): Promise<boolean> {
  try {
    const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
    let p = jwt.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/') ?? ''
    while (p.length % 4) p += '='
    const sub = JSON.parse(atob(p))?.sub
    if (!sub) return false
    const { data } = await db.from('app_users').select('role, status').eq('auth_user_id', sub).maybeSingle()
    return data?.status === 'ativo' && data?.role === 'admin'
  } catch (_) { return false }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  // O corpo vem antes da porta: o freela é identificado pela tarefa (task_id) ou, sem tarefa, pelo projeto.
  let corpo: any = {}
  try { corpo = (await req.json()) ?? {} } catch (_) {}

  // FREELA: só o scan do projeto DA TAREFA dele (ou, sem tarefa, do projeto em que a porta validou o acesso inteiro).
  // Dentro do bloco só vale o projeto que a porta devolveu; nada de faxina (dedupe) nem de scan global.
  // A permissão na tarefa é do banco (freela_envio_permitido).
  const daTarefa = await exigirEquipeOuFreelaParaEnvio(req, db, CORS, { taskId: corpo?.task_id, projectId: corpo?.project_id })
  if (daTarefa instanceof Response) return daTarefa
  if (daTarefa.ehFreela) {
    if (corpo?.action != null && corpo.action !== 'scan') {
      return new Response(JSON.stringify({ error: 'sem_permissao' }), { status: 403, headers: { ...CORS, 'Content-Type': 'application/json' } })
    }
    const resFreela = await fetch(DRIVE_WATCH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-drive-secret': WEBHOOK_SECRET },
      body: JSON.stringify({ action: 'scan', project_id: daTarefa.projectId }),
    })
    const bruto = await resFreela.json().catch(() => ({}))
    // O drive-watch (cron) pode ter registrado o vídeo antes deste scan; aí found = 0 mesmo com o vídeo já na tarefa.
    // Conta, só NESTA tarefa (ou, sem tarefa, neste projeto) e desde o início do envio, quantos dos nomes enviados já
    // estão registrados. Sem tarefa NÃO exige task_id nulo: o gatilho autolink pode ter vinculado o vídeo a uma tarefa.
    let jaRegistrados = 0
    const nomes = nomesDoPedidoDeScan(corpo?.arquivos)
    const desde = desdeDoPedidoDeScan(corpo?.desde)
    if (nomes.length && desde && Number(bruto?.found ?? 0) === 0) {
      let consulta = db.from('video_versions').select('file_name')
      consulta = daTarefa.tarefa
        ? consulta.eq('task_id', daTarefa.tarefa.id)
        : consulta.eq('project_id', daTarefa.projectId)
      const { data: reg } = await consulta.in('file_name', nomes).gte('created_at', desde)
      jaRegistrados = new Set((reg ?? []).map((r: { file_name: string }) => r.file_name)).size
    }
    // Sem a lista crua de problemas (pasta, ids, mensagem do Drive): o freela recebe um aviso genérico.
    return new Response(JSON.stringify(respostaDoScanParaFreela(bruto, jaRegistrados)), {
      status: resFreela.ok ? 200 : 502, headers: { ...CORS, 'Content-Type': 'application/json' },
    })
  }

  // EQUIPE INTERNA: igual a antes (a porta acima já exigiu login ativo que não é freela).
  const projectId = corpo?.project_id ?? null

  // Faxina das cópias duplicadas: só admin, e por padrão em modo ensaio.
  let repasse: Record<string, unknown> = { action: 'scan', project_id: projectId }
  if (corpo?.action === 'dedupe') {
    if (!(await ehAdmin(req))) {
      return new Response(JSON.stringify({ error: 'só admin' }), { status: 403, headers: { ...CORS, 'Content-Type': 'application/json' } })
    }
    repasse = { action: 'dedupe', dry_run: corpo.dry_run !== false }
  }

  const res = await fetch(DRIVE_WATCH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-drive-secret': WEBHOOK_SECRET },
    body: JSON.stringify(repasse),
  })
  const body = await res.text()
  return new Response(body, { status: res.status, headers: { ...CORS, 'Content-Type': 'application/json' } })
})
