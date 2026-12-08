// Rodar: node --test scripts/testes/projetosParaDiaria.test.mjs
// Quais projetos o seletor da diária (aberta pela Agenda) lista.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opcoesDeProjeto } from '../../src/lib/projetosParaDiaria.ts';

const projetos = [
  { id: 'a', name: 'Campanha', code: 'TST-1', status: 'ativo', cliente: 'Cliente X' },
  { id: 'b', name: 'Produção Teste', code: '2026-231', status: 'concluido', cliente: 'Lumos' },
  { id: 'c', name: 'Sem código nem cliente', code: null, status: 'ativo', cliente: null },
];
const fmt = c => `#${c}`;

test('por padrão só os ativos (encerrados ficam de fora)', () => {
  assert.deepEqual(opcoesDeProjeto(projetos, false, null, fmt).map(o => o.value), ['a', 'c']);
});
test('"mostrar encerrados" inclui os concluídos, marcados como encerrado', () => {
  const o = opcoesDeProjeto(projetos, true, null, fmt);
  assert.deepEqual(o.map(x => x.value), ['a', 'b', 'c']);
  assert.equal(o[1].label, '#2026-231 · Produção Teste — Lumos (encerrado)');
});
test('rótulo: código, nome e cliente; partes que não existem saem sem sobra', () => {
  const o = opcoesDeProjeto(projetos, false, null, fmt);
  assert.equal(o[0].label, '#TST-1 · Campanha — Cliente X');
  assert.equal(o[1].label, 'Sem código nem cliente');
});
test('o projeto já escolhido não some se desmarcar "mostrar encerrados"', () => {
  assert.deepEqual(opcoesDeProjeto(projetos, false, 'b', fmt).map(o => o.value), ['a', 'b', 'c']);
});
test('lista vazia', () => { assert.deepEqual(opcoesDeProjeto([], true, null), []); });
