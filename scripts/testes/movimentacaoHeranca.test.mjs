// Rodar: node --test scripts/testes/movimentacaoHeranca.test.mjs
// Movimentações: herança de Categoria/ICP do projeto e detecção da coluna icp ausente (antes da migration).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarMapaDeProjetos, patchDeVinculo, erroDeColunaIcp } from '../../src/lib/movimentacaoHeranca.ts';
import { icpLabel, ICP_LABEL, ICP_OPTIONS, CATEGORIAS_MOV } from '../../src/lib/icp.ts';

const mapa = montarMapaDeProjetos([
  { project_id: 'p-completo', icp: 'icp_1', created_at: '2026-01-02', categoria: { nome: 'Filme' } },
  { project_id: 'p-completo', icp: 'icp_2', created_at: '2026-03-01', categoria: { nome: 'Live' } }, // mais nova: ignorada
  { project_id: 'p-so-categoria', icp: null, created_at: '2026-01-01', categoria: [{ nome: 'Digital' }] },
  { project_id: 'p-so-icp', icp: 'icp_2', created_at: '2026-01-01', categoria: null },
  { project_id: 'p-vazio', icp: null, created_at: '2026-01-01', categoria: null },
  { project_id: 'p-categoria-estranha', icp: 'icp_1', created_at: '2026-01-01', categoria: { nome: 'Outra' } },
]);

test('rótulos de ICP: Parceiro e 360, com o valor do banco intacto', () => {
  assert.deepEqual(ICP_LABEL, { icp_1: 'Parceiro', icp_2: '360' });
  assert.deepEqual(ICP_OPTIONS.map(o => o.value), ['icp_1', 'icp_2']);
  assert.equal(icpLabel('icp_1'), 'Parceiro');
  assert.equal(icpLabel('icp_2'), '360');
  assert.equal(icpLabel(null), '—');
  assert.equal(icpLabel('qualquer'), '—');
  assert.deepEqual([...CATEGORIAS_MOV], ['Filme', 'Live', 'Digital', 'Lumos ADM']);
});

test('mapa: vale a linha mais antiga do projeto; categoria fora de Filme/Live/Digital é ignorada', () => {
  assert.deepEqual(mapa.get('p-completo'), { categoria: 'Filme', icp: 'icp_1' });
  assert.deepEqual(mapa.get('p-so-categoria'), { categoria: 'Digital' });
  assert.deepEqual(mapa.get('p-so-icp'), { icp: 'icp_2' });
  assert.deepEqual(mapa.get('p-categoria-estranha'), { icp: 'icp_1' });
  assert.equal(mapa.has('p-inexistente'), false);
});

test('vincular projeto completo: herda categoria e ICP, sem aviso', () => {
  assert.deepEqual(patchDeVinculo('p-completo', mapa, true), { patch: { project_id: 'p-completo', categoria: 'Filme', icp: 'icp_1' }, avisar: false });
});

test('sem a coluna icp (antes da migration): nunca manda icp, e a falta de ICP não vira aviso', () => {
  assert.deepEqual(patchDeVinculo('p-completo', mapa, false), { patch: { project_id: 'p-completo', categoria: 'Filme' }, avisar: false });
  assert.equal('icp' in patchDeVinculo('p-so-icp', mapa, false).patch, false);
});

test('projeto sem categoria ou sem ICP: só leva o que tem, não sobrescreve o resto e avisa', () => {
  assert.deepEqual(patchDeVinculo('p-so-categoria', mapa, true), { patch: { project_id: 'p-so-categoria', categoria: 'Digital' }, avisar: true });
  assert.deepEqual(patchDeVinculo('p-so-icp', mapa, true), { patch: { project_id: 'p-so-icp', icp: 'icp_2' }, avisar: true });
  assert.deepEqual(patchDeVinculo('p-vazio', mapa, true), { patch: { project_id: 'p-vazio' }, avisar: true });
});

test('projeto sem linha em projetos_financeiro: só o vínculo, com aviso', () => {
  assert.deepEqual(patchDeVinculo('p-inexistente', mapa, true), { patch: { project_id: 'p-inexistente' }, avisar: true });
});

test('desvincular: só limpa o project_id (categoria e ICP ficam), sem aviso', () => {
  assert.deepEqual(patchDeVinculo(null, mapa, true), { patch: { project_id: null }, avisar: false });
});

test('erroDeColunaIcp reconhece coluna inexistente, e só ela', () => {
  assert.equal(erroDeColunaIcp({ code: '42703', message: 'column bank_transactions.icp does not exist' }), true);
  assert.equal(erroDeColunaIcp({ message: 'column "icp" does not exist' }), true);
  assert.equal(erroDeColunaIcp({ code: '42501', message: 'permission denied for table bank_transactions' }), false);
  assert.equal(erroDeColunaIcp({ code: '42703', message: 'column bank_transactions.foo does not exist' }), false);
  assert.equal(erroDeColunaIcp(null), false);
});
