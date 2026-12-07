// Rodar: node --test scripts/testes/pendentesDaTarefa.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dependeDeMim, estaAguardando, separarPendentes } from '../../src/lib/pendentesDaTarefa.ts';

const t = (id, status) => ({ id, status });
const comum = { revisorFixo: false, colaboroEm: new Set() };
const revisor = ids => ({ revisorFixo: true, colaboroEm: new Set(ids) });

test('só Revisão interna, Com o cliente (e o antigo aprov_interna) estão aguardando', () => {
  for (const s of ['revisao_interna', 'revisao_cliente', 'aprov_interna']) assert.equal(estaAguardando(s), true, s);
  for (const s of ['na_fila', 'roteiro', 'captacao', 'em_progresso', 'alteracoes', 'pausado', 'concluido', '', null, undefined]) assert.equal(estaAguardando(s), false, String(s));
});

test('o que não está aguardando continua em pendentes, para todo mundo', () => {
  for (const s of ['na_fila', 'roteiro', 'captacao', 'em_progresso', 'alteracoes', 'pausado']) {
    assert.equal(dependeDeMim(t('a', s), comum), true, s);
    assert.equal(dependeDeMim(t('a', s), revisor([])), true, s);
  }
});

test('Revisão interna e Com o cliente vão para aguardando para quem não é o revisor', () => {
  assert.equal(dependeDeMim(t('a', 'revisao_interna'), comum), false);
  assert.equal(dependeDeMim(t('a', 'revisao_cliente'), comum), false);
  assert.equal(dependeDeMim(t('a', 'aprov_interna'), comum), false);
});

test('revisor da tarefa (revisor fixo e colaborador dela) vê a Revisão interna entre os pendentes', () => {
  assert.equal(dependeDeMim(t('a', 'revisao_interna'), revisor(['a'])), true);
  assert.equal(dependeDeMim(t('a', 'revisao_interna'), { revisorFixo: true, colaboroEm: ['a'] }), true, 'aceita lista também');
});

test('a exceção é só da Revisão interna e só da tarefa em que ele está', () => {
  assert.equal(dependeDeMim(t('a', 'revisao_cliente'), revisor(['a'])), false, 'Com o cliente nunca depende do revisor');
  assert.equal(dependeDeMim(t('b', 'revisao_interna'), revisor(['a'])), false, 'outra tarefa, em que ele não está');
  assert.equal(dependeDeMim(t('a', 'revisao_interna'), { revisorFixo: false, colaboroEm: new Set(['a']) }), false, 'colaborador sem a marca de revisor');
});

test('separarPendentes mantém a ordem e não perde nem repete tarefa', () => {
  const lista = [t('1', 'em_progresso'), t('2', 'revisao_interna'), t('3', 'revisao_cliente'), t('4', 'na_fila'), t('5', 'revisao_interna')];
  const { pendentes, aguardando } = separarPendentes(lista, revisor(['5']));
  assert.deepEqual(pendentes.map(x => x.id), ['1', '4', '5']);
  assert.deepEqual(aguardando.map(x => x.id), ['2', '3']);
  assert.equal(pendentes.length + aguardando.length, lista.length);
  assert.deepEqual(separarPendentes([], comum), { pendentes: [], aguardando: [] });
});
