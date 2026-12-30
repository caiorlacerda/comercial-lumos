// Cálculos do caixa. Dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIA_DESPESA_LIMITE_SAIDA_GRANDE, dataDoSaldo, dataEmSaoPaulo, hojeEmSaoPaulo, mesesCobertosPeloExtrato,
  montarAlertas, montarFechamentos, noPeriodo, projetarCaixa, receitaPorCliente, resumoPorMes, saidasPorCategoria, somarDias,
} from '../../src/lib/caixaFinanceiro.ts';

let n = 0;
const mov = (data, valor, categoria_despesa = null, extra = {}) => ({
  id: `m${++n}`, data, valor, categoria_despesa, identificacao: 'CONTRAPARTE TESTE', descricao: 'Transferência',
  project_id: null, origem: 'extrato', ...extra,
});
const TRANSF = 'Investimentos/transferências próprias';

test('mês a mês: transferências próprias ficam fora das entradas e saídas; sócios entram e aparecem separados', () => {
  const [nov, dez, jan] = resumoPorMes([
    mov('2026-11-03', 1000, 'Receita'),
    mov('2026-11-04', -0.1, 'Outros'),
    mov('2026-11-05', -0.2, 'Outros'),
    mov('2026-11-06', -300, 'Sócios/pró-labore'),
    mov('2026-11-07', -5000, TRANSF),
    mov('2026-11-08', 200, TRANSF),
    mov('2027-01-10', -10),
  ]);
  assert.equal(nov.entradas, 1000);
  assert.equal(nov.saidas, 300.3);
  assert.equal(nov.resultado, 699.7);
  assert.equal(nov.socios, 300);
  assert.deepEqual(nov.proprias, { entradas: 200, saidas: 5000 });
  assert.equal(nov.variacaoDoSaldo, -4100.3, 'o saldo muda com as transferências');
  assert.equal(dez.qtd, 0, 'mês vazio no meio aparece zerado');
  assert.equal(jan.saidas, 10);
});

test('saídas por categoria: ordenadas, transferências próprias à parte e sem categoria identificada', () => {
  const r = saidasPorCategoria([
    mov('2026-11-01', -100, 'Impostos'), mov('2026-11-02', -300, 'Freelancers'), mov('2026-11-03', -100),
    mov('2026-11-04', -900, TRANSF), mov('2026-11-05', 50, 'Reembolsos'),
  ]);
  assert.deepEqual(r.linhas.map(l => [l.categoria, l.valor]), [['Freelancers', 300], ['Impostos', 100], ['Sem categoria de despesa', 100]]);
  assert.equal(r.total, 500);
  assert.equal(r.transferenciasProprias, 900);
  assert.equal(r.linhas[0].pct, 60);
});

test('período inclui o início e exclui o fim', () => {
  const lista = [mov('2026-10-31', 1), mov('2026-11-01', 2), mov('2026-11-30', 3), mov('2026-12-01', 4)];
  assert.deepEqual(noPeriodo(lista, '2026-11-01', '2026-12-01').map(m => m.valor), [2, 3]);
});

const fontes = {
  clienteDoProjeto: new Map([['p1', 'c1']]),
  nomeDoCliente: new Map([['c1', 'Cliente Teste Um'], ['c2', 'Cliente Teste Dois']]),
  conciliacoes: new Map(),
};

test('receita por cliente: projeto, depois conciliação, depois contraparte (marcada como tal)', () => {
  const conciliada = mov('2026-11-02', 500, 'Receita', { identificacao: 'PAGADOR TESTE' });
  const f = { ...fontes, conciliacoes: new Map([[conciliada.id, [{ clientId: 'c2', valor: 300 }]]]) };
  const r = receitaPorCliente([
    mov('2026-11-01', 1000, 'Receita', { project_id: 'p1' }),
    conciliada,
    mov('2026-11-03', 70, 'Receita', { identificacao: 'PAGADOR TESTE' }),
    mov('2026-11-04', 40),
    mov('2026-11-05', 999, TRANSF),
    mov('2026-11-06', 15, 'Reembolsos'),
    mov('2026-11-07', -80, 'Outros'),
  ], f);
  assert.deepEqual(r.linhas.map(l => [l.rotulo, l.tipo, l.valor]), [
    ['Cliente Teste Um', 'cliente', 1000],
    ['Cliente Teste Dois', 'cliente', 300],
    ['PAGADOR TESTE', 'contraparte', 270],
  ]);
  assert.equal(r.total, 1570);
  assert.deepEqual(r.naoClassificada, { valor: 40, qtd: 1 });
});

test('fuso de São Paulo', () => {
  assert.equal(hojeEmSaoPaulo(new Date('2026-12-31T02:00:00Z')), '2026-12-30');
  assert.equal(dataEmSaoPaulo('2026-07-01T01:00:00+00:00'), '2026-06-30');
  assert.equal(dataEmSaoPaulo('2026-07-01'), '2026-07-01');
  assert.equal(somarDias('2026-12-30', 60), '2027-02-28');
  assert.equal(dataDoSaldo('01/11/2026 a 30/11/2026', '2026-12-30'), '2026-11-30');
  assert.equal(dataDoSaldo('01/12/2026 a 31/12/2026', '2026-12-30'), '2026-12-30', 'nunca depois de hoje');
  assert.equal(dataDoSaldo(null, '2026-12-30'), '2026-12-30');
});

const custo = (extra = {}) => ({ id: 'f1', name: 'Custo Teste', amount: 1000, category: 'espaco', due_day: 10, is_active: true, ...extra });

test('projeção: recebíveis e contas até a data, incluindo vencidos', () => {
  const [h60, h90] = projetarCaixa({
    hoje: '2026-12-30',
    saldo: { valor: 10000, ate: '2026-12-30' },
    recebiveis: [
      { total_amount: 500, received_amount: 100, due_date: '2026-12-01', status: 'parcial' },
      { total_amount: 2000, received_amount: 0, due_date: '2027-03-15', status: 'aguardando' },
      { total_amount: 999, received_amount: 0, due_date: '2027-01-01', status: 'recebido' },
      { total_amount: 999, received_amount: 0, due_date: '2027-01-01', status: 'cancelado' },
    ],
    contas: [
      { amount: 300, due_date: '2026-12-20', status: 'pendente', fixed_cost_id: null, competencia: null },
      { amount: 200, due_date: '2027-03-29', status: 'pendente', fixed_cost_id: null, competencia: null },
      { amount: 999, due_date: '2027-01-05', status: 'pago', fixed_cost_id: null, competencia: null },
    ],
    custosFixos: [],
  });
  assert.equal(h60.ate, '2027-02-28');
  assert.deepEqual([h60.receber, h60.receberVencido, h60.pagar, h60.pagarVencido], [400, 400, 300, 300]);
  assert.equal(h60.saldoProjetado, 10100);
  assert.deepEqual([h90.receber, h90.pagar], [2400, 500]);
});

test('projeção: custo fixo não conta duas vezes e só entra depois do dia do saldo', () => {
  const base = {
    hoje: '2026-12-30', saldo: { valor: 0, ate: '2026-11-30' }, recebiveis: [],
    custosFixos: [custo(), custo({ id: 'inativo', is_active: false })],
  };
  // Janela de 60 dias: vencimentos em 10/12, 10/01 e 10/02.
  const [semContas] = projetarCaixa({ ...base, contas: [] });
  assert.equal(semContas.custosFixos, 3000);
  const [comConta] = projetarCaixa({ ...base, contas: [
    { amount: 1000, due_date: '2027-01-10', status: 'pendente', fixed_cost_id: 'f1', competencia: '2027-01-01' },
    { amount: 1000, due_date: '2027-02-10', status: 'pago', fixed_cost_id: 'f1', competencia: '2027-02-01' },
  ] });
  assert.equal(comConta.custosFixos, 1000, 'só dezembro');
  assert.equal(comConta.pagar, 1000, 'a conta pendente de janeiro entra uma vez');
  const [saldoRecente] = projetarCaixa({ ...base, saldo: { valor: 0, ate: '2026-12-30' }, contas: [] });
  assert.equal(saldoRecente.custosFixos, 2000, 'dezembro já venceu antes do saldo');
});

test('projeção sem extrato não inventa saldo', () => {
  const [h] = projetarCaixa({ hoje: '2026-12-30', saldo: null, recebiveis: [], contas: [], custosFixos: [] });
  assert.equal(h.saldoProjetado, null);
});

const pdf = (periodo, saldo_inicial, saldo_final, created_at = '2026-12-01') => ({ periodo, saldo_inicial, saldo_final, created_at });

test('fechamento: saldos do PDF; sem PDF, herda o mês anterior e soma tudo (inclusive transferências próprias)', () => {
  const [out, nov] = montarFechamentos(
    [mov('2026-10-05', 100, 'Receita'), mov('2026-11-05', -30, 'Outros'), mov('2026-11-06', -20, TRANSF)],
    [pdf('01/10/2026 a 31/10/2026', 1000, 1100)],
    [],
  );
  assert.deepEqual([out.saldoInicial, out.saldoFinal, out.diferenca], [1000, 1100, 0]);
  assert.deepEqual([nov.saldoInicial, nov.saldoFinal, nov.entradas, nov.saidas], [1100, 1050, 0, 30]);
});

test('fechamento: aponta a diferença, guarda o retrato e avisa se o extrato mudou depois', () => {
  const movs = [mov('2026-10-05', 100, 'Receita')];
  const [aberto] = montarFechamentos(movs, [pdf('01/10/2026 a 31/10/2026', 1000, 1150)], []);
  assert.equal(aberto.diferenca, -50);
  const salvo = { mes: '2026-10-01', saldo_inicial: 1000, saldo_final: 1100, entradas: 80, saidas: 0, status: 'fechado', observacao: 'ok', fechado_em: '2026-11-02' };
  const [fechado] = montarFechamentos(movs, [], [salvo]);
  assert.deepEqual([fechado.status, fechado.entradas, fechado.mudouDepois], ['fechado', 80, true]);
  const [reaberto] = montarFechamentos(movs, [], [{ ...salvo, status: 'aberto' }]);
  assert.deepEqual([reaberto.entradas, reaberto.saldoFinal, reaberto.mudouDepois], [100, 1100, false]);
});

test('fechamento: extrato que não cobre a ponta do mês não serve de saldo', () => {
  const movs = [mov('2026-10-05', 100), mov('2026-11-02', 5)];
  const [out] = montarFechamentos(movs, [pdf('01/10/2026 a 30/11/2026', 1000, 1105)], []);
  assert.equal(out.saldoInicial, 1000);
  assert.equal(out.saldoFinal, 1100, 'o final do PDF é de novembro, então calcula');
});

// ── Alertas ──
const HOJE = '2026-12-30';
const alertas = (e = {}) => montarAlertas({
  hoje: HOJE, recebiveis: [], projetos: [], custosFixos: [], contas: [], movs: [], temCategoria: true, ...e,
});
const um = (lista, id) => lista.find(a => a.id === id);
const projeto = (extra = {}) => ({
  project_id: 'p1', nome: 'Projeto Teste', status_titulo: 'pagamento_recebido',
  data_recebimento_negociada: null, data_recebido: '2026-12-01', cancelado_em: null, ...extra,
});

test('nada para alertar', () => {
  assert.deepEqual(alertas(), []);
});

test('recebível vencido: parcelas em aberto e projetos com data negociada vencida', () => {
  const a = um(alertas({
    recebiveis: [
      { total_amount: 100, received_amount: 40, due_date: '2026-12-29', status: 'nf_emitida' },
      { total_amount: 100, received_amount: 0, due_date: HOJE, status: 'aguardando' },
      { total_amount: 100, received_amount: 0, due_date: '2026-01-01', status: 'recebido' },
    ],
    projetos: [
      projeto({ status_titulo: 'esperando_pagamento', data_recebimento_negociada: '2026-12-01' }),
      projeto({ status_titulo: 'esperando_pagamento', data_recebimento_negociada: '2026-12-01', cancelado_em: '2026-12-02' }),
    ],
  }), 'recebivel_vencido');
  assert.equal(a.quantidade, 2);
  assert.match(a.detalhe, /1 parcela em aberto \(R\$\s*60,00\) e 1 projeto/);
});

test('recebido com data futura, sem data, impossível ou com tudo cancelado', () => {
  const a = um(alertas({
    recebiveis: [
      { description: 'Parcela Teste', total_amount: 1, received_amount: 1, due_date: HOJE, status: 'recebido', received_at: '2027-01-02T12:00:00Z' },
      { project_id: 'p5', total_amount: 1, received_amount: 0, due_date: HOJE, status: 'cancelado' },
    ],
    projetos: [
      projeto({ nome: 'Futuro', data_recebido: '2027-01-01' }),
      projeto({ nome: 'Sem data', data_recebido: null }),
      projeto({ nome: 'Antigo', data_recebido: '2019-12-31' }),
      projeto({ nome: 'Cancelado', project_id: 'p5' }),
      projeto({ nome: 'Certo' }),
    ],
  }), 'recebido_incoerente');
  assert.equal(a.quantidade, 5);
  assert.ok(!a.itens.join(' ').includes('Certo'));
});

test('custo fixo: conta com valor diferente, débito parecido e débito ausente, sem o mês corrente', () => {
  const movs = [
    mov('2026-09-10', -1000, 'Aluguel/estrutura'),
    mov('2026-10-10', -1030, 'Aluguel/estrutura'),
    mov('2026-11-10', -5, 'Outros'),
    mov('2026-12-10', -5, 'Outros'),
  ];
  const a = um(alertas({
    movs, custosFixos: [custo()],
    contas: [{ amount: 1100, due_date: '2026-09-10', status: 'pago', fixed_cost_id: 'f1', competencia: '2026-09-01' }],
  }), 'custo_fixo');
  assert.equal(a.quantidade, 3);
  assert.match(a.itens[0], /valor diferente em set\/26, out\/26; sem débito correspondente em nov\/26\./);
  assert.match(a.detalhe, /cartão/);
});

test('custo fixo com débito igual, ou parecido de outra categoria, não vira "valor diferente"', () => {
  assert.equal(um(alertas({ movs: [mov('2026-11-10', -1000)], custosFixos: [custo()] }), 'custo_fixo'), undefined);
  const a = um(alertas({ movs: [mov('2026-11-10', -1030, 'Impostos')], custosFixos: [custo()] }), 'custo_fixo');
  assert.match(a.itens[0], /sem débito correspondente em nov\/26/);
});

test('saída grande sem categoria: a partir do limite, só débito', () => {
  const L = CATEGORIA_DESPESA_LIMITE_SAIDA_GRANDE;
  const a = um(alertas({ movs: [mov('2026-11-01', -L), mov('2026-11-02', -(L - 0.01)), mov('2026-11-03', L), mov('2026-11-04', -L * 2, TRANSF)] }), 'saida_sem_categoria');
  assert.equal(a.quantidade, 1);
});

test('imposto do mês: um pagamento basta; mês sem movimentação e mês corrente não alertam', () => {
  const movs = [
    mov('2026-09-20', -10, 'Impostos'), mov('2026-10-01', -10, 'Outros'), mov('2026-12-01', -10, 'Outros'),
    mov('2026-08-01', -10, 'Outros', { origem: 'manual' }),
  ];
  assert.deepEqual(mesesCobertosPeloExtrato(movs, HOJE), ['2026-09', '2026-10']);
  const a = um(alertas({ movs }), 'imposto_ausente');
  assert.deepEqual(a.itens, ['out/26']);
});

test('sem a coluna de categoria, os alertas que dependem dela ficam de fora', () => {
  const ids = alertas({ movs: [mov('2026-11-01', -99999)], temCategoria: false }).map(a => a.id);
  assert.deepEqual(ids, []);
});
