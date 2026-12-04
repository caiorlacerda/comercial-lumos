// Rodar: node --test scripts/testes/entregasPorArea.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AREAS, nomeDaArea, ordenarLinhas, progressoDe, estaCompleto, progressoPorTarefa,
  linhasIniciais, proximaOrdem, tirarCompleta, semTabelaDeEntregas,
  LINHA_EM_BRANCO, linhaRepetida, mesmaCombinacao, avisoDeRepetida,
} from '../../src/lib/entregasPorArea.ts';

test('as áreas da tela são as mesmas que o banco aceita, com os mesmos nomes no aviso', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/2026120401_entregas_por_area.sql', import.meta.url), 'utf8');
  const aceitas = sql.match(/area\s+text CHECK \(area IN \(([^)]+)\)/)[1].match(/'([a-z]+)'/g).map(s => s.slice(1, -1));
  assert.deepEqual(aceitas, AREAS.map(a => a.id));
  for (const a of AREAS) assert.ok(sql.includes(`WHEN '${a.id}' THEN '${a.nome}'`), a.nome);
  assert.deepEqual(AREAS.map(a => a.nome), ['Roteiro', 'Captação', 'Edição', 'Motion', 'Criação', 'Design', 'Foto', 'Reunião/Outro']);
  assert.equal(nomeDaArea('outro'), 'Reunião/Outro');
  assert.equal(nomeDaArea(null), null);
});

test('nasce com os responsáveis da tarefa: dono primeiro, sem repetir', () => {
  assert.deepEqual(linhasIniciais({ responsavel_id: 'ana', responsavel_freela_id: null }, ['bia', 'ana', 'bia']), [
    { responsavel_id: 'ana', responsavel_freela_id: null, ordem: 10 },
    { responsavel_id: 'bia', responsavel_freela_id: null, ordem: 20 },
  ]);
  assert.deepEqual(linhasIniciais({ responsavel_id: null, responsavel_freela_id: 'f1' }, ['bia']), [
    { responsavel_id: null, responsavel_freela_id: 'f1', ordem: 10 },
    { responsavel_id: 'bia', responsavel_freela_id: null, ordem: 20 },
  ]);
  assert.deepEqual(linhasIniciais({ responsavel_id: null, responsavel_freela_id: null }, []), [
    { responsavel_id: null, responsavel_freela_id: null, ordem: 10 },
  ]);
});

test('progresso X/N', () => {
  assert.deepEqual(progressoDe([{ feito: true }, { feito: false }, { feito: true }]), { feitas: 2, total: 3 });
  assert.equal(estaCompleto(progressoDe([])), false);
  assert.equal(estaCompleto(progressoDe([{ feito: true }])), true);
  assert.deepEqual(progressoPorTarefa([{ task_id: 'a', feito: true }, { task_id: 'b', feito: false }, { task_id: 'a', feito: false }]),
    { a: { feitas: 1, total: 2 }, b: { feitas: 0, total: 1 } });
});

test('ordem das linhas e próxima ordem', () => {
  const l = (id, ordem, created_at = '2026-12-04T10:00:00Z') => ({ id, ordem, created_at });
  assert.deepEqual(ordenarLinhas([l('c', 20), l('b', 10, '2026-12-04T11:00:00Z'), l('a', 10)]).map(x => x.id), ['a', 'b', 'c']);
  assert.equal(proximaOrdem([]), 10);
  assert.equal(proximaOrdem([{ ordem: 10 }, { ordem: 40 }]), 50);
});

test('avisa quando tirar a linha fecha o checklist', () => {
  const linhas = [{ id: '1', feito: true }, { id: '2', feito: false }];
  assert.equal(tirarCompleta(linhas, '2'), true);
  assert.equal(tirarCompleta(linhas, '1'), false);
  assert.equal(tirarCompleta([{ id: '2', feito: false }], '2'), false);
});

test('tabela ausente é reconhecida; outro erro não', () => {
  assert.ok(semTabelaDeEntregas({ code: 'PGRST205' }));
  assert.ok(semTabelaDeEntregas({ message: 'relation "public.task_area_entregas" does not exist' }));
  assert.ok(!semTabelaDeEntregas({ code: '42501', message: 'permission denied' }));
  assert.ok(!semTabelaDeEntregas(null));
});

test('não repete a mesma área com a mesma pessoa na tarefa', () => {
  const l = (id, area, user = null, freela = null) => ({ id, area, responsavel_id: user, responsavel_freela_id: freela });
  const linhas = [l('1', 'edicao', 'ana'), l('2', null, 'bia'), l('3', 'motion', null, 'f1')];
  assert.equal(linhaRepetida(linhas, l('x', 'edicao', 'ana'))?.id, '1');
  assert.equal(linhaRepetida(linhas, l('x', null, 'bia'))?.id, '2');
  assert.equal(linhaRepetida(linhas, l('x', 'motion', null, 'f1'))?.id, '3');
  // Muda a área ou a pessoa, pode.
  assert.equal(linhaRepetida(linhas, l('x', 'motion', 'ana')), undefined);
  assert.equal(linhaRepetida(linhas, l('x', 'edicao', 'bia')), undefined);
  assert.equal(linhaRepetida(linhas, l('x', 'motion', 'f1')), undefined, 'freela e usuário não se confundem');
  // Editando, a própria linha não conta.
  assert.equal(linhaRepetida(linhas, l('x', 'edicao', 'ana'), '1'), undefined);
});

test('uma linha em branco por vez: tocar de novo em "Adicionar linha" não cria outra', () => {
  assert.equal(linhaRepetida([], LINHA_EM_BRANCO), undefined);
  assert.equal(linhaRepetida([{ id: '1', area: 'foto', responsavel_id: null, responsavel_freela_id: null }], LINHA_EM_BRANCO), undefined);
  assert.equal(linhaRepetida([{ id: '9', ...LINHA_EM_BRANCO }], LINHA_EM_BRANCO)?.id, '9');
  assert.equal(mesmaCombinacao(LINHA_EM_BRANCO, { area: undefined, responsavel_id: undefined, responsavel_freela_id: undefined }), true);
});

test('o aviso diz o que fazer em cada caso', () => {
  assert.match(avisoDeRepetida(LINHA_EM_BRANCO), /em branco/);
  assert.match(avisoDeRepetida({ area: null, responsavel_id: 'ana', responsavel_freela_id: null }), /sem área/);
  assert.match(avisoDeRepetida({ area: 'foto', responsavel_id: null, responsavel_freela_id: null }), /sem responsável/);
  assert.match(avisoDeRepetida({ area: 'foto', responsavel_id: null, responsavel_freela_id: 'f1' }), /já tem uma linha nessa área/);
});
