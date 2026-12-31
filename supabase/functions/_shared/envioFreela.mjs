// Regras PURAS do envio de vídeo pelo freela (sem Deno, rede nem banco), para o teste rodar no Node.
// Quem usa: drive-upload, review-scan e drive-watch.
//
// A regra de PERMISSÃO (quem pode enviar em qual tarefa) mora no banco: freela_envio_permitido().
// Exceção: o envio SEM tarefa (projeto inteiro) é decidido aqui, em podeEnviarSemTarefa().
// Aqui ficam também a validação do pedido, as propriedades que viajam no arquivo do Drive e o aviso.

const EXTENSAO_DE_VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Tamanho máximo de um arquivo enviado pelo freela: 10 GB (a tela confere antes; o servidor decide). */
export const LIMITE_DE_TAMANHO_BYTES = 10 * 1024 * 1024 * 1024

/**
 * Status da tarefa em que o envio do freela já não vale (entrega feita ou em análise). É a MESMA lista da função do banco
 * freela_status_fecha_envio (um teste compara as duas).
 */
export const STATUS_QUE_FECHAM_ENVIO = ['concluido', 'entregue', 'revisao_cliente', 'aprov_interna']

/**
 * Filtro PostgREST das tarefas que AINDA podem ir para revisão interna quando o vídeo do freela é registrado:
 * status nulo ou fora da lista acima. Vai direto no UPDATE, então a checagem e a troca são uma só operação
 * (o status pode mudar entre o envio e o registro do vídeo).
 */
export const filtroDeTarefaAindaAberta = () => `status.is.null,status.not.in.(${STATUS_QUE_FECHAM_ENVIO.join(',')})`

/**
 * O endereço de upload que o navegador devolve ao probe tem de ser do Google: https, sem usuário/senha,
 * e o host exatamente googleapis.com ou um subdomínio dele (www.googleapis.com, upload.googleapis.com...).
 * "xgoogleapis.com", "googleapis.com.evil.com" e "evil.com/googleapis.com/" não passam.
 */
export function urlDeUploadDoGoogleEhValida(valor) {
  let u
  try { u = new URL(String(valor ?? '')) } catch (_) { return false }
  if (u.protocol !== 'https:' || u.username || u.password) return false
  if (u.port && u.port !== '443') return false
  const host = u.hostname.toLowerCase()
  return host === 'googleapis.com' || host.endsWith('.googleapis.com')
}

export const ehUuid = (v) => typeof v === 'string' && UUID.test(v)

/**
 * Envio de vídeo SEM tarefa (para o projeto). Espelha freela_envio_permitido (migration 2026121500) para o caso
 * "acesso ao PROJETO INTEIRO, sem tarefa": o que o banco confere por tarefa vira conferência do projeto.
 * Decide só em cima dos objetos já lidos (quem chama os busca com o service role) e FECHA POR PADRÃO:
 *   perfil   { status, role }                       ativo e freela
 *   projeto  { status, drive_folder_id } | null     ativo e com pasta no Drive
 *   acesso   { task_id, ativo, valido_ate, ver_videos, ver_tarefas } | null
 *            linha de projeto inteiro (task_id nulo), ativa, não vencida, com vídeos E tarefas liberados.
 * Acesso só por tarefa (task_id preenchido) NUNCA vale aqui.
 */
export function podeEnviarSemTarefa({ perfil, projeto, acesso, agora = Date.now() } = {}) {
  if (!perfil || perfil.status !== 'ativo' || perfil.role !== 'freela') return false
  if (!projeto || projeto.status !== 'ativo' || !projeto.drive_folder_id) return false
  if (!acesso || acesso.task_id != null) return false
  if (acesso.ativo !== true) return false
  if (acesso.valido_ate != null) {
    const vence = Date.parse(acesso.valido_ate)
    // Data ilegível conta como vencida (fecha por padrão).
    if (!Number.isFinite(vence) || vence <= agora) return false
  }
  return acesso.ver_videos === true && acesso.ver_tarefas === true
}

/** O que o freela pode pedir ao drive-upload: abrir a sessão (init) e conferir se chegou inteiro (probe). */
export const MODOS_DO_FREELA = ['init', 'probe']

/** Tira barras e caracteres de controle e limita a 200 caracteres (o nome vai para o Drive e para o banco). */
export function nomeSeguroDoArquivo(nome) {
  const limpo = String(nome ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]+/g, '_')
    .trim()
  if (limpo.length <= 200) return limpo
  // Mantém a extensão ao cortar.
  const ext = /\.[A-Za-z0-9]{1,5}$/.exec(limpo)?.[0] ?? ''
  return limpo.slice(0, 200 - ext.length) + ext
}

export const arquivoEhVideo = (nome, mime) =>
  /^video\//i.test(String(mime ?? '')) || EXTENSAO_DE_VIDEO.test(String(nome ?? ''))

/** Só aceita um tipo de vídeo bem formado (vai num cabeçalho HTTP); o resto vira mp4. */
export const mimeDeVideoSeguro = (mime) =>
  /^video\/[A-Za-z0-9.+-]{1,60}$/.test(String(mime ?? '')) ? String(mime) : 'video/mp4'

/**
 * Valida o pedido do FREELA ao drive-upload. Não decide permissão (isso é do banco), só o formato.
 *   { ok: false, status, error }  ou  { ok: true, modo, nome, mime }
 */
export function validarPedidoDoFreela({ modo, nomeArquivo, mime, tamanho }) {
  if (!MODOS_DO_FREELA.includes(modo)) return { ok: false, status: 403, error: 'sem_permissao' }
  if (modo === 'probe') return { ok: true, modo }
  const nome = nomeSeguroDoArquivo(nomeArquivo)
  if (!nome || !arquivoEhVideo(nome, mime)) return { ok: false, status: 400, error: 'arquivo_nao_e_video' }
  const bytes = Number(tamanho)
  if (!Number.isFinite(bytes) || bytes <= 0) return { ok: false, status: 400, error: 'tamanho_invalido' }
  if (bytes > LIMITE_DE_TAMANHO_BYTES) return { ok: false, status: 413, error: 'arquivo_grande_demais' }
  return { ok: true, modo, nome, mime: mimeDeVideoSeguro(mime), tamanho: Math.floor(bytes) }
}

/** "Maria Souza (freela)": não bate com nenhum app_users, então o revisor_fixo_ciclo não o torna responsável. */
export const rotuloDoFreela = (nome) => `${String(nome ?? '').trim() || 'Freela'} (freela)`

/** Propriedades gravadas NO ARQUIVO do Drive; o drive-watch lê na hora de registrar o vídeo. */
export function propriedadesDoArquivo({ taskId, uploader, uploaderId, ehFreela }) {
  return {
    ...(uploader ? { app_uploader: uploader } : {}),
    // Id do app_users de quem enviou (o texto de app_uploader é só para a tela). Só vai se for um uuid.
    ...(ehUuid(uploaderId) ? { app_uploader_id: uploaderId } : {}),
    ...(taskId ? { app_task_id: taskId } : {}),
    ...(ehFreela ? { app_freela: '1' } : {}),
  }
}

/** app_uploader_id lido do arquivo do Drive: só um uuid bem formado, senão null. */
export const idDoUploader = (properties) => (ehUuid(properties?.app_uploader_id) ? properties.app_uploader_id : null)

/** O que o freela vê quando o scan acha problema: nada de detalhe interno (pasta, id, mensagem do Drive). */
export const PROBLEMA_GENERICO_PARA_FREELA = 'O vídeo subiu, mas não foi possível registrá-lo agora. Ele deve aparecer em até 3 minutos. Não envie de novo.'

export function respostaDoScanParaFreela(corpo, jaRegistrados = 0) {
  const problemas = Array.isArray(corpo?.problemas) ? corpo.problemas : []
  const ja = Math.max(0, Math.floor(Number(jaRegistrados) || 0))
  return {
    ok: corpo?.ok === true,
    found: Number(corpo?.found ?? 0),
    problemas: problemas.length ? [{ codigo: 'indisponivel', mensagem: PROBLEMA_GENERICO_PARA_FREELA }] : [],
    // Só quando houver: o drive-watch (a cada poucos minutos) pode ter registrado o vídeo antes deste scan, e aí
    // found = 0 NÃO quer dizer que o vídeo ainda vai aparecer.
    ...(ja > 0 ? { ja_registrados: ja } : {}),
  }
}

/** Nomes que o navegador diz ter enviado: no máximo 20, só texto, já com o nome limpo. */
export function nomesDoPedidoDeScan(arquivos) {
  if (!Array.isArray(arquivos)) return []
  return arquivos.filter(n => typeof n === 'string').slice(0, 20).map(nomeSeguroDoArquivo).filter(Boolean)
}

/**
 * "Desde quando" procurar o vídeo já registrado: o início do envio menos 10 minutos de folga (relógio do aparelho
 * pode estar adiantado). Valor ruim, no futuro ou com mais de 6 horas vira null: sem busca, a tela cai no aviso de sempre.
 */
export function desdeDoPedidoDeScan(valor, agora = Date.now()) {
  const t = typeof valor === 'string' ? Date.parse(valor) : NaN
  if (!Number.isFinite(t) || t > agora + 5 * 60 * 1000 || t < agora - 6 * 60 * 60 * 1000) return null
  return new Date(t - 10 * 60 * 1000).toISOString()
}

/**
 * Quem recebe "Freela enviou um vídeo": admin e produção ativos, mais os membros do projeto,
 * menos quem já recebeu o aviso padrão de vídeo novo (trg_notify_video_novo) deste vídeo.
 * Freela nunca recebe.
 */
export function escolherDestinatarios({ usuarios, membrosIds = [], jaAvisados = [] }) {
  const membros = new Set(membrosIds)
  const avisados = new Set(jaAvisados)
  const vistos = new Set()
  const ids = []
  for (const u of usuarios ?? []) {
    if (!u?.id || u.status !== 'ativo' || u.role === 'freela') continue
    const doTime = u.role === 'admin' || u.role === 'producao'
    if (!doTime && !membros.has(u.id)) continue
    if (avisados.has(u.id) || vistos.has(u.id)) continue
    vistos.add(u.id)
    ids.push(u.id)
  }
  return ids
}

/** Campos da notificação (a mesma para todos os destinatários). */
export function montarAvisoDoVideoDoFreela({ arquivo, uploader, projeto, tarefa, versionId, projectId, taskId }) {
  return {
    event_type: 'video_freela',
    category: 'producao',
    priority: 'normal',
    title: 'Freela enviou um vídeo 📤',
    body: `${arquivo || 'Um vídeo'} de ${uploader || 'um freela'} entrou em ${projeto || 'um projeto'}${tarefa ? ` · ${tarefa}` : ''}.${taskId ? '' : ' · sem tarefa escolhida — confira o vínculo na Revisão de Vídeos'}`,
    link: `/producao/projetos?projectId=${projectId}${taskId ? `&taskId=${taskId}` : ''}`,
    data: { video_version_id: versionId, project_id: projectId, task_id: taskId },
  }
}
