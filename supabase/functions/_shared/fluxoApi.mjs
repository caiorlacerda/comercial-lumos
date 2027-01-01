// Regras e ações da Edge Function fluxo-api (bots Vitru, Shopee, Criação, Pós-produção e Produção).
//
// Módulo sem dependências, com o cliente do banco vindo de fora: dá para testar com `node --test`.
// O `db` usa service_role, então TODA restrição dos bots está aqui e na checagem de login da função.
//
// O que não existe de propósito: apagar, orçamento, custo, contrato, financeiro, prazo do cliente, concluir tarefa,
// mandar para o cliente, mudar a data de diária e escalar freela (entrar na escala gera cobrança no banco).
// O que uma pessoa escreveu não é substituído: o bot só preenche o que está vazio ou acrescenta.

export const BOTS = {
  vitru: 'Vitru • Conta',
  shopee: 'Shopee • Conta',
  criacao: 'Criação • Roteiro',
  pos: 'Pós-produção',
  producao: 'Produção',
}
/** Estes só enxergam os projetos dos clientes ligados a eles em fluxo_contas. */
export const BOTS_DE_CONTA = ['vitru', 'shopee']

export const LEITURAS = [
  'minhas_pendencias', 'listar_projetos', 'ler_projeto', 'listar_tarefas', 'ler_tarefa', 'listar_pessoas',
  'listar_roteiros', 'listar_diarias', 'ler_ordem_do_dia',
]
export const ESCRITAS = ['criar_tarefa', 'editar_tarefa', 'mover_tarefa', 'comentar_tarefa']
export const ESCRITAS_DA_PRODUCAO = ['editar_diaria', 'escalar_pessoa', 'criar_ordem_do_dia', 'editar_ordem_do_dia']

/** Etapas para onde o bot move. 'revisao_cliente' e 'concluido' são decisão de gente. */
export const ETAPAS_DO_BOT = ['na_fila', 'roteiro', 'captacao', 'em_progresso', 'revisao_interna', 'alteracoes', 'pausado']
export const LIMITE_DE_GRAVACOES_POR_HORA = 60

const PRIORIDADES = ['baixa', 'media', 'alta']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/

export const acaoPermitida = (bot, acao) =>
  Object.hasOwn(BOTS, bot) &&
  (LEITURAS.includes(acao) || ESCRITAS.includes(acao) || (bot === 'producao' && ESCRITAS_DA_PRODUCAO.includes(acao)))

export const ehEscrita = (acao) => ESCRITAS.includes(acao) || ESCRITAS_DA_PRODUCAO.includes(acao)

/** Login ativo, de papel de bot, e vinculado ao bot esperado. Sem vínculo, não entra. */
export const loginDeBot = (perfil, vinculo, aceitos) =>
  !!perfil && perfil.status === 'ativo' && String(perfil.role) === 'revisor' && !!vinculo && aceitos.includes(vinculo.bot)

// ── Validação ─────────────────────────────────────────────────────────────────

class Recusa extends Error {
  constructor(erro, campo) { super(erro); this.erro = erro; this.campo = campo }
}
const invalido = (campo) => { throw new Recusa('campo_invalido', campo) }

const uuid = (c, campo) => (typeof c[campo] === 'string' && UUID.test(c[campo]) ? c[campo] : invalido(campo))
const texto = (c, campo, max) => {
  const v = c[campo]
  return typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : invalido(campo)
}
const data = (c, campo) => {
  const v = c[campo]
  if (typeof v !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(v)) return invalido(campo)
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : invalido(campo)
}
const hora = (c, campo) => (typeof c[campo] === 'string' && HORA.test(c[campo]) ? c[campo] : invalido(campo))
const umDe = (lista) => (c, campo) => (lista.includes(c[campo]) ? c[campo] : invalido(campo))
const ate = (max) => (c, campo) => texto(c, campo, max)

/** Lê só os campos que vieram. Campo desconhecido é erro: o bot precisa saber que ele não teve efeito. */
function opcionais(corpo, leitores) {
  const saida = {}
  for (const [campo, ler] of Object.entries(leitores)) if (corpo[campo] !== undefined) saida[campo] = ler(corpo, campo)
  return saida
}
function soConhece(corpo, campos) {
  for (const k of Object.keys(corpo)) if (k !== 'acao' && !campos.includes(k)) throw new Recusa('campo_desconhecido', k)
}
function lista(corpo, campo, leitores, obrigatorio) {
  const v = corpo[campo]
  if (!Array.isArray(v) || !v.length || v.length > 40) return invalido(campo)
  return v.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return invalido(campo)
    for (const k of Object.keys(item)) if (!leitores[k]) throw new Recusa('campo_desconhecido', `${campo}.${k}`)
    const lido = opcionais(item, leitores)
    if (!lido[obrigatorio]) return invalido(`${campo}.${obrigatorio}`)
    return lido
  })
}

const CAMPOS_DA_TAREFA = {
  titulo: ate(200), descricao: ate(8000), prioridade: umDe(PRIORIDADES), data_inicio: data, data_fim: data, responsavel_id: uuid,
}
const CAMPOS_DA_DIARIA = { hora_inicio: hora, hora_fim: hora, local: ate(300), descricao: ate(4000) }
const MOMENTO = { inicio: hora, fim: hora, descricao: ate(500), responsavel: ate(120), locacao: ate(200) }
const PESSOA_DA_ORDEM = { nome: ate(120), funcao: ate(120) }

const VALIDADORES = {
  minhas_pendencias: (c) => { soConhece(c, []); return {} },
  listar_projetos: (c) => { soConhece(c, []); return {} },
  listar_pessoas: (c) => { soConhece(c, []); return {} },
  ler_projeto: (c) => { soConhece(c, ['project_id']); return { project_id: uuid(c, 'project_id') } },
  listar_tarefas: (c) => {
    soConhece(c, ['project_id', 'incluir_concluidas'])
    return { project_id: uuid(c, 'project_id'), incluir_concluidas: c.incluir_concluidas === true }
  },
  listar_roteiros: (c) => { soConhece(c, ['project_id']); return { project_id: uuid(c, 'project_id') } },
  ler_tarefa: (c) => { soConhece(c, ['task_id']); return { task_id: uuid(c, 'task_id') } },
  listar_diarias: (c) => {
    soConhece(c, ['project_id', 'de', 'ate'])
    return opcionais(c, { project_id: uuid, de: data, ate: data })
  },
  ler_ordem_do_dia: (c) => { soConhece(c, ['diaria_id']); return { diaria_id: uuid(c, 'diaria_id') } },
  criar_tarefa: (c) => {
    soConhece(c, ['project_id', ...Object.keys(CAMPOS_DA_TAREFA)])
    return { project_id: uuid(c, 'project_id'), ...opcionais(c, CAMPOS_DA_TAREFA), titulo: texto(c, 'titulo', 200) }
  },
  editar_tarefa: (c) => {
    soConhece(c, ['task_id', ...Object.keys(CAMPOS_DA_TAREFA)])
    const mudancas = opcionais(c, CAMPOS_DA_TAREFA)
    if (!Object.keys(mudancas).length) throw new Recusa('nada_para_atualizar')
    return { task_id: uuid(c, 'task_id'), mudancas }
  },
  mover_tarefa: (c) => {
    soConhece(c, ['task_id', 'status'])
    if (!ETAPAS_DO_BOT.includes(c.status)) throw new Recusa('etapa_nao_permitida')
    return { task_id: uuid(c, 'task_id'), status: c.status }
  },
  comentar_tarefa: (c) => { soConhece(c, ['task_id', 'texto']); return { task_id: uuid(c, 'task_id'), texto: texto(c, 'texto', 5000) } },
  editar_diaria: (c) => {
    soConhece(c, ['diaria_id', ...Object.keys(CAMPOS_DA_DIARIA)])
    const mudancas = opcionais(c, CAMPOS_DA_DIARIA)
    if (!Object.keys(mudancas).length) throw new Recusa('nada_para_atualizar')
    return { diaria_id: uuid(c, 'diaria_id'), mudancas }
  },
  escalar_pessoa: (c) => {
    soConhece(c, ['diaria_id', 'user_id', 'funcao'])
    return { diaria_id: uuid(c, 'diaria_id'), user_id: uuid(c, 'user_id'), ...opcionais(c, { funcao: ate(120) }) }
  },
  criar_ordem_do_dia: (c) => { soConhece(c, ['diaria_id']); return { diaria_id: uuid(c, 'diaria_id') } },
  editar_ordem_do_dia: (c) => {
    soConhece(c, ['diaria_id', 'clima', 'hora_inicio', 'hora_fim', 'acrescentar_plano', 'acrescentar_equipe'])
    const d = { diaria_id: uuid(c, 'diaria_id'), mudancas: opcionais(c, { clima: ate(300), hora_inicio: hora, hora_fim: hora }) }
    if (c.acrescentar_plano !== undefined) d.plano = lista(c, 'acrescentar_plano', MOMENTO, 'descricao')
    if (c.acrescentar_equipe !== undefined) d.equipe = lista(c, 'acrescentar_equipe', PESSOA_DA_ORDEM, 'nome')
    if (!Object.keys(d.mudancas).length && !d.plano && !d.equipe) throw new Recusa('nada_para_atualizar')
    return d
  },
}

/** Confere o pedido para aquele bot e devolve só os campos que a ação usa. */
export function validarPedido(bot, corpo) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return { ok: false, erro: 'pedido_invalido' }
  const { acao } = corpo
  if (typeof acao !== 'string' || !Object.hasOwn(VALIDADORES, acao)) return { ok: false, erro: 'acao_desconhecida' }
  if (!acaoPermitida(bot, acao)) return { ok: false, erro: 'acao_nao_permitida' }
  try {
    return { ok: true, acao, dados: VALIDADORES[acao](corpo) }
  } catch (e) {
    if (e instanceof Recusa) return { ok: false, erro: e.erro, ...(e.campo ? { campo: e.campo } : {}) }
    throw e
  }
}

// ── Banco ─────────────────────────────────────────────────────────────────────

export class ErroDoBanco extends Error {
  constructor(onde, causa) { super(`fluxo-api: erro no banco (${onde})`); this.onde = onde; this.codigo = causa?.code ?? '' }
}
function conferido({ data: d, error }, onde) {
  if (error) throw new ErroDoBanco(onde, error)
  return d
}
const r = (status, corpo) => ({ status, corpo })
const erro = (status, codigo, extra = {}) => r(status, { error: codigo, ...extra })

const COLUNAS_PROJETO = 'id, name, code, status, client_id, data_inicio, data_fim, descricao, cliente:clients(id, name)'
const COLUNAS_TAREFA = 'id, project_id, titulo, descricao, status, prioridade, data_inicio, data_fim, data_entrega_cliente, ' +
  'responsavel_id, responsavel_freela_id, created_at, updated_at'
const COLUNAS_DIARIA = 'id, project_id, nome, data, hora_inicio, hora_fim, local, descricao, google_event_id'
const COLUNAS_ORDEM = 'id, project_id, diaria_id, codigo, titulo, aprovacao, versao, data_producao, hora_inicio, hora_fim, clima, ' +
  'locacao, plano_acao, equipe, roteiros'

/** Hoje em São Paulo, no formato do banco. */
export const hojeEmSaoPaulo = (agora = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora)

/** Mesma conta de src/lib/horarioDiaria.ts. */
export function duracaoDaDiaria(ini, fim) {
  if (!ini || !fim) return null
  const min = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5))
  const i = min(ini), f = min(fim)
  return Math.round(((f > i ? f - i : f + 1440 - i) / 60) * 10) / 10
}

/** null = todos os projetos; lista = só esses clientes. */
async function clientesDoBot(db, bot) {
  if (!BOTS_DE_CONTA.includes(bot)) return null
  return conferido(await db.from('fluxo_contas').select('client_id').eq('bot', bot), 'contas').map((c) => c.client_id)
}

/** O projeto, se existe e é do alcance do bot. Fora do alcance responde igual a inexistente. */
async function projetoDoBot(db, bot, id) {
  const p = conferido(await db.from('projects').select(COLUNAS_PROJETO).eq('id', id).maybeSingle(), 'projeto')
  if (!p) return null
  const clientes = await clientesDoBot(db, bot)
  return clientes && !clientes.includes(p.client_id) ? null : p
}
async function tarefaDoBot(db, bot, id) {
  const t = conferido(await db.from('project_tasks').select(COLUNAS_TAREFA).eq('id', id).is('deleted_at', null).maybeSingle(), 'tarefa')
  if (!t) return null
  const projeto = await projetoDoBot(db, bot, t.project_id)
  return projeto ? { ...t, projeto } : null
}
async function diariaDoBot(db, bot, id) {
  const d = conferido(await db.from('project_diarias').select(COLUNAS_DIARIA).eq('id', id).maybeSingle(), 'diaria')
  if (!d) return null
  const projeto = await projetoDoBot(db, bot, d.project_id)
  return projeto ? { ...d, projeto } : null
}
const pessoaDaEquipe = async (db, id) => {
  const p = conferido(await db.from('app_users').select('id, full_name, role, status').eq('id', id).maybeSingle(), 'pessoa')
  return p && p.status === 'ativo' && !['freela', 'revisor'].includes(String(p.role)) ? p : null
}

// ── Leituras ──────────────────────────────────────────────────────────────────

async function minhasPendencias(db, _d, { bot }) {
  return r(200, { pendencias: conferido(await db.from('fluxo_eventos')
    .select('id, classe, tipo, prioridade, project_id, titulo, detalhe, link, criado_em')
    .eq('bot', bot).is('resolvido_em', null).order('prioridade').order('criado_em').limit(100), 'pendencias') })
}
async function listarProjetos(db, _d, { bot }) {
  const clientes = await clientesDoBot(db, bot)
  if (clientes && !clientes.length) return r(200, { projetos: [] })
  let q = db.from('projects').select(COLUNAS_PROJETO).eq('status', 'ativo')
  if (clientes) q = q.in('client_id', clientes)
  return r(200, { projetos: conferido(await q.order('name').limit(200), 'projetos') })
}
async function lerProjeto(db, { project_id }, { bot }) {
  const projeto = await projetoDoBot(db, bot, project_id)
  if (!projeto) return erro(404, 'projeto_nao_encontrado')
  const equipe = conferido(await db.from('project_members')
    .select('funcao, e_atendimento, pessoa:app_users!user_id(id, full_name)').eq('project_id', project_id).not('user_id', 'is', null), 'membros')
  return r(200, { projeto, equipe })
}
async function listarTarefas(db, { project_id, incluir_concluidas }, { bot }) {
  if (!await projetoDoBot(db, bot, project_id)) return erro(404, 'projeto_nao_encontrado')
  let q = db.from('project_tasks').select(COLUNAS_TAREFA).eq('project_id', project_id).is('deleted_at', null)
  if (!incluir_concluidas) q = q.neq('status', 'concluido')
  return r(200, { tarefas: conferido(await q.order('data_fim', { nullsFirst: false }).limit(300), 'tarefas') })
}
async function lerTarefa(db, { task_id }, { bot }) {
  const tarefa = await tarefaDoBot(db, bot, task_id)
  if (!tarefa) return erro(404, 'tarefa_nao_encontrada')
  const comentarios = conferido(await db.from('task_comments')
    .select('id, content, created_at, autor:app_users(id, full_name)').eq('task_id', task_id).order('created_at').limit(200), 'comentarios')
  const videos = conferido(await db.from('video_versions')
    .select('id, file_name, versao, status, uploaded_at').eq('task_id', task_id).order('versao', { ascending: false }).limit(50), 'videos')
  return r(200, { tarefa, comentarios, videos })
}
async function listarPessoas(db) {
  const pessoas = conferido(await db.from('app_users').select('id, full_name, role, hidden').eq('status', 'ativo').order('full_name'), 'pessoas')
  return r(200, { pessoas: pessoas.filter((p) => !p.hidden && !['freela', 'revisor'].includes(String(p.role)))
    .map(({ id, full_name, role }) => ({ id, full_name, role })) })
}
async function listarRoteiros(db, { project_id }, { bot }) {
  if (!await projetoDoBot(db, bot, project_id)) return erro(404, 'projeto_nao_encontrado')
  return r(200, { roteiros: conferido(await db.from('project_roteiros')
    .select('id, nome, url, status, task_id, updated_at').eq('project_id', project_id).order('ordem'), 'roteiros') })
}
async function listarDiarias(db, { project_id, de, ate: fim }, { bot, agora }) {
  const clientes = await clientesDoBot(db, bot)
  if (project_id && !await projetoDoBot(db, bot, project_id)) return erro(404, 'projeto_nao_encontrado')
  let q = db.from('project_diarias').select(`${COLUNAS_DIARIA}, projeto:projects(id, name, client_id), ` +
    'escala:diaria_members(id, funcao, confirmado_em, pessoa:app_users!user_id(id, full_name), freela:fornecedores(nome))')
    .gte('data', de ?? hojeEmSaoPaulo(agora))
  if (fim) q = q.lte('data', fim)
  if (project_id) q = q.eq('project_id', project_id)
  const diarias = conferido(await q.order('data').limit(200), 'diarias')
  return r(200, { diarias: clientes ? diarias.filter((d) => clientes.includes(d.projeto?.client_id)) : diarias })
}
async function lerOrdem(db, { diaria_id }, { bot }) {
  if (!await diariaDoBot(db, bot, diaria_id)) return erro(404, 'diaria_nao_encontrada')
  const ordens = conferido(await db.from('ordens_do_dia').select(COLUNAS_ORDEM).eq('diaria_id', diaria_id).order('created_at').limit(1), 'ordem')
  return ordens[0] ? r(200, { ordem: ordens[0] }) : erro(404, 'ordem_nao_encontrada')
}

// ── Gravações ─────────────────────────────────────────────────────────────────

/** O gatilho do histórico não sabe quem foi (não há login de pessoa): assina as linhas que esta ação gerou. */
async function assinarHistorico(db, taskId, { bot, perfil, agora }) {
  const { error } = await db.from('task_activity').update({ actor_id: perfil.id, actor_name: BOTS[bot] })
    .eq('task_id', taskId).is('actor_id', null).gte('created_at', new Date(agora.getTime() - 2000).toISOString())
  return error ? ['historico_sem_assinatura'] : []
}

async function criarTarefa(db, { project_id, ...campos }, ctx) {
  const projeto = await projetoDoBot(db, ctx.bot, project_id)
  if (!projeto) return erro(404, 'projeto_nao_encontrado')
  if (projeto.status !== 'ativo') return erro(409, 'projeto_encerrado')
  if (campos.responsavel_id && !await pessoaDaEquipe(db, campos.responsavel_id)) return erro(400, 'responsavel_invalido')
  if (campos.data_inicio && campos.data_fim && campos.data_fim < campos.data_inicio) return erro(400, 'prazo_antes_do_inicio')

  const abertas = conferido(await db.from('project_tasks').select('id, titulo').eq('project_id', project_id)
    .is('deleted_at', null).neq('status', 'concluido'), 'repetida')
  const igual = abertas.find((t) => t.titulo.trim().toLowerCase() === campos.titulo.toLowerCase())
  if (igual) return erro(409, 'tarefa_ja_existe', { task_id: igual.id })

  const nova = conferido(await db.from('project_tasks')
    .insert({ project_id, ...campos, status: 'na_fila', created_by: ctx.perfil.id }).select('id').single(), 'criar_tarefa')
  return r(200, { ok: true, task_id: nova.id, avisos: await assinarHistorico(db, nova.id, ctx) })
}

async function editarTarefa(db, { task_id, mudancas }, ctx) {
  const t = await tarefaDoBot(db, ctx.bot, task_id)
  if (!t) return erro(404, 'tarefa_nao_encontrada')
  if (t.status === 'concluido') return erro(409, 'tarefa_concluida')
  if (mudancas.descricao && (t.descricao ?? '').trim()) return erro(409, 'descricao_ja_preenchida')
  if (mudancas.responsavel_id) {
    if (t.responsavel_freela_id) return erro(409, 'tarefa_e_de_freela')
    if (!await pessoaDaEquipe(db, mudancas.responsavel_id)) return erro(400, 'responsavel_invalido')
  }
  const ini = mudancas.data_inicio ?? t.data_inicio, fim = mudancas.data_fim ?? t.data_fim
  if (ini && fim && fim < ini) return erro(400, 'prazo_antes_do_inicio')

  // Só grava se ninguém mexeu desde a leitura.
  const mudou = conferido(await db.from('project_tasks').update(mudancas)
    .eq('id', task_id).eq('updated_at', t.updated_at).is('deleted_at', null).select('id'), 'editar_tarefa')
  if (!mudou.length) return erro(409, 'tarefa_mudou_no_meio')
  return r(200, { ok: true, avisos: await assinarHistorico(db, task_id, ctx) })
}

async function moverTarefa(db, { task_id, status }, ctx) {
  const t = await tarefaDoBot(db, ctx.bot, task_id)
  if (!t) return erro(404, 'tarefa_nao_encontrada')
  if (t.status === status) return r(200, { ok: true, resultado: 'ja_estava', avisos: [] })
  if (!ETAPAS_DO_BOT.includes(t.status)) return erro(409, 'etapa_atual_e_de_gente', { status_atual: t.status })
  // Com vídeo, a etapa da tarefa puxa a do vídeo (sync_task_status_to_video). Ali quem manda é a revisão.
  const videos = conferido(await db.from('video_versions').select('id').eq('task_id', task_id).limit(1), 'videos_da_tarefa')
  if (videos.length) return erro(409, 'tarefa_tem_video')

  const mudou = conferido(await db.from('project_tasks').update({ status })
    .eq('id', task_id).eq('status', t.status).is('deleted_at', null).select('id'), 'mover_tarefa')
  if (!mudou.length) return erro(409, 'tarefa_mudou_no_meio')
  return r(200, { ok: true, status, avisos: await assinarHistorico(db, task_id, ctx) })
}

async function comentarTarefa(db, { task_id, texto: corpo }, ctx) {
  if (!await tarefaDoBot(db, ctx.bot, task_id)) return erro(404, 'tarefa_nao_encontrada')
  // O cadastro do bot só aparece para admin; por isso o nome vai no próprio texto.
  const content = `🤖 ${BOTS[ctx.bot]}: ${corpo}`
  const iguais = conferido(await db.from('task_comments').select('id').eq('task_id', task_id).eq('user_id', ctx.perfil.id)
    .eq('content', content).gte('created_at', new Date(ctx.agora.getTime() - 86_400_000).toISOString()).limit(1), 'comentario_igual')
  if (iguais.length) return r(200, { ok: true, resultado: 'repetido', comentario_id: iguais[0].id })
  const novo = conferido(await db.from('task_comments').insert({ task_id, user_id: ctx.perfil.id, content }).select('id').single(), 'comentar')
  return r(200, { ok: true, comentario_id: novo.id })
}

/** Diária futura (ou de hoje), do alcance do bot. */
async function diariaEditavel(db, id, ctx) {
  const d = await diariaDoBot(db, ctx.bot, id)
  if (!d) return { falha: erro(404, 'diaria_nao_encontrada') }
  if (d.data && d.data < hojeEmSaoPaulo(ctx.agora)) return { falha: erro(409, 'diaria_ja_passou') }
  return { d }
}

async function editarDiaria(db, { diaria_id, mudancas }, ctx) {
  const { d, falha } = await diariaEditavel(db, diaria_id, ctx)
  if (falha) return falha
  if (mudancas.descricao && (d.descricao ?? '').trim()) return erro(409, 'descricao_ja_preenchida')
  const ini = mudancas.hora_inicio ?? d.hora_inicio?.slice(0, 5), fim = mudancas.hora_fim ?? d.hora_fim?.slice(0, 5)
  if (ini && fim && ini === fim) return erro(400, 'horario_invalido')
  const duracao = mudancas.hora_inicio || mudancas.hora_fim ? duracaoDaDiaria(ini, fim) : null
  conferido(await db.from('project_diarias').update({ ...mudancas, ...(duracao ? { duracao_horas: duracao } : {}) })
    .eq('id', diaria_id).select('id').single(), 'editar_diaria')
  return r(200, { ok: true, avisos: d.google_event_id ? ['agenda_google_nao_atualizada'] : [] })
}

async function escalarPessoa(db, { diaria_id, user_id, funcao }, ctx) {
  const { d, falha } = await diariaEditavel(db, diaria_id, ctx)
  if (falha) return falha
  if (!await pessoaDaEquipe(db, user_id)) return erro(400, 'pessoa_invalida')
  const ja = conferido(await db.from('diaria_members').select('id').eq('diaria_id', diaria_id).eq('user_id', user_id).limit(1), 'ja_escalado')
  if (ja.length) return r(200, { ok: true, resultado: 'ja_escalado' })
  if (d.data) {
    const mesmoDia = conferido(await db.from('diaria_members')
      .select('id, diaria:project_diarias!inner(id, nome, data, hora_inicio, hora_fim)')
      .eq('user_id', user_id).eq('diaria.data', d.data).limit(5), 'conflito')
    if (mesmoDia.length) return erro(409, 'pessoa_ja_escalada_no_dia', { diarias: mesmoDia.map((m) => m.diaria) })
  }
  conferido(await db.from('diaria_members')
    .insert({ diaria_id, user_id, funcao: funcao ?? null, added_by: ctx.perfil.id }).select('id').single(), 'escalar')
  return r(200, { ok: true })
}

/** Mesmo começo da tela (ProjectOrdens): herda data, hora, local e escala da diária. Nasce como rascunho. */
async function criarOrdem(db, { diaria_id }, ctx) {
  const { d, falha } = await diariaEditavel(db, diaria_id, ctx)
  if (falha) return falha
  const doProjeto = conferido(await db.from('ordens_do_dia').select('id, diaria_id').eq('project_id', d.project_id), 'ordens')
  const ja = doProjeto.find((o) => o.diaria_id === diaria_id)
  if (ja) return erro(409, 'ordem_ja_existe', { ordem_id: ja.id })
  const escala = conferido(await db.from('diaria_members')
    .select('funcao, user:app_users!user_id(full_name), freela:fornecedores(nome)').eq('diaria_id', diaria_id), 'escala')
  const equipe = escala.map((m) => ({ nome: m.freela?.nome || m.user?.full_name || '', funcao: m.funcao || '' })).filter((m) => m.nome)
  const nova = conferido(await db.from('ordens_do_dia').insert({
    codigo: `${d.projeto.code || 'OD'}-D${doProjeto.length + 1}`,
    titulo: `Ordem do Dia - ${d.projeto.name} - ${d.nome}`,
    data_producao: d.data, project_id: d.project_id, diaria_id, created_by: ctx.perfil.id, aprovacao: 'rascunho',
    hora_inicio: d.hora_inicio, hora_fim: d.hora_fim,
    ...(d.local ? { locacao: { nome: d.local, endereco: '', observacoes: '' } } : {}),
    ...(equipe.length ? { equipe } : {}),
  }).select('id').single(), 'criar_ordem')
  return r(200, { ok: true, ordem_id: nova.id })
}

async function editarOrdem(db, { diaria_id, mudancas, plano, equipe }, ctx) {
  const { falha } = await diariaEditavel(db, diaria_id, ctx)
  if (falha) return falha
  const o = conferido(await db.from('ordens_do_dia').select(COLUNAS_ORDEM).eq('diaria_id', diaria_id).order('created_at').limit(1), 'ordem')[0]
  if (!o) return erro(404, 'ordem_nao_encontrada')
  if (o.aprovacao !== 'rascunho') return erro(409, 'ordem_aprovada')

  const patch = { ...mudancas }
  // Acrescenta no fim e ignora o que já está lá; nunca tira nem reescreve linha existente.
  if (plano) {
    const atual = Array.isArray(o.plano_acao) ? o.plano_acao : []
    const chave = (m) => `${m.inicio ?? ''}|${String(m.descricao ?? '').trim().toLowerCase()}`
    const tem = new Set(atual.map(chave))
    const novos = plano.filter((m) => !tem.has(chave(m)))
      .map((m) => ({ inicio: '', fim: '', responsavel: '', destaque: false, ...m }))
    if (novos.length) patch.plano_acao = [...atual, ...novos]
  }
  if (equipe) {
    const atual = Array.isArray(o.equipe) ? o.equipe : []
    const tem = new Set(atual.map((p) => String(p.nome ?? '').trim().toLowerCase()))
    const novos = equipe.filter((p) => !tem.has(p.nome.toLowerCase())).map((p) => ({ funcao: '', ...p }))
    if (novos.length) patch.equipe = [...atual, ...novos]
  }
  if (!Object.keys(patch).length) return r(200, { ok: true, resultado: 'ja_estava' })

  const mudou = conferido(await db.from('ordens_do_dia').update(patch)
    .eq('id', o.id).eq('versao', o.versao).eq('aprovacao', 'rascunho').select('id'), 'editar_ordem')
  return mudou.length ? r(200, { ok: true, ordem_id: o.id }) : erro(409, 'ordem_mudou_no_meio')
}

const EXECUTORES = {
  minhas_pendencias: minhasPendencias, listar_projetos: listarProjetos, ler_projeto: lerProjeto, listar_tarefas: listarTarefas,
  ler_tarefa: lerTarefa, listar_pessoas: listarPessoas, listar_roteiros: listarRoteiros, listar_diarias: listarDiarias,
  ler_ordem_do_dia: lerOrdem, criar_tarefa: criarTarefa, editar_tarefa: editarTarefa, mover_tarefa: moverTarefa,
  comentar_tarefa: comentarTarefa, editar_diaria: editarDiaria, escalar_pessoa: escalarPessoa,
  criar_ordem_do_dia: criarOrdem, editar_ordem_do_dia: editarOrdem,
}

/** Executa um pedido já validado. Gravação passa pelo freio e fica registrada em bot_acoes. */
export async function executarAcao(db, { acao, dados }, { bot, perfil, agora = new Date() }) {
  const ctx = { bot, perfil, agora }
  if (!ehEscrita(acao)) return EXECUTORES[acao](db, dados, ctx)

  const { count, error } = await db.from('bot_acoes').select('id', { count: 'exact', head: true })
    .eq('bot', bot).gte('created_at', new Date(agora.getTime() - 3_600_000).toISOString())
  if (error) throw new ErroDoBanco('freio', error)
  if ((count ?? 0) >= LIMITE_DE_GRAVACOES_POR_HORA) return erro(429, 'limite_por_hora')

  const alvo = dados.task_id ?? dados.diaria_id ?? dados.project_id ?? null
  const registro = conferido(await db.from('bot_acoes').insert({ bot, acao, alvo }).select('id').single(), 'registro')
  const fechar = (resultado) => db.from('bot_acoes').update({ resultado }).eq('id', registro.id)
  try {
    const resposta = await EXECUTORES[acao](db, dados, ctx)
    await fechar(resposta.corpo.error ?? resposta.corpo.resultado ?? 'ok')
    return resposta
  } catch (e) {
    await fechar('erro_interno')
    throw e
  }
}
