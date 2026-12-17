// Rodar: node --test scripts/testes/movimentacoesConsulta.test.mjs
// Paginação do extrato: o PostgREST corta em 1000 linhas por requisição, então a leitura pede por faixas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paginarTudo, TAMANHO_PAGINA } from '../../src/lib/movimentacoesConsultaCore.ts';

// Falso servidor: tem `total` linhas e respeita o teto de `tamanho` por faixa, como o PostgREST.
function servidor(total, tamanhoMax = TAMANHO_PAGINA) {
  const chamadas = [];
  const pagina = async (de, ate) => {
    chamadas.push([de, ate]);
    const fim = Math.min(ate, de + tamanhoMax - 1, total - 1);
    const data = [];
    for (let i = de; i <= fim; i++) data.push({ id: i });
    return { data, error: null };
  };
  return { pagina, chamadas };
}

test('traz todas as linhas quando passam de 1000 (537 → 537; 2500 → 2500)', async () => {
  for (const total of [0, 537, 999, 1000, 1001, 2500, 3000]) {
    const s = servidor(total);
    const r = await paginarTudo(s.pagina);
    assert.equal(r.error, null);
    assert.equal(r.data.length, total, `total ${total}`);
    assert.deepEqual(r.data.map(l => l.id), Array.from({ length: total }, (_, i) => i), `ordem ${total}`);
  }
});

test('pede faixas contíguas de 1000 e para na primeira página incompleta', async () => {
  const s = servidor(2500);
  await paginarTudo(s.pagina);
  assert.deepEqual(s.chamadas, [[0, 999], [1000, 1999], [2000, 2999]]);
});

test('total múltiplo de 1000: pede uma página extra (vazia) para confirmar o fim', async () => {
  const s = servidor(2000);
  const r = await paginarTudo(s.pagina);
  assert.equal(r.data.length, 2000);
  assert.deepEqual(s.chamadas, [[0, 999], [1000, 1999], [2000, 2999]]);
});

test('erro em qualquer página: devolve o erro e nenhum dado parcial', async () => {
  let n = 0;
  const r = await paginarTudo(async () => {
    n++;
    if (n === 2) return { data: null, error: { message: 'boom', code: 'X' } };
    return { data: Array.from({ length: 1000 }, (_, i) => ({ id: i })), error: null };
  });
  assert.equal(r.data, null);
  assert.equal(r.error.message, 'boom');
});

test('tamanho de página configurável', async () => {
  const s = servidor(7, 3);
  const r = await paginarTudo(s.pagina, 3);
  assert.equal(r.data.length, 7);
  assert.deepEqual(s.chamadas, [[0, 2], [3, 5], [6, 8]]);
});
