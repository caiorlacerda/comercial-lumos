// Rodar: node --test scripts/testes/moverNoCronograma.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisoDoMovimento, camposDoMovimento, conferirDestino, podeArrastarAutomatico } from '../../src/lib/moverNoCronograma.ts';

const prazo = { linhaTipo: 'pessoa', userId: 'ana', dia: '2026-12-02' };
const entrega = { linhaTipo: 'entregas', dia: '2026-12-02' };
const diaria = { linhaTipo: 'externas', dia: '2026-12-02' };
const naAna = dia => ({ tipo: 'pessoa', userId: 'ana', dia });
const noBia = dia => ({ tipo: 'pessoa', userId: 'bia', dia });
const nasEntregas = dia => ({ tipo: 'entregas', userId: null, dia });
const tarefa = (extra = {}) => ({
  data_inicio: null, data_fim: '2026-12-02', data_entrega_cliente: '2026-12-02',
  responsavel_id: 'ana', deleted_at: null, ...extra,
});

// ── destino ──────────────────────────────────────────────────────────
test('prazo pode ir para outro dia e para a linha de outra pessoa', () => {
  assert.deepEqual(conferirDestino(prazo, naAna('2026-12-04')), { tipo: 'mover' });
  assert.deepEqual(conferirDestino(prazo, noBia('2026-12-02')), { tipo: 'mover' });
});

test('soltar na mesma célula não faz nada', () => {
  assert.deepEqual(conferirDestino(prazo, naAna('2026-12-02')), { tipo: 'nada' });
  assert.deepEqual(conferirDestino(entrega, nasEntregas('2026-12-02')), { tipo: 'nada' });
});

test('prazo não vai para linha sem pessoa cadastrada', () => {
  for (const destino of [
    { tipo: 'pessoa', userId: null, dia: '2026-12-04' },   // nome livre
    { tipo: 'entregas', userId: null, dia: '2026-12-04' },
    { tipo: 'externas', userId: null, dia: '2026-12-04' },
    { tipo: 'criacao', userId: null, dia: '2026-12-04' },
  ]) assert.equal(conferirDestino(prazo, destino).tipo, 'recusar', destino.tipo);
});

test('entrega só muda de dia, dentro da linha Entregas', () => {
  assert.deepEqual(conferirDestino(entrega, nasEntregas('2026-12-04')), { tipo: 'mover' });
  assert.equal(conferirDestino(entrega, naAna('2026-12-04')).tipo, 'recusar');
});

test('diária continua travada', () => {
  assert.equal(conferirDestino(diaria, { tipo: 'externas', userId: null, dia: '2026-12-04' }).tipo, 'recusar');
});

// ── o que se grava ───────────────────────────────────────────────────
test('prazo sem início: muda só o prazo', () => {
  const r = camposDoMovimento(tarefa(), prazo, naAna('2026-12-04'));
  assert.deepEqual(r, { campos: { data_fim: '2026-12-04' }, guarda: ['data_fim', '2026-12-02'] });
});

test('com início e prazo, o intervalo anda junto e mantém a duração', () => {
  const r = camposDoMovimento(tarefa({ data_inicio: '2026-11-28' }), prazo, naAna('2026-12-05'));
  assert.deepEqual(r.campos, { data_fim: '2026-12-05', data_inicio: '2026-12-01' });
});

test('para trás, atravessando mês e ano', () => {
  const r = camposDoMovimento(tarefa({ data_inicio: '2026-12-31', data_fim: '2027-01-02' }), { ...prazo, dia: '2027-01-02' }, naAna('2026-12-30'));
  assert.deepEqual(r.campos, { data_fim: '2026-12-30', data_inicio: '2026-12-28' });
});

test('outra pessoa no mesmo dia: troca só o responsável e limpa o freelancer', () => {
  const r = camposDoMovimento(tarefa({ data_inicio: '2026-12-01' }), prazo, noBia('2026-12-02'));
  assert.deepEqual(r.campos, { responsavel_id: 'bia', responsavel_freela_id: null });
});

test('outra pessoa em outro dia: muda as duas coisas', () => {
  const r = camposDoMovimento(tarefa(), prazo, noBia('2026-12-03'));
  assert.deepEqual(r.campos, { data_fim: '2026-12-03', responsavel_id: 'bia', responsavel_freela_id: null });
});

test('a entrega ao cliente não mexe no prazo, no início nem no responsável', () => {
  const r = camposDoMovimento(tarefa({ data_inicio: '2026-11-28' }), entrega, nasEntregas('2026-12-04'));
  assert.deepEqual(r, { campos: { data_entrega_cliente: '2026-12-04' }, guarda: ['data_entrega_cliente', '2026-12-02'] });
});

test('se a tarefa mudou em outro lugar, não grava por cima', () => {
  for (const [atual, item, destino] of [
    [tarefa({ data_fim: '2026-12-09' }), prazo, naAna('2026-12-04')],
    [tarefa({ responsavel_id: 'caio' }), prazo, naAna('2026-12-04')],
    [tarefa({ data_entrega_cliente: null }), entrega, nasEntregas('2026-12-04')],
  ]) assert.match(camposDoMovimento(atual, item, destino).aviso, /mudou em outro lugar/);
});

test('tarefa apagada não é alterada', () => {
  assert.match(camposDoMovimento(tarefa({ deleted_at: '2026-12-01T10:00:00Z' }), prazo, naAna('2026-12-04')).aviso, /excluída/);
  assert.match(camposDoMovimento(null, prazo, naAna('2026-12-04')).aviso, /excluída/);
});

// ── quem pode arrastar ───────────────────────────────────────────────
const quem = (extra = {}) => ({ editaCronograma: true, editaTarefas: true, papel: 'producao', ...extra });

test('precisa editar o cronograma E as tarefas do projeto', () => {
  assert.equal(podeArrastarAutomatico(prazo, quem()), true);
  assert.equal(podeArrastarAutomatico(prazo, quem({ editaCronograma: false })), false);
  assert.equal(podeArrastarAutomatico(prazo, quem({ editaTarefas: false })), false);
});

test('entrega ao cliente segue os papéis que veem esse campo no projeto', () => {
  for (const papel of ['admin', 'producao', 'time', 'atendimento']) assert.equal(podeArrastarAutomatico(entrega, quem({ papel })), true, papel);
  for (const papel of ['editor', 'social_media', 'basico', undefined]) assert.equal(podeArrastarAutomatico(entrega, quem({ papel })), false, String(papel));
});

test('diária não arrasta para ninguém', () => {
  assert.equal(podeArrastarAutomatico(diaria, quem({ papel: 'admin' })), false);
});

// ── mensagem depois de gravar ────────────────────────────────────────
test('o aviso conta tudo o que mudou na tarefa', () => {
  assert.equal(
    avisoDoMovimento('Corte', { data_fim: '2026-12-04', data_inicio: '2026-12-01', responsavel_id: 'bia', responsavel_freela_id: null }, 'Bia Lima'),
    'Prazo de “Corte” agora é 04/12. O início foi junto, para 01/12. Responsável: Bia Lima.');
  assert.equal(avisoDoMovimento('Corte', { responsavel_id: 'bia', responsavel_freela_id: null }, 'Bia Lima'), 'Responsável por “Corte” agora é Bia Lima.');
  assert.equal(avisoDoMovimento('Corte', { data_entrega_cliente: '2026-12-04' }, 'Entregas'), 'Entrega ao cliente de “Corte” agora é 04/12.');
});

test('avisa quando o cartão fica escondido atrás de um item digitado', () => {
  assert.match(avisoDoMovimento('Corte', { data_fim: '2026-12-04' }, 'Ana', true), /já há um item digitado/);
});
