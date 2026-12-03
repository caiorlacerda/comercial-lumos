// Rodar: node --test scripts/testes/sociosTodos.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hojeLocal, urgencia, visivel, listar, contarAbertas, rotuloDoPrazo, podePegar, rotuloDoOutro,
} from '../../src/lib/sociosTodos.ts';

// 03/12/2026, 15h no fuso de quem usa
const AGORA = new Date(2026, 11, 3, 15, 0, 0);
const HOJE = '2026-12-03';
const diasAtras = (n) => new Date(AGORA.getTime() - n * 86400000).toISOString();

let n = 0;
const p = (extra) => ({
  id: extra.id || `p${++n}`, titulo: extra.id || 'x', responsavel: 'ambos', tipo: 'fazer', prazo: null,
  concluido_em: null, concluido_por: null, pego_por: null, criado_por: null,
  created_at: diasAtras(10), updated_at: diasAtras(10), ...extra,
});
const ids = (l) => l.map((x) => x.id);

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

test('ordem: atrasados e de hoje, depois por prazo, sem prazo, e os concluídos no fim', () => {
  const itens = [
    p({ id: 'sem_novo', created_at: diasAtras(1) }),
    p({ id: 'futuro_longe', prazo: '2027-01-10' }),
    p({ id: 'feito_antigo', prazo: '2026-12-01', concluido_em: diasAtras(3) }),
    p({ id: 'hoje', prazo: HOJE }),
    p({ id: 'sem_velho', created_at: diasAtras(5) }),
    p({ id: 'atrasado', prazo: '2026-11-20' }),
    p({ id: 'feito_recente', concluido_em: diasAtras(1) }),
    p({ id: 'futuro_perto', prazo: '2026-12-05' }),
  ];
  assert.deepEqual(ids(listar(itens, 'todos', 'caio', AGORA)),
    ['atrasado', 'hoje', 'futuro_perto', 'futuro_longe', 'sem_velho', 'sem_novo', 'feito_recente', 'feito_antigo']);
});

test('concluído fica 7 dias na lista e depois some (aberto antigo nunca some)', () => {
  assert.equal(visivel(p({ concluido_em: diasAtras(6.9) }), AGORA), true);
  assert.equal(visivel(p({ concluido_em: diasAtras(7.1) }), AGORA), false);
  assert.equal(visivel(p({ created_at: diasAtras(400) }), AGORA), true);
  assert.deepEqual(ids(listar([p({ id: 'velho', concluido_em: diasAtras(8) })], 'todos', 'caio', AGORA)), []);
});

test('filtros: meus inclui ambos; do outro é só dele; pauta é tipo discutir', () => {
  const itens = [
    p({ id: 'c', responsavel: 'caio', prazo: '2026-12-04' }),
    p({ id: 'v', responsavel: 'vini', prazo: '2026-12-05', tipo: 'discutir' }),
    p({ id: 'a', responsavel: 'ambos', prazo: '2026-12-06', tipo: 'tirar_da_frente' }),
  ];
  const f = (filtro, eu) => ids(listar(itens, filtro, eu, AGORA));
  assert.deepEqual(f('todos', 'caio'), ['c', 'v', 'a']);
  assert.deepEqual(f('meus', 'caio'), ['c', 'a']);
  assert.deepEqual(f('meus', 'vini'), ['v', 'a']);
  assert.deepEqual(f('do_outro', 'caio'), ['v']);
  assert.deepEqual(f('do_outro', 'vini'), ['c']);
  assert.deepEqual(f('pauta', 'caio'), ['v']);
});

test('o chip do outro leva o nome de quem não está logado', () => {
  assert.equal(rotuloDoOutro('caio'), 'Do Vini');
  assert.equal(rotuloDoOutro('vini'), 'Do Caio');
});

test('"Pego eu" só no item aberto que é do outro', () => {
  assert.equal(podePegar(p({ responsavel: 'vini' }), 'caio'), true);
  assert.equal(podePegar(p({ responsavel: 'caio' }), 'vini'), true);
  assert.equal(podePegar(p({ responsavel: 'caio' }), 'caio'), false);
  assert.equal(podePegar(p({ responsavel: 'ambos' }), 'caio'), false);
  assert.equal(podePegar(p({ responsavel: 'vini', concluido_em: diasAtras(1) }), 'caio'), false);
});

test('o número do menu conta só as abertas, de qualquer responsável', () => {
  assert.equal(contarAbertas([p({ responsavel: 'caio' }), p({ responsavel: 'vini' }), p({ concluido_em: diasAtras(1) })]), 2);
  assert.equal(contarAbertas([]), 0);
});

test('rótulo do prazo', () => {
  assert.equal(rotuloDoPrazo(HOJE, HOJE), 'Hoje');
  assert.equal(rotuloDoPrazo('2026-12-04', HOJE), 'Amanhã');
  assert.equal(rotuloDoPrazo('2027-01-01', '2026-12-31'), 'Amanhã');
  assert.equal(rotuloDoPrazo('2026-12-20', HOJE), '20/12');
  assert.equal(rotuloDoPrazo('2027-02-01', HOJE), '01/02/2027');
  assert.equal(rotuloDoPrazo('2026-11-28', HOJE), 'Atrasado · 28/11');
});
