// Rodar: node --test scripts/testes/tipoDeConteudo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tiposDeConteudo, ehTipoDeConteudo } from '../../src/lib/tipoDeConteudo.ts';

const catalogo = ['Roteiro', 'Captação', 'Edição', 'Motion', 'Criação', 'Design', 'Foto', 'Social', 'Performance', 'Reunião'].map(nome => ({ nome }));

test('o seletor oferece só Social e Performance, sem mexer no catálogo', () => {
  assert.deepEqual(tiposDeConteudo(catalogo).map(t => t.nome), ['Social', 'Performance']);
  assert.equal(catalogo.length, 10);
});

test('antes de Performance existir no catálogo, sobra Social', () => {
  assert.deepEqual(tiposDeConteudo(catalogo.filter(t => t.nome !== 'Performance')).map(t => t.nome), ['Social']);
});

test('compara sem caixa nem espaço', () => {
  assert.ok(ehTipoDeConteudo({ nome: ' PERFORMANCE ' }));
  assert.ok(!ehTipoDeConteudo({ nome: 'Social Media' }));
});
