// Rodar: node --test scripts/testes/pastasDeEntregas.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agruparPorMes, separarPorPasta, ordenarPastas, nomeDePasta, rotuloDoMes, semTabelaDePastas } from '../../src/lib/pastasDeEntregas.ts';

const e = (id, data) => ({ id, data });

test('blocos por mês, o mais recente em cima, mantendo a ordem de dentro', () => {
  const lista = [e('a', '2026-11-20T15:00:00Z'), e('b', '2026-12-03T15:00:00Z'), e('c', '2025-12-10T15:00:00Z'), e('d', null), e('f', '2026-11-02')];
  const blocos = agruparPorMes(lista, x => x.data);
  assert.deepEqual(blocos.map(b => b.rotulo), ['Dezembro/2026', 'Novembro/2026', 'Dezembro/2025', 'Sem data']);
  assert.deepEqual(blocos[1].itens.map(x => x.id), ['a', 'f']);
});

test('na ordem "mais antigas" os blocos invertem e "Sem data" continua no fim', () => {
  const blocos = agruparPorMes([e('a', '2026-12-01'), e('b', null), e('c', '2026-10-01')], x => x.data, true);
  assert.deepEqual(blocos.map(b => b.chave), ['2026-10', '2026-12', 'sem-data']);
});

test('data pura não escorrega para o mês anterior', () => {
  assert.equal(agruparPorMes([e('a', '2026-12-01')], x => x.data)[0].chave, '2026-12');
  assert.equal(rotuloDoMes('2026-03'), 'Março/2026');
});

test('separa nas pastas; vínculo com pasta desconhecida fica solto', () => {
  const r = separarPorPasta([{ g: '1' }, { g: '2' }, { g: '3' }], x => x.g, { 1: 'p', 2: 'apagada' }, [{ id: 'p' }, { id: 'vazia' }]);
  assert.deepEqual(r.nasPastas, { p: [{ g: '1' }], vazia: [] });
  assert.deepEqual(r.soltas, [{ g: '2' }, { g: '3' }]);
});

test('nome de pasta e ordem', () => {
  assert.equal(nomeDePasta('  Reels   de  dezembro '), 'Reels de dezembro');
  assert.equal(nomeDePasta('   '), null);
  assert.equal(nomeDePasta(null), null);
  assert.equal(nomeDePasta('x'.repeat(200)).length, 80);
  assert.deepEqual(ordenarPastas([{ nome: 'Lote 10' }, { nome: 'lote 2' }, { nome: 'Abertura' }]).map(p => p.nome), ['Abertura', 'lote 2', 'Lote 10']);
});

test('tabela ausente é reconhecida', () => {
  assert.ok(semTabelaDePastas({ code: '42P01' }));
  assert.ok(!semTabelaDePastas({ code: '42501' }));
});
