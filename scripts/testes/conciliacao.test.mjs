// Testes da regra de conciliação (src/lib/conciliacaoCore.ts). Dados fictícios.
// Rodar: node --test scripts/testes/conciliacao.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emCentavos, somarReais, restanteDaMov, dataLocal, diasEntre, normalizarNome, tokensRelevantes, nomesBatem,
  valorDoItem, saldoDoItem, sugerirConciliacoes, situacaoDoItem, situacaoDoItemConciliavel, estadoDoLado,
  resumoDoProjeto, resumoDaView,
} from '../../src/lib/conciliacaoCore.ts';

const CTX = { ultimoExtrato: '2026-11-30', hoje: '2026-12-17' };

const mov = (o = {}) => ({
  id: 'm1', data: '2026-06-10', tipo: 'credito', valor: 5000, identificacao: 'TRANSFERENCIA RECEBIDA', project_id: null, ...o,
});
const parcela = (o = {}) => ({
  kind: 'parcela', id: 'p1', project_id: 'pr1', cliente: 'Cliente Alfa Ltda', status: 'recebido',
  total_amount: 5000, received_amount: 5000, due_date: '2026-06-05', received_at: '2026-06-10T15:00:00Z', conciliado: 0, ...o,
});
const custo = (o = {}) => ({
  kind: 'custo', id: 'c1', project_id: 'pr1', fornecedor: 'Locadora Beta', description: 'Locação', amount: 800,
  status: 'pago', paid_at: '2026-06-10T15:00:00Z', payment_due_date: '2026-06-12', cost_date: '2026-06-01', conciliado: 0, ...o,
});

// ── centavos ────────────────────────────────────────────────────────────────

test('soma em centavos: 0,1 + 0,2 = 0,3 e o restante da movimentação não vaza float', () => {
  assert.equal(0.1 + 0.2 === 0.3, false); // o float erra
  assert.equal(somarReais([0.1, 0.2]), 0.3);
  assert.equal(emCentavos('1234.565'), 123457);
  assert.equal(emCentavos(null), 0);
  assert.equal(restanteDaMov({ valor: -10 }, [0.1, 0.2, '3.30']), 6.4);
  assert.equal(restanteDaMov({ valor: 1 }, [5]), 0);
});

test('datas: timestamp vira o dia de São Paulo e diasEntre conta dias corridos', () => {
  assert.equal(dataLocal('2026-06-10'), '2026-06-10');
  assert.equal(dataLocal('2026-06-11T01:30:00Z'), '2026-06-10'); // 22h30 do dia 10 em São Paulo
  assert.equal(dataLocal(null), null);
  assert.equal(diasEntre('2026-06-10', '2026-06-13'), 3);
  assert.equal(diasEntre('2026-06-13', '2026-06-10'), -3);
});

// ── nomes ───────────────────────────────────────────────────────────────────

test('nomes: sem acento, caixa e sufixos (Ltda, S.A., ME); palavras genéricas não contam', () => {
  assert.equal(normalizarNome('Água & Luz Comércio Ltda.'), 'agua luz comercio');
  assert.equal(normalizarNome('ACME S.A.'), 'acme');
  assert.equal(normalizarNome('Studio Zeta ME'), 'studio zeta');
  assert.deepEqual(tokensRelevantes('Produções Lumos Filmes Ltda'), []);
  assert.equal(nomesBatem('PIX CLIENTE ALFA LTDA', 'Cliente Alfa'), true);
  assert.equal(nomesBatem('PIX João Açaí', 'joao acai ME'), true);
  assert.equal(nomesBatem('SOCIEDADE EDUCA', 'Rede Gama'), false);
  assert.equal(nomesBatem('Locadora Beta', 'LOCADORA BETA S.A.'), true);
  assert.equal(nomesBatem('Edu', 'Educacional Delta'), false); // 3 letras não valem prefixo
  assert.equal(nomesBatem('EDUCACIONAL DELT', 'Educacional Delta'), true); // PDF truncado
  assert.equal(nomesBatem(null, 'Alfa'), false);
});

// ── pontuação ───────────────────────────────────────────────────────────────

test('valor exato com data e projeto: pontuação máxima de valor+data+projeto e faixa Alta', () => {
  const [s] = sugerirConciliacoes(mov({ project_id: 'pr1' }), [parcela()]);
  assert.equal(s.pontuacao, 60 + 20 + 15); // sem nome: identificação não cita o cliente
  assert.equal(s.faixa, 'alta');
  assert.deepEqual(s.motivos, ['valor exato', 'mesma data', 'mesmo projeto']);
  assert.equal(s.saldo, 5000);
});

test('valor: exato ±R$ 0,01 = 60; até 1% = 35; até 5% = 15; acima disso fora', () => {
  const cands = (valorMov) => sugerirConciliacoes(mov({ valor: valorMov, project_id: 'pr1' }), [parcela()]);
  assert.equal(cands(5000.01)[0].pontuacao, 95); // ±0,01 vale exato
  assert.equal(cands(4999.99)[0].pontuacao, 95);
  assert.equal(cands(4960)[0].pontuacao, 35 + 20 + 15); // 0,8%
  assert.equal(cands(4800)[0].pontuacao, 15 + 20 + 15); // 4%
  assert.equal(cands(4700).length, 0); // 6%: pagamento parcial vai pelo modo manual
});

test('abaixo de 50 não aparece: 5% de diferença só com data longe e sem projeto', () => {
  const longe = parcela({ received_at: '2026-04-01T12:00:00Z', due_date: '2026-04-01' });
  assert.equal(sugerirConciliacoes(mov({ valor: 4800 }), [longe]).length, 0); // 15
  assert.equal(sugerirConciliacoes(mov({ valor: 4800 }), [parcela()]).length, 0); // 15 + 20 = 35
  assert.equal(sugerirConciliacoes(mov({ valor: 4800, project_id: 'pr1' }), [parcela()]).length, 1); // 15 + 20 + 15 = 50
});

test('janelas de data: 0–1 dia = 20, ≤3 = 15, ≤7 = 10, ≤15 = 5, senão 0, com o rótulo certo', () => {
  const pontosData = (dataMov) => {
    const r = sugerirConciliacoes(mov({ data: dataMov }), [parcela()]);
    return r.length ? r[0].pontuacao - 60 : null;
  };
  assert.equal(pontosData('2026-06-10'), 20);
  assert.equal(pontosData('2026-06-11'), 20);
  assert.equal(pontosData('2026-06-13'), 15);
  assert.equal(pontosData('2026-06-17'), 10);
  assert.equal(pontosData('2026-06-25'), 5);
  assert.equal(pontosData('2026-08-01'), 0);
  const [s] = sugerirConciliacoes(mov({ data: '2026-06-12' }), [parcela()]);
  assert.ok(s.motivos.includes('2 dias depois'));
  const [t] = sugerirConciliacoes(mov({ data: '2026-06-09' }), [parcela()]);
  assert.ok(t.motivos.includes('1 dia antes'));
});

test('parcela em aberto compara com o vencimento; custo usa a data mais próxima entre pago, vencimento e custo', () => {
  const aberta = parcela({ status: 'nf_emitida', received_amount: 0, received_at: null, due_date: '2026-06-12' });
  assert.equal(sugerirConciliacoes(mov({ data: '2026-06-12' }), [aberta])[0].pontuacao, 80);
  const c = custo({ paid_at: null, payment_due_date: '2026-06-20', cost_date: '2026-06-09', status: 'pendente' });
  const r = sugerirConciliacoes(mov({ tipo: 'debito', valor: -800, data: '2026-06-10' }), [c]);
  assert.equal(r[0].pontuacao, 60 + 20); // cost_date a 1 dia
});

test('projeto: igual +15, mov sem projeto 0, projeto diferente descarta; item sem projeto passa', () => {
  assert.equal(sugerirConciliacoes(mov({ project_id: 'pr1' }), [parcela()])[0].pontuacao, 95);
  assert.equal(sugerirConciliacoes(mov({ project_id: null }), [parcela()])[0].pontuacao, 80);
  assert.equal(sugerirConciliacoes(mov({ project_id: 'pr2' }), [parcela()]).length, 0);
  assert.equal(sugerirConciliacoes(mov({ project_id: 'pr2' }), [parcela({ project_id: null })])[0].pontuacao, 80);
});

test('nome do cliente e do fornecedor entram com +10 (acento, caixa e Ltda não atrapalham)', () => {
  const m = mov({ identificacao: 'PIX CLIENTE ALFA LTDA', project_id: 'pr1' });
  const [s] = sugerirConciliacoes(m, [parcela()]);
  assert.ok(s.motivos.includes('nome do cliente bate'));
  assert.equal(s.pontuacao, 100); // 60 + 20 + 15 + 10 = 105, limitado a 100
  const d = mov({ tipo: 'debito', valor: -800, identificacao: 'LOCADORA BETA S.A.' });
  const [t] = sugerirConciliacoes(d, [custo()]);
  assert.ok(t.motivos.includes('nome do fornecedor bate'));
  assert.equal(t.pontuacao, 60 + 20 + 10);
});

test('faixa: Alta ≥ 80, Média de 50 a 79', () => {
  const [alta] = sugerirConciliacoes(mov(), [parcela()]);
  assert.equal(alta.pontuacao, 80);
  assert.equal(alta.faixa, 'alta');
  const [media] = sugerirConciliacoes(mov({ data: '2026-06-30' }), [parcela()]); // 60 + 0
  assert.equal(media.pontuacao, 60);
  assert.equal(media.faixa, 'media');
});

test('crédito só vê parcelas e débito só vê custos; o sinal do valor não importa na comparação', () => {
  assert.equal(sugerirConciliacoes(mov(), [custo({ amount: 5000 })]).length, 0);
  assert.equal(sugerirConciliacoes(mov({ tipo: 'debito', valor: -800 }), [parcela({ total_amount: 800, received_amount: 800 })]).length, 0);
  assert.equal(sugerirConciliacoes(mov({ tipo: 'debito', valor: -800 }), [custo()]).length, 1);
  assert.equal(sugerirConciliacoes(mov({ tipo: 'debito', valor: 800 }), [custo()]).length, 1); // sinal trocado também casa
  assert.equal(sugerirConciliacoes(mov({ valor: 0 }), [parcela()]).length, 0);
});

test('o saldo desconta o que já está conciliado; sem saldo não é candidato', () => {
  const metade = parcela({ conciliado: 3000 });
  assert.equal(saldoDoItem(metade), 200000); // centavos
  assert.equal(sugerirConciliacoes(mov({ valor: 2000 }), [metade])[0].saldo, 2000);
  assert.equal(sugerirConciliacoes(mov({ valor: 5000 }), [metade]).length, 0); // 5000 contra saldo 2000
  assert.equal(sugerirConciliacoes(mov(), [parcela({ conciliado: 5000 })]).length, 0);
  assert.equal(sugerirConciliacoes(mov(), [parcela({ conciliado: 5000.004 })]).length, 0);
});

test('parcela cancelada é excluída', () => {
  assert.equal(sugerirConciliacoes(mov(), [parcela({ status: 'cancelado' })]).length, 0);
});

test('recebida vale o received_amount (proposta em dólar); aberta vale o total', () => {
  assert.equal(valorDoItem(parcela({ total_amount: 1000, received_amount: 5400 })), 5400);
  assert.equal(valorDoItem(parcela({ status: 'nf_emitida', total_amount: 1000, received_amount: 0 })), 1000);
  assert.equal(valorDoItem(parcela({ status: 'recebido', total_amount: 1000, received_amount: null })), 1000);
  assert.equal(sugerirConciliacoes(mov({ valor: 5400 }), [parcela({ total_amount: 1000, received_amount: 5400 })]).length, 1);
});

test('ordem: pontuação, depois menor distância de data; no máximo 5', () => {
  const lista = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) =>
    parcela({ id, received_at: `2026-06-${String(10 + (i % 2)).padStart(2, '0')}T12:00:00Z` }));
  const r = sugerirConciliacoes(mov(), lista);
  assert.equal(r.length, 5);
  assert.ok(r.every((s, i) => i === 0 || r[i - 1].pontuacao >= s.pontuacao));
  const mista = sugerirConciliacoes(mov({ project_id: 'pr1' }), [
    parcela({ id: 'x', project_id: null, received_at: '2026-06-10T12:00:00Z' }),
    parcela({ id: 'y', project_id: 'pr1', received_at: '2026-06-12T12:00:00Z' }),
  ]);
  assert.equal(mista[0].item.id, 'y'); // 60+15+15 = 90 contra 80
});

// ── situação do item ────────────────────────────────────────────────────────

test('situacaoDoItem cobre todos os estados', () => {
  const quitado = (data, valor = 1000) => ({ quitado: true, valor, data });
  assert.equal(situacaoDoItem(quitado('2026-06-10'), 1000, CTX), 'conciliado');
  assert.equal(situacaoDoItem(quitado('2026-06-10'), 999.995, CTX), 'conciliado'); // ±R$ 0,01
  assert.equal(situacaoDoItem(quitado('2026-06-10'), 400, CTX), 'parcial');
  assert.equal(situacaoDoItem(quitado('2026-06-10'), 0, CTX), 'sem_extrato');
  assert.equal(situacaoDoItem(quitado('2026-11-30'), 0, CTX), 'sem_extrato'); // no dia do último extrato ainda cobra
  assert.equal(situacaoDoItem(quitado('2026-12-10'), 0, CTX), 'aguardando_extrato'); // depois do último extrato, ainda passado
  assert.equal(situacaoDoItem(quitado('2027-01-10'), 0, CTX), 'data_futura');
  assert.equal(situacaoDoItem(quitado('2026-12-17'), 0, CTX), 'aguardando_extrato'); // hoje não é futuro
  assert.equal(situacaoDoItem(quitado('2026-06-10'), 0, { ultimoExtrato: null, hoje: CTX.hoje }), 'aguardando_extrato');
  assert.equal(situacaoDoItem({ quitado: false, valor: 1000, data: null }, 0, CTX), 'em_aberto');
  assert.equal(situacaoDoItem({ quitado: false, valor: 1000, data: null }, 1000, CTX), 'extrato_sem_item');
  assert.equal(situacaoDoItem(quitado('2027-01-10'), 1000, CTX), 'conciliado'); // extrato confirma: vale mais que a data
});

test('situacaoDoItemConciliavel usa received_at/paid_at no fuso de São Paulo', () => {
  assert.equal(situacaoDoItemConciliavel(parcela({ received_at: '2027-01-10T15:00:00Z' }), CTX), 'data_futura');
  assert.equal(situacaoDoItemConciliavel(parcela({ received_at: '2026-12-10T15:00:00Z' }), CTX), 'aguardando_extrato');
  assert.equal(situacaoDoItemConciliavel(parcela({ conciliado: 5000 }), CTX), 'conciliado');
  assert.equal(situacaoDoItemConciliavel(parcela({ status: 'aguardando', received_at: null }), CTX), 'em_aberto');
  assert.equal(situacaoDoItemConciliavel(custo({ conciliado: 800 }), CTX), 'conciliado');
  assert.equal(situacaoDoItemConciliavel(custo({ status: 'pendente', paid_at: null }), CTX), 'em_aberto');
});

// ── indicador do projeto ────────────────────────────────────────────────────

const item = (o = {}) => ({ id: 'i', quitado: true, valor: 1000, data: '2026-06-10', conciliado: 0, ...o });
const resumo = (parcelas, custos = [], extra = {}) =>
  resumoDoProjeto({ parcelas, custos, entradasVinculadas: 0, saidasVinculadas: 0, ...CTX, ...extra });

test('projeto sem movimentação vinculada e sem item: estado neutro "Sem movimentações vinculadas"', () => {
  const r = resumo([], []);
  assert.equal(r.recebido.estado, 'sem_vinculo');
  assert.equal(r.recebido.tom, 'neutral');
  assert.equal(r.recebido.rotulo, 'Sem movimentações vinculadas');
  assert.equal(r.pago.estado, 'sem_vinculo');
  assert.equal(r.pendentes, 0);
});

test('itens quitados sem extrato ligado: "N pendentes de conciliar", cinza, nunca vermelho', () => {
  const r = resumo([item({ id: 'a' }), item({ id: 'b' })], [item({ id: 'c', valor: 300 })]);
  assert.equal(r.recebido.estado, 'pendentes');
  assert.equal(r.recebido.tom, 'neutral');
  assert.equal(r.recebido.rotulo, '2 pendentes de conciliar');
  assert.equal(r.pago.rotulo, '1 pendente de conciliar');
  assert.equal(r.pendentes, 3);
  assert.match(r.recebido.tooltip, /Projeto: .*2\.000,00.* · Extrato vinculado: .*0,00/);
});

test('tudo conciliado e valor igual: Conciliado (ok)', () => {
  const r = resumo([item({ id: 'a', valor: 1000, conciliado: 1000 }), item({ id: 'b', valor: 500, conciliado: 500 })],
    [item({ valor: 300, conciliado: 300 })]);
  assert.equal(r.recebido.estado, 'conciliado');
  assert.equal(r.recebido.tom, 'ok');
  assert.equal(r.recebido.projeto, 1500);
  assert.equal(r.recebido.extrato, 1500);
  assert.equal(r.recebido.diferenca, 0);
  assert.equal(r.pago.estado, 'conciliado');
});

test('conciliado + algum pendente continua "pendentes" (falta ligar, não é divergência)', () => {
  const r = resumo([item({ id: 'a', conciliado: 1000 }), item({ id: 'b' })]);
  assert.equal(r.recebido.estado, 'pendentes');
  assert.equal(r.recebido.tom, 'neutral');
});

test('movimentação vinculada com valor diferente do projeto: Divergente, vermelho se a diferença é grande', () => {
  const r = resumo([item({ valor: 1000, conciliado: 1000 })], [], { entradasVinculadas: 1400 });
  assert.equal(r.recebido.estado, 'divergente');
  assert.equal(r.recebido.tom, 'danger');
  assert.equal(r.recebido.diferenca, -400);
  assert.match(r.recebido.tooltip, /a mais no extrato/);
  const pequena = resumo([item({ valor: 1000, conciliado: 1000 })], [], { entradasVinculadas: 1020 });
  assert.equal(pequena.recebido.estado, 'divergente');
  assert.equal(pequena.recebido.tom, 'warn'); // 2% de diferença
});

test('movimentação vinculada igual ao valor do projeto, ainda sem ligação por item: pendentes (não Conciliado)', () => {
  const r = resumo([item({ valor: 1000 })], [], { entradasVinculadas: 1000 });
  assert.equal(r.recebido.estado, 'pendentes');
});

test('entrada vinculada e projeto sem nada recebido: Divergente (o extrato tem dinheiro que o projeto não registra)', () => {
  const r = resumo([], [], { entradasVinculadas: 2500 });
  assert.equal(r.recebido.estado, 'divergente');
  assert.equal(r.recebido.diferenca, -2500);
});

test('item conciliado só em parte: Divergente (aviso, não vermelho)', () => {
  const r = resumo([item({ valor: 1000, conciliado: 600 })]);
  assert.equal(r.recebido.estado, 'divergente');
  assert.equal(r.recebido.tom, 'warn');
});

test('recebida depois do último extrato: Aguardando extrato; data no futuro: Divergente (anomalia, não valor)', () => {
  const aguarda = resumo([item({ data: '2026-12-10' })]);
  assert.equal(aguarda.recebido.estado, 'aguardando');
  assert.equal(aguarda.recebido.tom, 'neutral');
  assert.equal(aguarda.pendentes, 0);
  const futura = resumo([item({ data: '2027-01-10' })]);
  assert.equal(futura.recebido.estado, 'divergente');
  assert.equal(futura.recebido.tom, 'warn');
  assert.match(futura.recebido.tooltip, /no futuro/);
  assert.equal(futura.recebido.diferenca, 0); // o valor do item nem entra na comparação
});

test('aguardando extrato não vira divergência de valor quando o resto já bate', () => {
  const r = resumo([item({ id: 'a', valor: 1000, conciliado: 1000 }), item({ id: 'b', valor: 700, data: '2026-12-10' })]);
  assert.equal(r.recebido.estado, 'aguardando');
  assert.equal(r.recebido.projeto, 1700);
  assert.equal(r.recebido.diferenca, 0);
});

test('ligação em item que Projetos não marca como recebido/pago: Divergente (extrato sem item)', () => {
  const r = resumo([item({ quitado: false, conciliado: 1000 })]);
  assert.equal(r.recebido.estado, 'divergente');
  assert.match(r.recebido.tooltip, /não está quitado/);
});

test('resumoDaView dá o mesmo resultado que resumoDoProjeto para o mesmo projeto', () => {
  const porItens = resumo([item({ id: 'a', valor: 1000, conciliado: 1000 }), item({ id: 'b', valor: 500 })],
    [item({ id: 'c', valor: 300, conciliado: 300 })], { entradasVinculadas: 1000, saidasVinculadas: 300 });
  const porView = resumoDaView({
    project_id: 'pr1',
    recebido_projeto: '1500.00', recebido_conciliado: '1000.00', entradas_vinculadas: '1000.00',
    pago_projeto: '300.00', pago_conciliado: '300.00', saidas_vinculadas: '300.00',
    parcelas_recebidas_sem_extrato: 1, custos_pagos_sem_extrato: 0,
    recebido_comparavel: '1500.00', parcelas_aguardando_extrato: 0, parcelas_data_futura: 0, parcelas_parciais: 0,
    conciliacoes_em_parcelas_abertas: 0, pago_comparavel: '300.00', custos_aguardando_extrato: 0, custos_data_futura: 0,
    custos_parciais: 0, conciliacoes_em_custos_abertos: 0,
  });
  assert.deepEqual(porView, porItens);
  assert.equal(porView.recebido.estado, 'pendentes');
  assert.equal(porView.pago.estado, 'conciliado');
});

test('estadoDoLado: o extrato vale o maior entre o conciliado e o vinculado; a diferença sai no tooltip', () => {
  const base = { semExtrato: 0, aguardando: 0, dataFutura: 0, parciais: 0, extratoSemItem: 0 };
  // movimentação conciliada sem ter o projeto marcado (vinculado menor): vale o conciliado
  const a = estadoDoLado({ projeto: 1000, conciliado: 1000, comparavel: 1000, vinculado: 800, ...base });
  assert.equal(a.estado, 'conciliado');
  assert.equal(a.extrato, 1000);
  // extrato com menos do que o projeto diz
  const b = estadoDoLado({ projeto: 1000, conciliado: 0, comparavel: 1000, vinculado: 800, ...base });
  assert.equal(b.estado, 'divergente');
  assert.equal(b.diferenca, 200);
  assert.match(b.tooltip, /R\$\s?1\.000,00 · Extrato vinculado: R\$\s?800,00 · diferença de R\$\s?200,00 a menos no extrato/);
});
