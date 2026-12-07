// Rodar: node --test scripts/testes/respostaDoCalendario.test.mjs
// Como saber se a função calendar-diaria falhou (erro da chamada OU erro no corpo da resposta).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarioRecusou } from '../../src/lib/respostaDoCalendario.ts';

test('resposta boa: não é falha', () => {
  assert.equal(calendarioRecusou({ data: { ok: true }, error: null }), false);
  assert.equal(calendarioRecusou({ data: { ok: true, event_id: 'x' } }), false);
});
test('erro da chamada (rede/HTTP): falha', () => {
  assert.equal(calendarioRecusou({ data: null, error: { message: 'boom' } }), true);
});
test('erro devolvido no corpo (ex.: evento não criado pelo app, 403/502): falha', () => {
  assert.equal(calendarioRecusou({ data: { error: 'este evento não foi criado pelo app' }, error: null }), true);
  assert.equal(calendarioRecusou({ data: { error: 'delete falhou 502' } }), true);
});
test('sem resposta nenhuma: falha', () => {
  assert.equal(calendarioRecusou(null), true);
  assert.equal(calendarioRecusou(undefined), true);
});
