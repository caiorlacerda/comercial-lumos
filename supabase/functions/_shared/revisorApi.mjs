// Regras e ações da Edge Function revisor-api (bot Revisor • Qualidade).
//
// Módulo sem dependências, com o cliente do banco vindo de fora: dá para testar com `node --test`.
// O `db` que chega aqui usa service_role, então TODA restrição do bot está neste arquivo e na checagem de login
// da função. Não há ação de exclusão, de orçamento, custo, contrato ou financeiro, e nenhuma resposta devolve o
// token de um link de revisão.

export const ACOES = [
  'listar_fila', 'ler_video', 'ler_comentarios', 'comentar',
  'mudar_status_video', 'ligar_download', 'atualizar_revisao',
]

export const NOME_DO_BOT = 'Revisor • Qualidade'

/** O bot só tira o vídeo da revisão interna, para ajuste ou para o cliente. */
export const ORIGEM_DO_STATUS = 'EM_REVISAO_INTERNA'
export const DESTINOS_DO_STATUS = ['ALTERACOES_INTERNAS', 'EM_REVISAO_CLIENTE']

/** 'cancelado' e 'pendente' são escritos só pelo banco. */
export const SITUACOES_DO_BOT = ['em_analise', 'com_duvida', 'com_ajuste', 'liberado']

const MAX_TEXTO = 5000
const MAX_COM_QUEM = 200
const MAX_JSON = 200_000
const MAX_CONTADOR = 100_000
const MAX_TIMECODE = 2_000_000_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Só o bot, ativo. Admin também não: a API existe para o login dele. */
export function podeUsarApi(perfil) {
  return !!perfil && perfil.status === 'ativo' && String(perfil.role) === 'revisor'
}

export function transicaoPermitida(de, para) {
  return de === ORIGEM_DO_STATUS && DESTINOS_DO_STATUS.includes(para)
}

/** Mesma coisa que atualizacaoDeEtapa de src/lib/reviewTransition.ts (a decisão antiga do cliente sai junto). */
export function atualizacaoDeEtapa(proximo, agora = new Date()) {
  return {
    status: proximo,
    updated_at: agora.toISOString(),
    client_decision: null,
    client_decided_by: null,
    client_decided_at: null,
  }
}

const recusa = (erro, campo) => ({ ok: false, erro, ...(campo ? { campo } : {}) })
const inteiro = (v, max) => Number.isInteger(v) && v >= 0 && v <= max
const textoDe = (v, max) => (typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= max ? v.trim() : null)

/** Confere o corpo do pedido e devolve só os campos que a ação usa. */
export function validarPedido(corpo) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return recusa('pedido_invalido')
  const { acao } = corpo
  if (!ACOES.includes(acao)) return recusa('acao_desconhecida')

  if (acao === 'listar_fila') {
    return { ok: true, acao, dados: { incluirEmAnalise: corpo.incluir_em_analise === true } }
  }

  if (typeof corpo.video_version_id !== 'string' || !UUID.test(corpo.video_version_id)) {
    return recusa('campo_invalido', 'video_version_id')
  }
  const dados = { videoId: corpo.video_version_id }

  if (acao === 'comentar') {
    const texto = textoDe(corpo.body, MAX_TEXTO)
    if (!texto) return recusa('campo_invalido', 'body')
    dados.body = texto
    if (corpo.responder !== undefined && corpo.responder !== null) {
      if (typeof corpo.responder !== 'string' || !UUID.test(corpo.responder)) return recusa('campo_invalido', 'responder')
      dados.responder = corpo.responder
    } else {
      if (!inteiro(corpo.timecode_ms, MAX_TIMECODE)) return recusa('campo_invalido', 'timecode_ms')
      dados.timecodeMs = corpo.timecode_ms
    }
  }

  if (acao === 'mudar_status_video') {
    if (!DESTINOS_DO_STATUS.includes(corpo.status)) return recusa('status_nao_permitido')
    dados.status = corpo.status
  }

  if (acao === 'atualizar_revisao') {
    const mudancas = {}
    if (corpo.situacao !== undefined) {
      if (!SITUACOES_DO_BOT.includes(corpo.situacao)) return recusa('situacao_nao_permitida')
      mudancas.situacao = corpo.situacao
    }
    for (const campo of ['blocos', 'medidas']) {
      const v = corpo[campo]
      if (v === undefined) continue
      if (v !== null && (typeof v !== 'object' || JSON.stringify(v).length > MAX_JSON)) return recusa('campo_invalido', campo)
      mudancas[campo] = v
    }
    for (const campo of ['apontamentos', 'alarmes_falsos']) {
      if (corpo[campo] === undefined) continue
      if (!inteiro(corpo[campo], MAX_CONTADOR)) return recusa('campo_invalido', campo)
      mudancas[campo] = corpo[campo]
    }
    for (const [campo, max] of [['com_quem', MAX_COM_QUEM], ['observacao', MAX_TEXTO]]) {
      const v = corpo[campo]
      if (v === undefined) continue
      if (v !== null && (typeof v !== 'string' || v.length > max)) return recusa('campo_invalido', campo)
      mudancas[campo] = v
    }
    if (!Object.keys(mudancas).length) return recusa('nada_para_atualizar')
    dados.mudancas = mudancas
  }

  return { ok: true, acao, dados }
}

/**
 * Decide o que gravar numa linha da fila.
 *  - já em análise e o bot pede em_analise: não muda nada (para ele não começar de novo);
 *  - cancelada: a situação não muda mais (quem cancelou foi a chegada de uma versão nova);
 *  - com_duvida ainda não terminou: concluido_em fica vazio.
 */
export function planejarRevisao(linha, mudancas, agora = new Date()) {
  const { situacao } = mudancas
  if (situacao === 'em_analise' && linha.situacao === 'em_analise') return { tipo: 'ja_em_analise' }
  if (situacao && linha.situacao === 'cancelado') return { tipo: 'recusar', erro: 'revisao_cancelada' }

  const patch = { ...mudancas }
  if (situacao === 'em_analise') {
    if (!linha.iniciado_em) patch.iniciado_em = agora.toISOString()
    patch.concluido_em = null
  } else if (situacao === 'com_duvida') {
    patch.concluido_em = null
  } else if (situacao === 'com_ajuste' || situacao === 'liberado') {
    patch.concluido_em = agora.toISOString()
  }
  return { tipo: 'atualizar', patch }
}

/**
 * Mesma regra de obterOuCriarLink (src/lib/linkDoCliente.ts): usa o link ativo do grupo ou cria um; 23505 quer
 * dizer que outra sessão criou no meio. Devolve só se há link: o token não sai daqui.
 */
export async function garantirLinkDoCliente(db, video, quem) {
  const grupo = video.group_id || video.id
  const buscar = () => db.from('review_links').select('id').eq('group_id', grupo).eq('active', true).limit(1)

  const antes = await buscar()
  if (antes.data?.[0]) return true
  if (antes.error) return false

  const { error } = await db.from('review_links')
    .insert([{ video_version_id: video.id, group_id: grupo, created_by: quem ?? null }])
    .select('id').single()
  if (!error) return true
  if (error.code === '23505') return !!(await buscar()).data?.[0]
  return false
}

// ── Ações ─────────────────────────────────────────────────────────────────────

const COLUNAS_VIDEO = 'id, project_id, task_id, group_id, versao, file_name, status, drive_file_id, drive_web_link, ' +
  'proxy_file_id, stream_uid, stream_status, stream_hls, width, height, duration_ms, size_bytes, mime_type, fps, ' +
  'uploaded_by, uploaded_at, created_at, updated_at, client_decision'
const COLUNAS_REVISAO = 'id, video_version_id, situacao, recebido_em, iniciado_em, concluido_em, avisado_em, ' +
  'tentativas, blocos, medidas, apontamentos, alarmes_falsos, com_quem, observacao'

/** Erro do banco: a função registra só o código e responde 500. */
export class ErroDoBanco extends Error {
  constructor(onde, causa) {
    super(`revisor-api: erro no banco (${onde})`)
    this.onde = onde
    this.codigo = causa?.code ?? ''
  }
}

function conferido({ data, error }, onde) {
  if (error) throw new ErroDoBanco(onde, error)
  return data
}

const resposta = (status, corpo) => ({ status, corpo })
const naoAchou = (erro) => resposta(404, { error: erro })

const buscarVideo = async (db, id, colunas) =>
  conferido(await db.from('video_versions').select(colunas).eq('id', id).maybeSingle(), 'video')

const buscarRevisao = async (db, videoId) =>
  conferido(await db.from('video_revisoes').select(COLUNAS_REVISAO).eq('video_version_id', videoId).maybeSingle(), 'revisao')

async function listarFila(db, { incluirEmAnalise }) {
  const revisoes = conferido(await db.from('video_revisoes')
    .select(`${COLUNAS_REVISAO}, video:video_versions(id, project_id, task_id, group_id, versao, file_name, status, duration_ms, fps, projeto:projects(id, name))`)
    .in('situacao', incluirEmAnalise ? ['pendente', 'em_analise'] : ['pendente'])
    .order('recebido_em', { ascending: true })
    .limit(100), 'fila')
  return resposta(200, { revisoes })
}

async function lerVideo(db, { videoId }) {
  const video = await buscarVideo(db, videoId,
    `${COLUNAS_VIDEO}, projeto:projects(id, name), tarefa:project_tasks(id, titulo, descricao, status)`)
  if (!video) return naoAchou('video_nao_encontrado')
  const versoes = conferido(await db.from('video_versions').select(COLUNAS_VIDEO)
    .eq('group_id', video.group_id).order('versao', { ascending: true }), 'versoes')
  return resposta(200, { video, versoes, revisao: await buscarRevisao(db, videoId) })
}

async function lerComentarios(db, { videoId }) {
  if (!await buscarVideo(db, videoId, 'id')) return naoAchou('video_nao_encontrado')
  const comentarios = conferido(await db.from('review_comments')
    .select('id, video_version_id, author_name, author_tipo, is_team, author_user_id, timecode_ms, body, resolved, ' +
      'created_at, edited_at, review_annotations(id, type, data), ' +
      'review_comment_replies(id, author_name, author_tipo, is_team, author_user_id, body, created_at)')
    .eq('video_version_id', videoId)
    .order('timecode_ms', { ascending: true })
    .order('created_at', { ascending: true }), 'comentarios')
  return resposta(200, { comentarios })
}

async function comentar(db, { videoId, body, timecodeMs, responder }, bot) {
  if (!await buscarVideo(db, videoId, 'id')) return naoAchou('video_nao_encontrado')
  // is_team = true: comentário da equipe nunca aparece no link do cliente.
  const autoria = { author_name: NOME_DO_BOT, author_user_id: bot.id, author_tipo: 'equipe', is_team: true, body }

  if (responder) {
    const alvo = conferido(await db.from('review_comments').select('id')
      .eq('id', responder).eq('video_version_id', videoId).maybeSingle(), 'comentario')
    if (!alvo) return naoAchou('comentario_nao_encontrado')
    const nova = conferido(await db.from('review_comment_replies')
      .insert({ ...autoria, comment_id: responder }).select('id').single(), 'resposta')
    return resposta(200, { ok: true, resposta_id: nova.id })
  }

  const novo = conferido(await db.from('review_comments')
    .insert({ ...autoria, video_version_id: videoId, timecode_ms: timecodeMs }).select('id').single(), 'novo_comentario')
  return resposta(200, { ok: true, comentario_id: novo.id })
}

async function mudarStatus(db, { videoId, status }, bot, agora) {
  const video = await buscarVideo(db, videoId, 'id, group_id, task_id, status, versao')
  if (!video) return naoAchou('video_nao_encontrado')
  if (!transicaoPermitida(video.status, status)) {
    return resposta(409, { error: 'status_de_origem_nao_permitido', status_atual: video.status })
  }
  // Se já entrou versão nova, mover a antiga mandaria um corte superado para o cliente.
  const novas = conferido(await db.from('video_versions').select('id')
    .eq('group_id', video.group_id).gt('versao', video.versao).limit(1), 'versoes_novas')
  if (novas.length) return resposta(409, { error: 'versao_substituida' })

  // O filtro pela origem impede passar por cima de quem mudou a etapa nesse meio-tempo.
  const mudou = conferido(await db.from('video_versions').update(atualizacaoDeEtapa(status, agora))
    .eq('id', videoId).eq('status', ORIGEM_DO_STATUS).select('id'), 'mudar_status')
  if (!mudou.length) return resposta(409, { error: 'status_mudou_no_meio' })

  const avisos = []
  if (video.task_id) {
    const { error } = await db.rpc('sincronizar_status_tarefa', { p_task_id: video.task_id })
    if (error) avisos.push('tarefa_nao_sincronizada')
  }
  if (status === 'EM_REVISAO_CLIENTE' && !await garantirLinkDoCliente(db, video, bot.id)) {
    avisos.push('link_do_cliente_nao_criado')
  }
  return resposta(200, { ok: true, status, avisos })
}

async function ligarDownload(db, { videoId }) {
  const video = await buscarVideo(db, videoId, 'id, group_id')
  if (!video) return naoAchou('video_nao_encontrado')
  // Como toggleLinkFlag: o grupo inteiro, só links ativos. Aqui só liga.
  const links = conferido(await db.from('review_links').update({ allow_download: true })
    .eq('group_id', video.group_id).eq('active', true).select('id'), 'download')
  if (!links.length) return naoAchou('sem_link_ativo')
  return resposta(200, { ok: true, links: links.length })
}

async function atualizarRevisao(db, { videoId, mudancas }, _bot, agora) {
  const linha = await buscarRevisao(db, videoId)
  if (!linha) return naoAchou('revisao_nao_encontrada')

  const plano = planejarRevisao(linha, mudancas, agora)
  if (plano.tipo === 'ja_em_analise') return resposta(200, { ok: true, resultado: 'ja_em_analise', revisao: linha })
  if (plano.tipo === 'recusar') return resposta(409, { error: plano.erro })

  // Só grava se a situação ainda for a que foi lida: dois avisos ao mesmo tempo não começam duas análises.
  const gravadas = conferido(await db.from('video_revisoes').update(plano.patch)
    .eq('id', linha.id).eq('situacao', linha.situacao).select(COLUNAS_REVISAO), 'atualizar')
  if (gravadas.length) return resposta(200, { ok: true, resultado: 'atualizada', revisao: gravadas[0] })

  const atual = await buscarRevisao(db, videoId)
  if (mudancas.situacao === 'em_analise' && atual?.situacao === 'em_analise') {
    return resposta(200, { ok: true, resultado: 'ja_em_analise', revisao: atual })
  }
  return resposta(409, { error: 'revisao_mudou_no_meio' })
}

const EXECUTORES = {
  listar_fila: listarFila,
  ler_video: lerVideo,
  ler_comentarios: lerComentarios,
  comentar,
  mudar_status_video: mudarStatus,
  ligar_download: ligarDownload,
  atualizar_revisao: atualizarRevisao,
}

/** Executa um pedido já validado, em nome do bot já conferido. */
export function executarAcao(db, { acao, dados }, bot, agora = new Date()) {
  return EXECUTORES[acao](db, dados, bot, agora)
}
