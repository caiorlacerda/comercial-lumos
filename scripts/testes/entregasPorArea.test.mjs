// Rodar: node --test scripts/testes/entregasPorArea.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AREAS, nomeDaArea, ordenarLinhas, progressoDe, estaCompleto, progressoPorTarefa,
  linhasIniciais, proximaOrdem, tirarCompleta, semTabelaDeEntregas,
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
