// Rodar: node --test scripts/testes/saldoExtrato.test.mjs
// Saldo do Dashboard: vale o extrato do período mais recente, não o último importado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escolherSaldoMaisRecente, lerPeriodo } from '../../src/lib/saldoExtratoCore.ts';

// Ordem de importação embaralhada, como a de produção: o último importado é o período mais antigo.
const embaralhado = [
  { saldo_final: 100, periodo: '01/09/2026 a 01/10/2026', created_at: '2026-12-07T10:00:00Z' },
  { saldo_final: 178044.15, periodo: '01/11/2026 a 01/12/2026', created_at: '2026-12-07T10:01:00Z' },
  { saldo_final: 200, periodo: '01/08/2026 a 01/09/2026', created_at: '2026-12-07T10:02:00Z' },
  { saldo_final: 245935.19, periodo: '01/10/2026 a 01/11/2026', created_at: '2026-12-07T10:03:00Z' },
];

test('lerPeriodo lê início e fim, e recusa o que não é do formato do extrato', () => {
  assert.deepEqual(lerPeriodo('01/11/2026 a 01/12/2026'), { inicio: 20261101, fim: 20261201 });
  assert.equal(lerPeriodo(null), null);
  assert.equal(lerPeriodo(''), null);
  assert.equal(lerPeriodo('novembro/2026'), null);
  assert.equal(lerPeriodo('01/13/2026 a 01/12/2026'), null);
});

test('ordem embaralhada: escolhe o período mais recente, não o último importado', () => {
  assert.deepEqual(escolherSaldoMaisRecente(embaralhado), { valor: 178044.15, quando: '01/11/2026 a 01/12/2026' });
});

test('a ordem de entrada não muda o resultado', () => {
  assert.equal(escolherSaldoMaisRecente([...embaralhado].reverse())?.valor, 178044.15);
});

test('período virando o ano: dezembro/2026 a janeiro/2027 vence novembro/2026', () => {
  const r = escolherSaldoMaisRecente([
    { saldo_final: 1, periodo: '01/12/2026 a 01/01/2027', created_at: '2026-12-01T00:00:00Z' },
    { saldo_final: 2, periodo: '01/11/2026 a 01/12/2026', created_at: '2026-12-09T00:00:00Z' },
  ]);
  assert.equal(r?.valor, 1);
});

test('período nulo ou inválido fica atrás de quem tem período, mesmo sendo mais novo', () => {
  const r = escolherSaldoMaisRecente([
    { saldo_final: 10, periodo: null, created_at: '2026-12-20T00:00:00Z' },
    { saldo_final: 20, periodo: 'lixo', created_at: '2026-12-21T00:00:00Z' },
    { saldo_final: 30, periodo: '01/05/2026 a 01/06/2026', created_at: '2026-01-01T00:00:00Z' },
  ]);
  assert.equal(r?.valor, 30);
});

test('só períodos inválidos: vale o created_at mais novo (e quando fica vazio)', () => {
  const r = escolherSaldoMaisRecente([
    { saldo_final: 10, periodo: null, created_at: '2026-12-01T00:00:00Z' },
    { saldo_final: 20, periodo: null, created_at: '2026-12-05T00:00:00Z' },
  ]);
  assert.deepEqual(r, { valor: 20, quando: '' });
});

test('empate de período: desempata pelo created_at mais novo', () => {
  const r = escolherSaldoMaisRecente([
    { saldo_final: 1, periodo: '01/11/2026 a 01/12/2026', created_at: '2026-12-07T10:00:00Z' },
    { saldo_final: 2, periodo: '01/11/2026 a 01/12/2026', created_at: '2026-12-08T10:00:00Z' },
  ]);
  assert.equal(r?.valor, 2);
});

test('mesmo fim, início diferente: vale o início mais recente', () => {
  const r = escolherSaldoMaisRecente([
    { saldo_final: 1, periodo: '01/10/2026 a 01/12/2026', created_at: '2026-12-09T00:00:00Z' },
    { saldo_final: 2, periodo: '15/11/2026 a 01/12/2026', created_at: '2026-12-01T00:00:00Z' },
  ]);
  assert.equal(r?.valor, 2);
});

test('lista vazia, nula ou sem saldo_final: null; saldo zero e texto numérico valem', () => {
  assert.equal(escolherSaldoMaisRecente([]), null);
  assert.equal(escolherSaldoMaisRecente(null), null);
  assert.equal(escolherSaldoMaisRecente([{ saldo_final: null, periodo: '01/11/2026 a 01/12/2026', created_at: null }]), null);
  assert.equal(escolherSaldoMaisRecente([{ saldo_final: 0, periodo: '01/11/2026 a 01/12/2026', created_at: null }])?.valor, 0);
  assert.equal(escolherSaldoMaisRecente([{ saldo_final: '178044.15', periodo: null, created_at: null }])?.valor, 178044.15);
});
