// Ações do bot Financeiro na fluxo-api. Mesmas gravações das telas do financeiro; os gatilhos do banco cuidam do resto.
//
// Aqui se REGISTRA o que aconteceu; nenhuma ação movimenta dinheiro. Toda gravação pede motivo e guarda o valor anterior.
// Dados bancários de fornecedor e o token da nota não saem em nenhuma resposta. Não há exclusão.
import { ate, conferido, data, dinheiro, erro, opcionais, r, Recusa, simNao, soConhece, umDe, uuid } from './fluxoBase.mjs'

const CATEGORIAS_DA_CONTA = ['equipe', 'equipamento', 'locacao', 'transporte', 'alimentacao', 'hospedagem', 'marketing', 'software',
  'impostos', 'servicos_terceiros', 'manutencao', 'outro']
const CATEGORIAS_DO_CUSTO = ['alimentação', 'elenco', 'equipamento', 'equipe', 'locacao', 'objetos', 'outro', 'produção', 'transporte']
const FORMAS = ['pix', 'transferencia', 'boleto', 'cartao_credito', 'cartao_debito', 'dinheiro', 'cheque', 'outro']
const CATEGORIAS_DO_EXTRATO = ['Receita', 'Equipe fixa', 'Freelancers', 'Aluguel/estrutura', 'Impostos', 'Contabilidade',
  'Equipamento/locação', 'Software/assinaturas', 'Telefonia/internet', 'Tarifas bancárias', 'Sócios/pró-labore',
  'Investimentos/transferências próprias', 'Reembolsos', 'Outros', 'Cartão de crédito']
const AREAS = ['Filme', 'Live', 'Digital', 'Lumos ADM']

const CONTA = { description: ate(300), amount: dinheiro, due_date: data, category: umDe(CATEGORIAS_DA_CONTA), supplier: ate(200), payment_method: umDe(FORMAS), notes: ate(2000) }
const CUSTO = { description: ate(300), amount: dinheiro, cost_date: data, category: umDe(CATEGORIAS_DO_CUSTO), supplier: ate(200),
  payment_method: umDe(FORMAS), payment_due_date: data, fornecedor_id: uuid, notes: ate(2000) }
const RECEBIVEL = { description: ate(300), total_amount: dinheiro, due_date: data, status: umDe(['aguardando', 'emitir_nf', 'nf_emitida', 'inadimplente']) }
const NOTA = { valor: dinheiro, pagar_em: data, status: umDe(['agendada', 'nota_recebida', 'paga', 'cancelada']) }
const MOVIMENTACAO = { categoria_despesa: umDe(CATEGORIAS_DO_EXTRATO), categoria: umDe(AREAS), project_id: uuid, notas: ate(1000) }

const edicao = (idCampo, campos) => (c) => {
  soConhece(c, [idCampo, ...Object.keys(campos)])
  const mudancas = opcionais(c, campos)
  if (!Object.keys(mudancas).length) throw new Recusa('nada_para_atualizar')
  return { [idCampo]: uuid(c, idCampo), mudancas }
}
const baixa = (idCampo) => (c) => {
  soConhece(c, [idCampo, 'pago', 'pago_em'])
  return { [idCampo]: uuid(c, idCampo), pago: simNao(c, 'pago'), ...opcionais(c, { pago_em: data }) }
}
const semCampos = (c) => { soConhece(c, []); return {} }

export const VALIDADORES_DO_FINANCEIRO = {
  listar_contas_a_pagar: semCampos,
  listar_contas_a_receber: semCampos,
  listar_reembolsos: semCampos,
  listar_notas: semCampos,
  listar_custos: (c) => { soConhece(c, ['project_id']); return { project_id: uuid(c, 'project_id') } },
  listar_movimentacoes: (c) => { soConhece(c, ['de', 'ate']); return { de: data(c, 'de'), ate: data(c, 'ate') } },
  editar_conta_a_pagar: edicao('payable_id', CONTA),
  marcar_conta_a_pagar: baixa('payable_id'),
  lancar_custo: (c) => {
    soConhece(c, ['project_id', ...Object.keys(CUSTO)])
    const d = { project_id: uuid(c, 'project_id'), campos: opcionais(c, CUSTO) }
    for (const k of ['description', 'amount', 'cost_date', 'category']) if (d.campos[k] === undefined) throw new Recusa('campo_invalido', k)
    return d
  },
  editar_custo: edicao('cost_id', CUSTO),
  marcar_custo: baixa('cost_id'),
  editar_recebivel: edicao('receivable_id', RECEBIVEL),
  registrar_recebimento: (c) => {
    soConhece(c, ['receivable_id', 'valor', 'recebido_em', 'forma'])
    return { receivable_id: uuid(c, 'receivable_id'), valor: dinheiro(c, 'valor'), recebido_em: data(c, 'recebido_em'), ...opcionais(c, { forma: umDe(FORMAS) }) }
  },
  decidir_reembolso: (c) => {
    soConhece(c, ['reimbursement_id', 'status'])
    return { reimbursement_id: uuid(c, 'reimbursement_id'), status: umDe(['aprovado', 'rejeitado', 'pago'])(c, 'status') }
  },
  editar_nota: edicao('nota_id', NOTA),
  classificar_movimentacao: edicao('movimentacao_id', MOVIMENTACAO),
}
export const LEITURAS_DO_FINANCEIRO = Object.keys(VALIDADORES_DO_FINANCEIRO).filter((a) => a.startsWith('listar_'))
export const ESCRITAS_DO_FINANCEIRO = Object.keys(VALIDADORES_DO_FINANCEIRO).filter((a) => !a.startsWith('listar_'))

const COLUNAS = {
  payables: 'id, description, amount, due_date, paid_at, status, category, supplier, payment_method, notes, project_id, cost_id, reimbursement_id, origem, updated_at',
  receivables: 'id, description, client_id, total_amount, received_amount, due_date, received_at, status, payment_method, project_id, budget_id, parcela_numero, parcela_total, updated_at',
  reimbursements: 'id, requester_id, description, amount, expense_date, status, project_id, supplier, category, reviewed_at, paid_at, updated_at',
  nota_requests: 'id, fornecedor_id, project_id, cost_id, descricao, valor, data_servico, enviar_em, pagar_em, status, nota_enviada_at, origem, updated_at',
  project_costs: 'id, project_id, description, amount, cost_date, category, supplier, payment_method, payment_due_date, status, paid_at, fornecedor_id, reimbursement_id, notes, updated_at',
  bank_transactions: 'id, data, descricao, tipo, valor, categoria, categoria_despesa, categoria_despesa_origem, project_id, notas, updated_at',
}
const ler = async (db, tabela, id, extra = '') =>
  conferido(await db.from(tabela).select(COLUNAS[tabela] + extra).eq('id', id).maybeSingle(), tabela)
const meioDia = (d) => `${d}T12:00:00-03:00`
const so = (obj, campos) => Object.fromEntries(campos.map((k) => [k, obj[k] ?? null]))

/** Guarda o anterior e grava só se a linha não mudou desde a leitura. */
async function gravar(db, ctx, tabela, linha, patch) {
  await ctx.guardarAntes({ tabela, id: linha.id, ...so(linha, Object.keys(patch).filter((k) => k in linha)) })
  const mudou = conferido(await db.from(tabela).update({ ...patch, updated_at: ctx.agora.toISOString() })
    .eq('id', linha.id).eq('updated_at', linha.updated_at).select('id'), `gravar_${tabela}`)
  return mudou.length ? r(200, { ok: true }) : erro(409, 'registro_mudou_no_meio')
}
async function avisar(db, ctx, usuarios, evento, title, body, link) {
  if (!usuarios.length) return []
  const { error } = await db.from('notifications').insert(usuarios.map((user_id) => ({
    user_id, event_type: evento, category: 'financeiro', priority: 'normal', title, body, link, data: {}, actor_id: ctx.perfil.id, scope: 'personal',
  })))
  return error ? ['aviso_nao_enviado'] : []
}
const reais = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v))

/** Marcar como paga ou reabrir; o gatilho espelha em custo, conta e reembolso. */
async function marcar(db, ctx, tabela, id, { pago, pago_em }) {
  const linha = await ler(db, tabela, id)
  if (!linha) return erro(404, 'registro_nao_encontrado')
  if (linha.status === 'cancelado') return erro(409, 'registro_cancelado')
  if (!!linha.paid_at === pago) return r(200, { ok: true, resultado: 'ja_estava' })
  return gravar(db, ctx, tabela, linha, pago
    ? { paid_at: pago_em ? meioDia(pago_em) : ctx.agora.toISOString(), status: 'pago', paid_by: ctx.perfil.id }
    : { paid_at: null, status: 'pendente', paid_by: null })
}
async function editar(db, ctx, tabela, id, mudancas) {
  const linha = await ler(db, tabela, id)
  if (!linha) return erro(404, 'registro_nao_encontrado')
  // Valor de conta já paga é fato passado: reabrir primeiro deixa o rastro claro.
  if (linha.paid_at && mudancas.amount !== undefined) return erro(409, 'registro_ja_pago')
  return gravar(db, ctx, tabela, linha, mudancas)
}
const projetoExiste = async (db, id) => conferido(await db.from('projects').select('id, budget_id').eq('id', id).maybeSingle(), 'projeto')
const fornecedorExiste = async (db, id) => !!conferido(await db.from('fornecedores').select('id').eq('id', id).maybeSingle(), 'fornecedor')

const LIMITE = 300
export const EXECUTORES_DO_FINANCEIRO = {
  listar_contas_a_pagar: async (db) => r(200, {
    contas: conferido(await db.from('payables').select(COLUNAS.payables).is('paid_at', null).order('due_date').limit(LIMITE), 'contas'),
    custos_sem_baixa: conferido(await db.from('project_costs').select(COLUNAS.project_costs).is('paid_at', null)
      .order('payment_due_date', { nullsFirst: false }).limit(LIMITE), 'custos'),
  }),
  listar_contas_a_receber: async (db) => r(200, { recebiveis: conferido(await db.from('receivables')
    .select(`${COLUNAS.receivables}, cliente:clients(id, name), versao:budget_versions!budget_version_id(currency)`)
    .not('status', 'in', '(recebido,cancelado)').order('due_date').limit(LIMITE), 'recebiveis') }),
  listar_reembolsos: async (db) => r(200, { reembolsos: conferido(await db.from('reimbursements')
    .select(`${COLUNAS.reimbursements}, pessoa:app_users!requester_id(id, full_name)`).in('status', ['pendente', 'aprovado']).order('created_at').limit(LIMITE), 'reembolsos') }),
  listar_notas: async (db) => r(200, { notas: conferido(await db.from('nota_requests')
    .select(`${COLUNAS.nota_requests}, fornecedor:fornecedores(id, nome)`).in('status', ['agendada', 'email_enviado', 'nota_recebida']).order('pagar_em').limit(LIMITE), 'notas') }),
  listar_custos: async (db, { project_id }) => r(200, { custos: conferido(await db.from('project_costs')
    .select(COLUNAS.project_costs).eq('project_id', project_id).order('cost_date').limit(LIMITE), 'custos') }),
  listar_movimentacoes: async (db, { de, ate: fim }) => r(200, { movimentacoes: conferido(await db.from('bank_transactions')
    .select(COLUNAS.bank_transactions).gte('data', de).lte('data', fim).order('data').limit(1000), 'movimentacoes') }),

  editar_conta_a_pagar: (db, d, ctx) => editar(db, ctx, 'payables', d.payable_id, d.mudancas),
  marcar_conta_a_pagar: (db, d, ctx) => marcar(db, ctx, 'payables', d.payable_id, d),
  marcar_custo: (db, d, ctx) => marcar(db, ctx, 'project_costs', d.cost_id, d),
  editar_custo: async (db, d, ctx) => {
    if (d.mudancas.fornecedor_id && !await fornecedorExiste(db, d.mudancas.fornecedor_id)) return erro(400, 'fornecedor_invalido')
    return editar(db, ctx, 'project_costs', d.cost_id, d.mudancas)
  },
  lancar_custo: async (db, { project_id, campos }, ctx) => {
    const projeto = await projetoExiste(db, project_id)
    if (!projeto) return erro(404, 'projeto_nao_encontrado')
    if (campos.fornecedor_id && !await fornecedorExiste(db, campos.fornecedor_id)) return erro(400, 'fornecedor_invalido')
    const iguais = conferido(await db.from('project_costs').select('id, description').eq('project_id', project_id)
      .eq('amount', campos.amount).eq('cost_date', campos.cost_date), 'custo_igual')
    const igual = iguais.find((c) => c.description.trim().toLowerCase() === campos.description.toLowerCase())
    if (igual) return erro(409, 'custo_ja_existe', { cost_id: igual.id })
    const novo = conferido(await db.from('project_costs').insert({
      project_id, ...campos, ...(projeto.budget_id ? { budget_id: projeto.budget_id } : {}), status: 'pendente', created_by: ctx.perfil.id,
    }).select('id').single(), 'lancar_custo')
    return r(200, { ok: true, cost_id: novo.id })
  },

  editar_recebivel: async (db, { receivable_id, mudancas }, ctx) => {
    const linha = await ler(db, 'receivables', receivable_id)
    if (!linha) return erro(404, 'registro_nao_encontrado')
    // Mudar etapa ou valor depois de entrar dinheiro apagaria o recebimento.
    if (Number(linha.received_amount) > 0 && (mudancas.status || mudancas.total_amount !== undefined)) return erro(409, 'recebivel_com_recebimento')
    if (linha.status === 'cancelado') return erro(409, 'registro_cancelado')
    return gravar(db, ctx, 'receivables', linha, mudancas)
  },
  registrar_recebimento: async (db, { receivable_id, valor, recebido_em, forma }, ctx) => {
    const linha = await ler(db, 'receivables', receivable_id, ', cliente:clients(name), versao:budget_versions!budget_version_id(currency)')
    if (!linha) return erro(404, 'registro_nao_encontrado')
    if (['recebido', 'cancelado'].includes(linha.status)) return erro(409, 'recebivel_fechado', { status_atual: linha.status })
    // Em dólar o total vira o valor convertido, com regra própria na tela.
    if (linha.versao?.currency === 'USD') return erro(409, 'recebivel_em_dolar')
    const total = Number(linha.total_amount), soma = Math.round((Number(linha.received_amount ?? 0) + valor) * 100) / 100
    if (soma > total) return erro(409, 'valor_acima_do_total', { total, ja_recebido: Number(linha.received_amount ?? 0) })
    const quitou = soma >= total
    const resposta = await gravar(db, ctx, 'receivables', linha, {
      received_amount: soma, received_at: recebido_em, status: quitou ? 'recebido' : 'parcial', ...(forma ? { payment_method: forma } : {}),
    })
    if (resposta.status !== 200 || !quitou) return resposta
    const admins = conferido(await db.from('app_users').select('id').eq('role', 'admin').eq('status', 'ativo'), 'admins')
    const avisos = await avisar(db, ctx, admins.map((a) => a.id), 'pagamento_recebido', 'Pagamento recebido',
      `${reais(valor)} recebido de "${linha.cliente?.name || 'Cliente'}" para: ${linha.description}.`, '/financeiro/contas-receber')
    return r(200, { ok: true, avisos })
  },

  decidir_reembolso: async (db, { reimbursement_id, status }, ctx) => {
    const linha = await ler(db, 'reimbursements', reimbursement_id)
    if (!linha) return erro(404, 'registro_nao_encontrado')
    if (linha.status === status) return r(200, { ok: true, resultado: 'ja_estava' })
    const origem = { aprovado: 'pendente', rejeitado: 'pendente', pago: 'aprovado' }[status]
    if (linha.status !== origem) return erro(409, 'etapa_do_reembolso', { status_atual: linha.status })
    const agora = ctx.agora.toISOString()
    const resposta = await gravar(db, ctx, 'reimbursements', linha, status === 'pago'
      ? { status, paid_at: agora, paid_by: ctx.perfil.id } : { status, reviewed_at: agora, reviewed_by: ctx.perfil.id })
    if (resposta.status !== 200 || status === 'pago' || !linha.requester_id) return resposta
    return r(200, { ok: true, avisos: await avisar(db, ctx, [linha.requester_id], `reembolso_${status}`, `Reembolso ${status}`,
      `Seu reembolso de ${reais(linha.amount)} foi ${status}.`, '/financeiro/reembolso') })
  },

  editar_nota: async (db, { nota_id, mudancas }, ctx) => {
    const linha = await ler(db, 'nota_requests', nota_id)
    if (!linha) return erro(404, 'registro_nao_encontrado')
    if (linha.status === 'paga') return erro(409, 'registro_ja_pago')
    return gravar(db, ctx, 'nota_requests', linha, mudancas)
  },
  classificar_movimentacao: async (db, { movimentacao_id, mudancas }, ctx) => {
    const linha = await ler(db, 'bank_transactions', movimentacao_id)
    if (!linha) return erro(404, 'registro_nao_encontrado')
    if (mudancas.project_id && !await projetoExiste(db, mudancas.project_id)) return erro(400, 'projeto_invalido')
    return gravar(db, ctx, 'bank_transactions', linha, { ...mudancas, ...(mudancas.categoria_despesa ? { categoria_despesa_origem: 'manual' } : {}) })
  },
}
