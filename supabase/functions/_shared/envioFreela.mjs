// Regras PURAS do envio de vídeo pelo freela (sem Deno, rede nem banco), para o teste rodar no Node.
// Quem usa: drive-upload, review-scan e drive-watch.
//
// A regra de PERMISSÃO (quem pode enviar em qual tarefa) mora no banco: freela_envio_permitido().
// Aqui ficam só a validação do pedido, as propriedades que viajam no arquivo do Drive e o aviso.

const EXTENSAO_DE_VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const ehUuid = (v) => typeof v === 'string' && UUID.test(v)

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
  return { ok: true, modo, nome, mime: mimeDeVideoSeguro(mime), tamanho: Math.floor(bytes) }
}

/** "Maria Souza (freela)": não bate com nenhum app_users, então o revisor_fixo_ciclo não o torna responsável. */
export const rotuloDoFreela = (nome) => `${String(nome ?? '').trim() || 'Freela'} (freela)`

/** Propriedades gravadas NO ARQUIVO do Drive; o drive-watch lê na hora de registrar o vídeo. */
export function propriedadesDoArquivo({ taskId, uploader, ehFreela }) {
  return {
    ...(uploader ? { app_uploader: uploader } : {}),
    ...(taskId ? { app_task_id: taskId } : {}),
    ...(ehFreela ? { app_freela: '1' } : {}),
  }
}

/** O que o freela vê quando o scan acha problema: nada de detalhe interno (pasta, id, mensagem do Drive). */
export const PROBLEMA_GENERICO_PARA_FREELA = 'O vídeo subiu, mas não foi possível registrá-lo agora. Ele deve aparecer em até 3 minutos. Não envie de novo.'

export function respostaDoScanParaFreela(corpo) {
  const problemas = Array.isArray(corpo?.problemas) ? corpo.problemas : []
  return {
    ok: corpo?.ok === true,
    found: Number(corpo?.found ?? 0),
    problemas: problemas.length ? [{ codigo: 'indisponivel', mensagem: PROBLEMA_GENERICO_PARA_FREELA }] : [],
  }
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
    body: `${arquivo || 'Um vídeo'} de ${uploader || 'um freela'} entrou em ${projeto || 'um projeto'}${tarefa ? ` · ${tarefa}` : ''}.`,
    link: `/producao/projetos?projectId=${projectId}${taskId ? `&taskId=${taskId}` : ''}`,
    data: { video_version_id: versionId, project_id: projectId, task_id: taskId },
  }
}
