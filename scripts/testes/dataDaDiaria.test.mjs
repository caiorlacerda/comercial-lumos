// Rodar: node --test scripts/testes/dataDaDiaria.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anoDaDiariaInvalido, avisoDoAno } from '../../src/lib/dataDaDiaria.ts';

test('recusa os anos pela metade que o campo produz ao digitar 2026', () => {
  for (const d of ['0002-11-29', '0020-11-29', '0202-11-29']) assert.equal(anoDaDiariaInvalido(d), true, d);
});

test('aceita datas normais e os limites', () => {
  for (const d of ['2026-11-29', '2000-01-01', '2099-12-31']) assert.equal(anoDaDiariaInvalido(d), false, d);
});

test('recusa ano longe demais ou com mais de quatro dígitos', () => {
  for (const d of ['1999-12-31', '2100-01-01', '20260-11-29', '202611-01-01']) assert.equal(anoDaDiariaInvalido(d), true, d);
});

test('sem data continua valendo (data a definir)', () => {
  for (const d of ['', null, undefined]) assert.equal(anoDaDiariaInvalido(d), false);
});

test('o aviso mostra o ano que ficou', () => {
  assert.match(avisoDoAno('0202-11-29'), /ficou 0202/);
});
