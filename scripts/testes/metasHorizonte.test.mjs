// Rodar: node --test scripts/testes/metasHorizonte.test.mjs
// Metas por horizonte (3/6/12 meses): janelas, grade, upsert, cópia da referência anterior e fallback sem a tabela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  janelaDoHorizonte, somarMeses, rotuloMes, montarGrade, gradeVazia, gradeParaLinhas,
  listarReferencias, referenciaAnterior, margemEsperada, ehTabelaInexistente, primeiroDiaDoMes,
} from '../../src/lib/metasHorizonte.ts';

test('janela: referência dez/26 → 3, 6 e 12 meses', () => {
  assert.equal(janelaDoHorizonte('2026-12-01', 3).rotulo, 'dez/26–fev/27');
  assert.equal(janelaDoHorizonte('2026-12-01', 6).rotulo, 'dez/26–mai/27');
  assert.equal(janelaDoHorizonte('2026-12-01', 12).rotulo, 'dez/26–nov/27');
});

test('janela: início e fim em AAAA-MM-01, mesmo vindo de uma data no meio do mês', () => {
  const j = janelaDoHorizonte('2026-12-17', 3);
  assert.equal(j.inicio, '2026-12-01');
  assert.equal(j.fim, '2027-02-01');
});

test('somarMeses atravessa o ano para frente e para trás', () => {
  assert.equal(somarMeses('2026-11-01', 3), '2027-02-01');
  assert.equal(somarMeses('2026-01-01', -1), '2025-12-01');
  assert.equal(somarMeses('2026-12-01', 12), '2027-12-01');
  assert.equal(somarMeses('2026-12-01', 0), '2026-12-01');
});

test('rotuloMes', () => {
  assert.equal(rotuloMes('2027-01-01'), 'jan/27');
  assert.equal(rotuloMes('2026-09-01'), 'set/26');
});

test('montarGrade: lê as linhas, ignora o que é desconhecido e usa 0 no resto', () => {
  const g = montarGrade([
    { referencia: '2026-12-01', horizonte_meses: 3, indicador: 'lucro', valor: '1500.50' },
    { referencia: '2026-12-01', horizonte_meses: 12, indicador: 'projetos', valor: 20 },
    { referencia: '2026-12-01', horizonte_meses: 4, indicador: 'lucro', valor: 999 },
    { referencia: '2026-12-01', horizonte_meses: 6, indicador: 'ebitda', valor: 999 },
    { referencia: '2026-12-01', horizonte_meses: 6, indicador: 'faturamento', valor: null },
  ]);
  assert.equal(g.lucro[3], 1500.5);
  assert.equal(g.projetos[12], 20);
  assert.equal(g.faturamento[6], 0);
  assert.equal(g.lucro[6], 0);
});

test('gradeParaLinhas: 9 linhas, projetos inteiro, sem negativo, referência no dia 1', () => {
  const g = gradeVazia();
  g.projetos[3] = 4.6;
  g.faturamento[6] = 100000.456;
  g.lucro[12] = -5;
  const linhas = gradeParaLinhas('2026-12-17', g, 'u1');
  assert.equal(linhas.length, 9);
  assert.ok(linhas.every(l => l.referencia === '2026-12-01' && l.updated_by === 'u1'));
  assert.equal(linhas.find(l => l.indicador === 'projetos' && l.horizonte_meses === 3).valor, 5);
  assert.equal(linhas.find(l => l.indicador === 'faturamento' && l.horizonte_meses === 6).valor, 100000.46);
  assert.equal(linhas.find(l => l.indicador === 'lucro' && l.horizonte_meses === 12).valor, 0);
  const chaves = new Set(linhas.map(l => `${l.indicador}/${l.horizonte_meses}`));
  assert.equal(chaves.size, 9);
});

test('gradeParaLinhas: NaN vira 0', () => {
  const g = gradeVazia();
  g.lucro[3] = NaN;
  assert.equal(gradeParaLinhas('2026-12-01', g, null).find(l => l.indicador === 'lucro' && l.horizonte_meses === 3).valor, 0);
});

test('referências: lista inclui a atual, sem repetir, mais recente primeiro', () => {
  assert.deepEqual(listarReferencias(['2026-09-01', '2026-06-01', '2026-09-01'], '2026-12-17'), ['2026-12-01', '2026-09-01', '2026-06-01']);
  assert.deepEqual(listarReferencias(['2026-12-01'], '2026-12-01'), ['2026-12-01']);
  assert.deepEqual(listarReferencias([], '2026-12-05'), ['2026-12-01']);
});

test('referenciaAnterior: a mais recente que seja anterior à escolhida; null se não há', () => {
  const refs = ['2026-03-01', '2026-09-01', '2026-12-01'];
  assert.equal(referenciaAnterior(refs, '2026-12-01'), '2026-09-01');
  assert.equal(referenciaAnterior(refs, '2027-01-01'), '2026-12-01');
  assert.equal(referenciaAnterior(refs, '2026-03-01'), null);
  assert.equal(referenciaAnterior([], '2026-12-01'), null);
});

test('margem esperada: lucro ÷ faturamento; sem faturamento não calcula', () => {
  assert.equal(margemEsperada(250, 1000), 25);
  assert.equal(margemEsperada(-100, 1000), -10);
  assert.equal(margemEsperada(100, 0), null);
});

test('tabela inexistente: códigos 42P01 e PGRST205 ou mensagem citando a tabela', () => {
  assert.equal(ehTabelaInexistente({ code: '42P01', message: 'x' }), true);
  assert.equal(ehTabelaInexistente({ code: 'PGRST205', message: 'x' }), true);
  assert.equal(ehTabelaInexistente({ code: '', message: "Could not find the table 'public.metas_horizonte' in the schema cache" }), true);
  assert.equal(ehTabelaInexistente({ code: '42501', message: 'permission denied' }), false);
  assert.equal(ehTabelaInexistente(null), false);
});

test('primeiroDiaDoMes', () => {
  assert.equal(primeiroDiaDoMes('2026-12-31'), '2026-12-01');
});
