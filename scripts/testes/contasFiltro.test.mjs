// Rodar: node --test scripts/testes/contasFiltro.test.mjs
// Contas > Projeto: o que entra em A Pagar e A Receber depois da reforma do Financeiro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ehContaAPagarDeProjeto, ehContaAReceberDeProjeto, saldoDaParcela, somarDias, somaVenceEmDias,
} from '../../src/lib/contasFiltro.ts';

test('A Pagar: custo de projeto não pago entra', () => {
  assert.equal(ehContaAPagarDeProjeto({ _type: 'project_cost', paid_at: null }), true);
});

test('A Pagar: custo de projeto pago sai', () => {
  assert.equal(ehContaAPagarDeProjeto({ _type: 'project_cost', paid_at: '2026-12-01T10:00:00Z' }), false);
});

test('A Pagar: payable com projeto (reembolso de projeto) entra', () => {
  assert.equal(ehContaAPagarDeProjeto({ _type: 'payable', project_id: 'p1', origem: 'reembolso', fixed_cost_id: null }), true);
});

test('A Pagar: payable sem projeto sai (conta manual e reembolso interno)', () => {
  assert.equal(ehContaAPagarDeProjeto({ _type: 'payable', project_id: null, origem: 'manual' }), false);
  assert.equal(ehContaAPagarDeProjeto({ _type: 'payable', project_id: null, origem: 'reembolso' }), false);
});

test('A Pagar: custo fixo sai mesmo se tivesse projeto', () => {
  assert.equal(ehContaAPagarDeProjeto({ _type: 'payable', project_id: 'p1', origem: 'custo_fixo' }), false);
  assert.equal(ehContaAPagarDeProjeto({ _type: 'payable', project_id: 'p1', origem: 'manual', fixed_cost_id: 'f1' }), false);
});

test('A Pagar: payable com projeto já pago sai', () => {
  assert.equal(ehContaAPagarDeProjeto({ _type: 'payable', project_id: 'p1', origem: 'reembolso', paid_at: '2026-12-02T00:00:00Z' }), false);
});

test('A Pagar: tipo desconhecido não entra', () => {
  assert.equal(ehContaAPagarDeProjeto({ project_id: 'p1' }), false);
});

test('A Receber: orçamento aprovado e não recebido entra', () => {
  for (const status of ['aguardando', 'parcial', 'inadimplente', 'emitir_nf', 'nf_emitida']) {
    assert.equal(ehContaAReceberDeProjeto({ budget_id: 'b1', status, budget: { status: 'aprovado' } }), true, status);
  }
});

test('A Receber: recebido e cancelado saem', () => {
  assert.equal(ehContaAReceberDeProjeto({ budget_id: 'b1', status: 'recebido', budget: { status: 'aprovado' } }), false);
  assert.equal(ehContaAReceberDeProjeto({ budget_id: 'b1', status: 'cancelado', budget: { status: 'aprovado' } }), false);
});

test('A Receber: orçamento em negociação, reprovado ou sem orçamento saem', () => {
  assert.equal(ehContaAReceberDeProjeto({ budget_id: 'b1', status: 'aguardando', budget: { status: 'em_negociacao' } }), false);
  assert.equal(ehContaAReceberDeProjeto({ budget_id: 'b1', status: 'aguardando', budget: { status: 'reprovado' } }), false);
  assert.equal(ehContaAReceberDeProjeto({ budget_id: null, status: 'aguardando', budget: null }), false);
  assert.equal(ehContaAReceberDeProjeto({ budget_id: 'b1', status: 'aguardando', budget: null }), false);
});

test('saldo da parcela: parcial mostra o que resta, nunca negativo', () => {
  assert.equal(saldoDaParcela({ total_amount: 1000, received_amount: 250 }), 750);
  assert.equal(saldoDaParcela({ total_amount: '1000.50', received_amount: null }), 1000.5);
  assert.equal(saldoDaParcela({ total_amount: 100, received_amount: 150 }), 0);
});

test('somarDias atravessa mês e ano sem mexer com fuso', () => {
  assert.equal(somarDias('2026-12-16', 7), '2026-12-23');
  assert.equal(somarDias('2026-12-28', 7), '2027-01-04');
  assert.equal(somarDias('2028-02-25', 7), '2028-03-03');
});

test('Vence em 7 dias: só não pagos entre hoje e hoje+7, pontas inclusas', () => {
  const itens = [
    { amount: 100, due_date: '2026-12-15' }, // ontem: atrasada, fora
    { amount: 200, due_date: '2026-12-16' }, // hoje: entra
    { amount: 300, due_date: '2026-12-23' }, // hoje+7: entra
    { amount: 400, due_date: '2026-12-24' }, // fora
    { amount: 500, due_date: '2026-12-18', paid_at: '2026-12-17T00:00:00Z' }, // pago: fora
    { amount: '50.5', due_date: '2026-12-20' }, // entra, valor em texto
    { amount: 999, due_date: null },
  ];
  assert.equal(somaVenceEmDias(itens, '2026-12-16', 7), 550.5);
});
