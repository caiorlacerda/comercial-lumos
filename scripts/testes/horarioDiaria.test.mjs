// Rodar: node --test scripts/testes/horarioDiaria.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textoDoHorario, SEM_HORARIO, duracaoDaDiaria } from '../../src/lib/horarioDiaria.ts';

test('sem horário diz "Horário a definir" e nunca uma duração', () => {
  assert.equal(textoDoHorario(null, null), SEM_HORARIO);
  assert.equal(textoDoHorario('', ''), 'Horário a definir');
  assert.equal(textoDoHorario(undefined, undefined), 'Horário a definir');
  assert.doesNotMatch(textoDoHorario(null, null), /hora(s)?\b.*\d|\d+\s*h/i);
});

test('só início, só fim, os dois e a virada do dia', () => {
  assert.equal(textoDoHorario('09:00:00', null), 'A partir das 09:00');
  assert.equal(textoDoHorario(null, '18:00'), 'Até 18:00');
  assert.equal(textoDoHorario('09:00', '19:30:00'), '09:00 → 19:30');
  assert.equal(textoDoHorario('20:00', '04:00'), '20:00 → 04:00 (dia seguinte)');
});

test('a duração só existe quando há início e fim', () => {
  assert.equal(duracaoDaDiaria('09:00', null), null);
  assert.equal(duracaoDaDiaria(null, null), null);
  assert.equal(duracaoDaDiaria('20:00', '04:00'), 8);
});
