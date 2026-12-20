// Plugin de revisão (Premiere / DaVinci): POST /plugin-video-upload-complete  { upload_id, nota? }
// Depois que o plugin mandou os bytes ao Google (upload_url do plugin-video-upload-init), confere no Drive se o arquivo
// chegou inteiro e acompanha até a nova versão aparecer registrada em video_versions (o Drive é a fonte da verdade: quem
// registra é o drive-watch). Pode ser chamada várias vezes, é idempotente:
//   200 { status: 'incompleto', received }          o Google ainda não tem o arquivo inteiro (received = bytes recebidos)
//   200 { status: 'processando' }                   chegou inteiro, a versão ainda não foi registrada: chame de novo
//   200 { status: 'registrada', version: { id, numero, group_id, file_name } }
// A varredura do Drive (drive-watch, ação 'scan' do projeto) é disparada UMA vez por envio. A nota (opcional, até 2000
// caracteres) vira um comentário em 00:00:00 da versão nova, gravado uma única vez (função plugin_upload_gravar_nota);
// se chegar antes de a versão existir, fica guardada em plugin_video_uploads e entra no primeiro complete que achar a versão.
//   O envio só existe para a SESSÃO do plugin que o abriu (plugin_session_id): de outra sessão é 404 upload_invalido.
//   O freela precisa continuar podendo enviar na tarefa (freela_envio_permitido); senão 403 sem_permissao.
//   O upload_url (segredo) NUNCA volta nesta resposta nem vai para log.
// Erros: 400 pedido_invalido, 401 nao_autenticado | sessao_invalida, 403 sem_permissao, 404 upload_invalido (inexistente, de
//   outra sessão ou sessão do Drive vencida), 405 metodo_nao_permitido, 502 drive_indisponivel, 500 erro_interno.
// Deploy: supabase functions deploy plugin-video-upload-complete --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { urlDeUploadDoGoogleEhValida } from '../_shared/envioFreela.mjs'
import {
  MENSAGENS_DE_ERRO, STATUS_DO_UPLOAD, desdeDoUpload, estadoDoComplete, interpretarConsultaDoUpload,
  lerPedidoDeUploadComplete, podeEnviarVersao, podeSessaoUsarUpload,
} from '../_shared/pluginNle.mjs'
import { exigirSessaoDoPlugin } from '../_shared/pluginSessao.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Max-Age': '86400',
}
const DRIVE_WATCH_URL = `${Deno.env.get('SUPABASE_URL') ?? ''}/functions/v1/drive-watch`
const WEBHOOK_SECRET = Deno.env.get('DRIVE_WEBHOOK_SECRET') ?? ''
const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const MENSAGENS = MENSAGENS_DE_ERRO as Record<string, string>
const erro = (codigo: string, status: number, mensagem?: string) =>
  json({ error: codigo, message: mensagem ?? MENSAGENS[codigo] ?? codigo }, status)

// deno-lint-ignore no-explicit-any
type Linha = Record<string, any>

const COLUNAS_DA_VERSAO = 'id, versao, group_id, file_name'
const versaoParaOPlugin = (v: Linha) => ({ id: v.id, numero: Number(v.versao), group_id: v.group_id, file_name: v.file_name })

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: CORS })
  if (req.method !== 'POST') return erro('metodo_nao_permitido', 405)

  try {
    const quem = await exigirSessaoDoPlugin(req, db, CORS)
    if (quem instanceof Response) return quem

    const pedido = lerPedidoDeUploadComplete(await req.json().catch(() => null))
    if (!pedido) return erro('pedido_invalido', 400)

    const { data: upload } = await db.from('plugin_video_uploads')
      .select('id, plugin_session_id, project_id, task_id, file_name_final, size_bytes, upload_url, nota, created_at, completed_at, version_id, nota_gravada_at')
      .eq('id', pedido.upload_id).maybeSingle()
    // Outra sessão (mesmo da mesma pessoa) e id que não existe recebem a mesma resposta.
    if (!podeSessaoUsarUpload(upload, quem.sessaoId)) return erro('upload_invalido', 404)

    // O freela continua precisando de permissão na tarefa (ela pode ter sido tirada ou a tarefa fechada desde o init).
    let freelaPermitido = false
    if (quem.tipo === 'freela' && upload.task_id) {
      const { data: perfil } = await db.from('app_users').select('auth_user_id').eq('id', quem.appUserId).maybeSingle()
      if (perfil?.auth_user_id) {
        const { data: permitido, error: erroRegra } = await db.rpc('freela_envio_permitido', {
          p_auth_user_id: perfil.auth_user_id, p_task_id: upload.task_id,
        })
        if (erroRegra) console.error('plugin-video-upload-complete: freela_envio_permitido', erroRegra.code)
        freelaPermitido = !erroRegra && permitido === true
      }
    }
    if (!podeEnviarVersao({ tipo: quem.tipo, versao: { task_id: upload.task_id }, freelaPermitido })) {
      return erro('sem_permissao', 403, MENSAGENS.sem_permissao_enviar)
    }

    // Já registrada em uma chamada anterior: não consulta o Drive de novo.
    let versaoAchada: Linha | null = null
    if (upload.version_id) {
      const { data } = await db.from('video_versions').select(COLUNAS_DA_VERSAO).eq('id', upload.version_id).maybeSingle()
      versaoAchada = data ?? null
    }

    if (!versaoAchada) {
      // 1) O arquivo chegou inteiro ao Google? Consulta de status da sessão resumível (sem corpo), do servidor: o
      //    navegador/plugin não enxerga a resposta do Google por causa do CORS (mesmo motivo do mode=probe do drive-upload).
      if (!urlDeUploadDoGoogleEhValida(upload.upload_url)) return erro('upload_invalido', 404)
      let consulta: Response
      try {
        consulta = await fetch(upload.upload_url, {
          method: 'PUT',
          headers: { 'Content-Range': `bytes */${upload.size_bytes}`, 'Content-Length': '0' },
        })
      } catch (_) {
        return erro('drive_indisponivel', 502)
      }
      const estado = interpretarConsultaDoUpload(consulta.status, consulta.headers.get('range'))
      if (estado.tipo === 'encerrado') return erro('upload_invalido', 404)
      if (estado.tipo === 'indisponivel') {
        console.error('plugin-video-upload-complete: consulta ao Drive', consulta.status)
        return erro('drive_indisponivel', 502)
      }
      if (estado.tipo === 'incompleto') {
        return json({ status: estadoDoComplete({ completo: false, versao: null }), received: estado.received })
      }
      const arquivoNoDrive = await consulta.json().catch(() => ({}))
      const driveFileId = typeof arquivoNoDrive?.id === 'string' ? arquivoNoDrive.id : null

      // 2) Dispara a varredura do projeto UMA vez por envio (quem marca completed_at primeiro é quem dispara).
      //    Se a chamada falhar, solta a marca para uma próxima chamada tentar de novo; o cron do drive-watch cobre o resto.
      if (WEBHOOK_SECRET) {
        const { data: reivindicado } = await db.from('plugin_video_uploads')
          .update({ completed_at: new Date().toISOString() }).eq('id', upload.id).is('completed_at', null).select('id')
        if (reivindicado?.length) {
          let ok = false
          try {
            const r = await fetch(DRIVE_WATCH_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-drive-secret': WEBHOOK_SECRET },
              body: JSON.stringify({ action: 'scan', project_id: upload.project_id }),
              signal: AbortSignal.timeout(45_000),
            })
            ok = r.ok
            if (!ok) console.error('plugin-video-upload-complete: drive-watch', r.status)
          } catch (_) { console.error('plugin-video-upload-complete: drive-watch sem resposta') }
          if (!ok) await db.from('plugin_video_uploads').update({ completed_at: null }).eq('id', upload.id)
        }
      }

      // 3) A versão já foi registrada? Pelo id do arquivo no Drive; sem id, pelo nome final (criada depois do início do envio).
      let q = db.from('video_versions').select(COLUNAS_DA_VERSAO).eq('project_id', upload.project_id)
      q = driveFileId
        ? q.eq('drive_file_id', driveFileId)
        : q.eq('file_name', upload.file_name_final).gte('created_at', desdeDoUpload(upload.created_at))
      const { data: achadas } = await q.order('created_at', { ascending: false }).limit(1)
      versaoAchada = achadas?.[0] ?? null
    }

    if (!versaoAchada) {
      // Guarda a nota para o primeiro complete que achar a versão.
      if (pedido.nota && pedido.nota !== upload.nota) {
        await db.from('plugin_video_uploads').update({ nota: pedido.nota }).eq('id', upload.id).is('nota_gravada_at', null)
      }
      return json({ status: estadoDoComplete({ completo: true, versao: null }) })
    }

    // Registrada: marca o envio e grava a nota uma única vez (atomicamente, no banco).
    if (upload.version_id !== versaoAchada.id) {
      await db.from('plugin_video_uploads').update({ version_id: versaoAchada.id }).eq('id', upload.id)
    }
    if (!upload.nota_gravada_at && (pedido.nota || upload.nota)) {
      const { error: eNota } = await db.rpc('plugin_upload_gravar_nota', {
        p_upload_id: upload.id, p_version_id: versaoAchada.id, p_nota: pedido.nota,
      })
      if (eNota) {
        console.error('plugin-video-upload-complete: nota', eNota.code)
        return erro('erro_interno', 500)   // a versão existe; chamar de novo repete só a nota (idempotente)
      }
    }
    return json({ status: STATUS_DO_UPLOAD.REGISTRADA, version: versaoParaOPlugin(versaoAchada) })
  } catch (e) {
    console.error('plugin-video-upload-complete: erro', (e as Error)?.name)
    return erro('erro_interno', 500)
  }
})
