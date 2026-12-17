// Rodar: node --test scripts/testes/analiseMovimentacoes.test.mjs
// Análises pelo extrato: totais, por categoria, por ICP e evolução mensal (com mês vazio zerado). Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analisarMovimentacoes } from '../../src/lib/analiseMovimentacoes.ts';

const movs = [
  { data: '2026-10-05', valor: 1000, categoria: 'Filme', icp: 'icp_1' },
  { data: '2026-10-20', valor: -400.1, categoria: 'Filme', icp: 'icp_1' },
  { data: '2026-10-21', valor: -0.2, categoria: null, icp: null },
  { data: '2026-12-02', valor: '500.50', categoria: 'Live', icp: 'icp_2' },
  { data: '2026-12-03', valor: -100, categoria: 'Lumos ADM', icp: null },
  { data: '2026-12-04', valor: 0.1, categoria: null, icp: 'icp_1' },
];

test('totais: entradas e saídas pelo sinal do valor, resultado é a soma', () => {
  const a = analisarMovimentacoes(movs);
  assert.equal(a.totais.entradas, 1500.6);
  assert.equal(a.totais.saidas, 500.3);
  assert.equal(a.totais.resultado, 1000.3);
  assert.equal(a.totais.qtd, 6);
});

test('soma em centavos: 0,1 + 0,2 não vira 0,30000000000000004', () => {
  const a = analisarMovimentacoes([
    { data: '2026-01-01', valor: 0.1, categoria: null, icp: null },
    { data: '2026-01-01', valor: 0.2, categoria: null, icp: null },
  ]);
  assert.equal(a.totais.entradas, 0.3);
});

test('categoria: 5 linhas na ordem fixa, mesmo as zeradas', () => {
  const a = analisarMovimentacoes(movs);
  assert.deepEqual(a.porCategoria.map(l => l.rotulo), ['Filme', 'Live', 'Digital', 'Lumos ADM', 'Sem categoria']);
  const filme = a.porCategoria[0];
  assert.equal(filme.entradas, 1000);
  assert.equal(filme.saidas, 400.1);
  assert.equal(filme.resultado, 599.9);
  assert.equal(filme.qtd, 2);
  const digital = a.porCategoria[2];
  assert.equal(digital.entradas + digital.saidas + digital.qtd, 0);
  const sem = a.porCategoria[4];
  assert.equal(sem.qtd, 2);
  assert.equal(sem.entradas, 0.1);
  assert.equal(sem.saidas, 0.2);
});

test('% das entradas: parte das entradas do período; soma das linhas fecha em 100', () => {
  const a = analisarMovimentacoes(movs);
  const soma = a.porCategoria.reduce((s, l) => s + l.pctEntradas, 0);
  assert.ok(Math.abs(soma - 100) < 1e-9);
  assert.ok(Math.abs(a.porCategoria[0].pctEntradas - (1000 / 1500.6) * 100) < 1e-9);
});

test('% das entradas é 0 quando o período não tem entrada (sem dividir por zero)', () => {
  const a = analisarMovimentacoes([{ data: '2026-01-01', valor: -10, categoria: 'Filme', icp: null }]);
  assert.ok(a.porCategoria.every(l => l.pctEntradas === 0));
});

test('ICP: Parceiro, 360 e Sem classificação, com os rótulos novos', () => {
  const a = analisarMovimentacoes(movs);
  assert.deepEqual(a.porIcp.map(l => l.rotulo), ['Parceiro', '360', 'Sem classificação']);
  assert.equal(a.porIcp[0].entradas, 1000.1);
  assert.equal(a.porIcp[0].saidas, 400.1);
  assert.equal(a.porIcp[1].entradas, 500.5);
  assert.equal(a.porIcp[2].saidas, 100.2);
});

test('valor desconhecido (categoria/ICP fora da lista) cai em "Sem"', () => {
  const a = analisarMovimentacoes([{ data: '2026-01-01', valor: 5, categoria: 'Outra', icp: 'icp_9' }]);
  assert.equal(a.porCategoria[4].entradas, 5);
  assert.equal(a.porIcp[2].entradas, 5);
});

test('aviso de sem categoria: quantidade e volume movimentado', () => {
  const a = analisarMovimentacoes(movs);
  assert.equal(a.semCategoria.qtd, 2);
  assert.equal(a.semCategoria.valor, 0.3);
});

test('evolução mensal: mês vazio no meio aparece zerado', () => {
  const a = analisarMovimentacoes(movs);
  assert.deepEqual(a.porMes.map(m => m.rotulo), ['out/26', 'nov/26', 'dez/26']);
  const nov = a.porMes[1];
  assert.equal(nov.entradas + nov.saidas + nov.qtd, 0);
  assert.equal(a.porMes[0].resultado, 599.7);
  assert.equal(a.porMes[2].entradas, 500.6);
});

test('a soma dos meses bate com os totais', () => {
  const a = analisarMovimentacoes(movs);
  const somaMes = a.porMes.reduce((s, m) => s + Math.round(m.resultado * 100), 0);
  assert.equal(somaMes, Math.round(a.totais.resultado * 100));
});

test('virada de ano na evolução mensal', () => {
  const a = analisarMovimentacoes([
    { data: '2026-11-30', valor: 1, categoria: null, icp: null },
    { data: '2027-02-01', valor: 1, categoria: null, icp: null },
  ]);
  assert.deepEqual(a.porMes.map(m => m.rotulo), ['nov/26', 'dez/26', 'jan/27', 'fev/27']);
});

test('lista vazia: zeros, linhas fixas e nenhum mês', () => {
  const a = analisarMovimentacoes([]);
  assert.equal(a.totais.qtd, 0);
  assert.equal(a.porCategoria.length, 5);
  assert.equal(a.porIcp.length, 3);
  assert.deepEqual(a.porMes, []);
  assert.equal(a.semCategoria.qtd, 0);
});
