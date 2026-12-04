// Rodar: node --test scripts/testes/sociosTodos.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLUNAS, SEM_FILTRO, hojeLocal, urgencia, visivel, quadro, passaNosFiltros, contarAbertas,
  rotuloDoPrazo, dataCurta, camposAoMover, camposAlterados,
} from '../../src/lib/sociosTodos.ts';

// 03/12/2026, 15h no fuso de quem usa
const AGORA = new Date(2026, 11, 3, 15, 0, 0);
const HOJE = '2026-12-03';
const diasAtras = (n) => new Date(AGORA.getTime() - n * 86400000).toISOString();

let n = 0;
const p = (extra) => ({
  id: extra.id || `p${++n}`, titulo: extra.id || 'x', responsavel: 'ambos', tipo: 'fazer', prioridade: 'media', prazo: null,
  concluido_em: null, concluido_por: null, pego_por: null, criado_por: null,
  created_at: diasAtras(10), updated_at: diasAtras(10), ...extra,
});
const ids = (l) => l.map((x) => x.id);
const filtro = (extra) => ({ ...SEM_FILTRO, ...extra });

test('hoje usa a data do relógio local, não a do UTC', () => {
  assert.equal(hojeLocal(new Date(2026, 11, 3, 23, 59)), '2026-12-03');
  assert.equal(hojeLocal(new Date(2026, 0, 5, 0, 1)), '2026-01-05');
});

test('urgência: atrasado, hoje, e nada para futuro, sem prazo ou concluído', () => {
  assert.equal(urgencia(p({ prazo: '2026-12-02' }), HOJE), 'atrasado');
  assert.equal(urgencia(p({ prazo: HOJE }), HOJE), 'hoje');
  assert.equal(urgencia(p({ prazo: '2026-12-04' }), HOJE), null);
  assert.equal(urgencia(p({}), HOJE), null);
  assert.equal(urgencia(p({ prazo: '2026-12-02', concluido_em: diasAtras(1) }), HOJE), null);
});

test('o quadro tem uma coluna por responsável, nesta ordem', () => {
  assert.deepEqual(COLUNAS, ['caio', 'vini', 'ambos']);
  const q = quadro([p({ id: 'v', responsavel: 'vini' }), p({ id: 'c', responsavel: 'caio' }), p({ id: 'a' })], SEM_FILTRO, AGORA);
  assert.deepEqual([ids(q.caio), ids(q.vini), ids(q.ambos)], [['c'], ['v'], ['a']]);
});

test('ordem na coluna: atrasados, depois prioridade, depois prazo, sem prazo por último', () => {
  const itens = [
    p({ id: 'baixa_amanha', prioridade: 'baixa', prazo: '2026-12-04' }),
    p({ id: 'media_sem_prazo_novo', created_at: diasAtras(1) }),
    p({ id: 'media_sem_prazo_velho', created_at: diasAtras(5) }),
    p({ id: 'media_longe', prazo: '2027-01-10' }),
    p({ id: 'media_hoje', prazo: HOJE }),
    p({ id: 'alta_sem_prazo', prioridade: 'alta' }),
    p({ id: 'atrasado_baixa', prioridade: 'baixa', prazo: '2026-11-01' }),
    p({ id: 'atrasado_alta_novo', prioridade: 'alta', prazo: '2026-12-02' }),
    p({ id: 'atrasado_alta_velho', prioridade: 'alta', prazo: '2026-11-20' }),
  ];
  assert.deepEqual(ids(quadro(itens, SEM_FILTRO, AGORA).ambos), [
    'atrasado_alta_velho', 'atrasado_alta_novo', 'atrasado_baixa',
    'alta_sem_prazo', 'media_hoje', 'media_longe', 'media_sem_prazo_velho', 'media_sem_prazo_novo', 'baixa_amanha',
  ]);
});

test('concluídos vão para o fim da coluna, o mais recente primeiro, e somem depois de 7 dias', () => {
  const itens = [
    p({ id: 'feito_antigo', prioridade: 'alta', concluido_em: diasAtras(3) }),
    p({ id: 'aberto_baixa', prioridade: 'baixa' }),
    p({ id: 'feito_recente', concluido_em: diasAtras(1) }),
    p({ id: 'feito_ha_8_dias', concluido_em: diasAtras(8) }),
  ];
  assert.deepEqual(ids(quadro(itens, SEM_FILTRO, AGORA).ambos), ['aberto_baixa', 'feito_recente', 'feito_antigo']);
  assert.equal(visivel(p({ concluido_em: diasAtras(6.9) }), AGORA), true);
  assert.equal(visivel(p({ concluido_em: diasAtras(7.1) }), AGORA), false);
  assert.equal(visivel(p({ created_at: diasAtras(400) }), AGORA), true);
});

test('filtro de prioridade aceita várias; nenhuma marcada mostra todas', () => {
  const itens = ['alta', 'media', 'baixa'].map((pr) => p({ id: pr, prioridade: pr }));
  const f = (prioridades) => ids(quadro(itens, filtro({ prioridades }), AGORA).ambos);
  assert.deepEqual(f([]), ['alta', 'media', 'baixa']);
  assert.deepEqual(f(['alta']), ['alta']);
  assert.deepEqual(f(['baixa', 'alta']), ['alta', 'baixa']);
});

test('filtro de tipo e "só atrasados", sozinhos e juntos', () => {
  const itens = [
    p({ id: 'fazer_atrasado', prazo: '2026-12-01' }),
    p({ id: 'pauta', tipo: 'discutir' }),
    p({ id: 'tirar_atrasado', tipo: 'tirar_da_frente', prazo: '2026-12-02' }),
    p({ id: 'tirar_hoje', tipo: 'tirar_da_frente', prazo: HOJE }),
    p({ id: 'feito_vencido', prazo: '2026-11-01', concluido_em: diasAtras(1) }),
  ];
  const f = (extra) => ids(quadro(itens, filtro(extra), AGORA).ambos);
  assert.deepEqual(f({ tipo: 'discutir' }), ['pauta']);
  assert.deepEqual(f({ tipo: 'fazer' }), ['fazer_atrasado', 'feito_vencido']);
  assert.deepEqual(f({ soAtrasados: true }), ['fazer_atrasado', 'tirar_atrasado']);
  assert.deepEqual(f({ soAtrasados: true, tipo: 'tirar_da_frente' }), ['tirar_atrasado']);
  assert.equal(passaNosFiltros(itens[0], filtro({ soAtrasados: true, prioridades: ['alta'] }), HOJE), false);
});

test('arrastar para outra coluna troca o responsável; para a própria, grava quem pegou', () => {
  const doVini = p({ responsavel: 'vini' });
  assert.deepEqual(camposAoMover(doVini, 'caio', 'caio', 'u-caio'), { responsavel: 'caio', pego_por: 'u-caio' });
  assert.deepEqual(camposAoMover(p({}), 'vini', 'vini', 'u-vini'), { responsavel: 'vini', pego_por: 'u-vini' });
  // saindo da minha coluna, ninguém "pegou"
  assert.deepEqual(camposAoMover(p({ responsavel: 'caio', pego_por: 'u-caio' }), 'ambos', 'caio', 'u-caio'), { responsavel: 'ambos', pego_por: null });
  assert.deepEqual(camposAoMover(doVini, 'ambos', 'caio', 'u-caio'), { responsavel: 'ambos', pego_por: null });
  // soltar na mesma coluna não grava nada
  assert.equal(camposAoMover(doVini, 'vini', 'caio', 'u-caio'), null);
});

test('salvar no modal grava só o que mudou, com a mesma regra de quem pegou', () => {
  const original = p({ titulo: 'Pagar', responsavel: 'vini', prazo: '2026-12-10', pego_por: null });
  const igual = { titulo: 'Pagar', responsavel: 'vini', prioridade: 'media', tipo: 'fazer', prazo: '2026-12-10' };
  assert.deepEqual(camposAlterados(original, igual, 'caio', 'u-caio'), {});
  assert.deepEqual(camposAlterados(original, { ...igual, titulo: '  Pagar o contador  ', prioridade: 'alta', prazo: null }, 'caio', 'u-caio'),
    { titulo: 'Pagar o contador', prioridade: 'alta', prazo: null });
  assert.deepEqual(camposAlterados(original, { ...igual, responsavel: 'caio', tipo: 'discutir' }, 'caio', 'u-caio'),
    { tipo: 'discutir', responsavel: 'caio', pego_por: 'u-caio' });
  assert.deepEqual(camposAlterados(original, { ...igual, titulo: '   ' }, 'caio', 'u-caio'), {});
});

test('o número do menu conta só as abertas, de qualquer responsável', () => {
  assert.equal(contarAbertas([p({ responsavel: 'caio' }), p({ responsavel: 'vini' }), p({ concluido_em: diasAtras(1) })]), 2);
  assert.equal(contarAbertas([]), 0);
});

test('rótulo do prazo: "Atrasado" quando passou', () => {
  assert.equal(rotuloDoPrazo(HOJE, HOJE), 'Hoje');
  assert.equal(rotuloDoPrazo('2026-12-04', HOJE), 'Amanhã');
  assert.equal(rotuloDoPrazo('2027-01-01', '2026-12-31'), 'Amanhã');
  assert.equal(rotuloDoPrazo('2026-12-20', HOJE), '20/12');
  assert.equal(rotuloDoPrazo('2027-02-01', HOJE), '01/02/2027');
  assert.equal(rotuloDoPrazo('2026-11-28', HOJE), 'Atrasado · 28/11');
  assert.equal(dataCurta('2026-11-28', HOJE), '28/11');
});
