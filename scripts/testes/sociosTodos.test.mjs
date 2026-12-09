// Rodar: node --test scripts/testes/sociosTodos.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLUNAS, SEM_FILTRO, hojeLocal, urgencia, visivel, quadro, passaNosFiltros, contarAbertas,
  rotuloDoPrazo, dataCurta, camposAoMover, camposAlterados,
  diaEmSaoPaulo, inicioDoDiaEmSaoPaulo, arquivo, vencidasParaApagar, cortesDaLimpeza, DIAS_ATE_APAGAR,
  hojeEmSaoPaulo, listaPessoal, camposAlteradosPessoais, semTabelaDePendenciasPessoais, pendenciasDaHome,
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

// Os testes de dia usam instantes absolutos, em horário de São Paulo (UTC-3), para valer em qualquer máquina.
const SP = (txt) => new Date(`${txt}-03:00`);
const AGORA_SP = SP('2026-12-03T15:00:00');
const spISO = (txt) => SP(txt).toISOString();

test('concluídos vão para o fim da coluna, o mais recente primeiro; os de hoje ficam, os de ontem vão para o Arquivo', () => {
  const itens = [
    p({ id: 'feito_cedo', prioridade: 'alta', concluido_em: spISO('2026-12-03T08:00:00') }),
    p({ id: 'aberto_baixa', prioridade: 'baixa' }),
    p({ id: 'feito_agora', concluido_em: spISO('2026-12-03T14:59:00') }),
    p({ id: 'feito_ontem', concluido_em: spISO('2026-12-02T18:00:00') }),
  ];
  assert.deepEqual(ids(quadro(itens, SEM_FILTRO, AGORA_SP).ambos), ['aberto_baixa', 'feito_agora', 'feito_cedo']);
  assert.equal(visivel(p({ created_at: diasAtras(400) }), AGORA_SP), true);   // aberta fica para sempre
});

test('o dia vira às 00:00 de São Paulo: 23:59 ainda é hoje, 00:00 já arquivou', () => {
  const feito = p({ id: 'f', concluido_em: spISO('2026-12-03T09:00:00') });
  assert.equal(visivel(feito, SP('2026-12-03T23:59:59')), true);
  assert.equal(visivel(feito, SP('2026-12-04T00:00:00')), false);
  assert.deepEqual(ids(arquivo([feito], SP('2026-12-03T23:59:59'))), []);
  assert.deepEqual(ids(arquivo([feito], SP('2026-12-04T00:00:00'))), ['f']);
});

test('o dia é o de São Paulo, não o do UTC nem o do aparelho', () => {
  // 22h em SP já é 01h do dia seguinte no UTC
  assert.equal(diaEmSaoPaulo(spISO('2026-12-03T22:00:00')), '2026-12-03');
  assert.equal(diaEmSaoPaulo('2026-12-04T02:59:59Z'), '2026-12-03');
  assert.equal(diaEmSaoPaulo('2026-12-04T03:00:00Z'), '2026-12-04');
  assert.equal(inicioDoDiaEmSaoPaulo(SP('2026-12-03T15:00:00')).toISOString(), '2026-12-03T03:00:00.000Z');
  // concluída às 22h de SP (01h UTC do dia 4) ainda é "hoje" às 23h de SP
  const f = p({ concluido_em: '2026-12-04T01:00:00Z' });
  assert.equal(visivel(f, SP('2026-12-03T23:30:00')), true);
});

test('Arquivo: só concluídas de dias anteriores, a mais recente primeiro; abertas e as de hoje não entram', () => {
  const itens = [
    p({ id: 'aberta', created_at: spISO('2026-11-30T10:00:00') }),
    p({ id: 'hoje', concluido_em: spISO('2026-12-03T10:00:00'), created_at: spISO('2026-12-01T10:00:00') }),
    p({ id: 'ontem', concluido_em: spISO('2026-12-02T10:00:00'), created_at: spISO('2026-12-01T10:00:00') }),
    p({ id: 'anteontem', concluido_em: spISO('2026-12-01T10:00:00'), created_at: spISO('2026-11-28T10:00:00') }),
  ];
  assert.deepEqual(ids(arquivo(itens, AGORA_SP)), ['ontem', 'anteontem']);
});

test('apagar de vez: concluída/arquivada com 14 dias ou mais desde a CRIAÇÃO; aberta nunca', () => {
  assert.equal(DIAS_ATE_APAGAR, 14);
  const itens = [
    p({ id: 'aberta_velha', created_at: spISO('2026-01-01T10:00:00') }),                                                     // aberta: nunca
    p({ id: 'arq_13d', concluido_em: spISO('2026-12-02T10:00:00'), created_at: spISO('2026-11-20T16:00:00') }),            // 12,9 dias: fica
    p({ id: 'arq_14d', concluido_em: spISO('2026-12-02T10:00:00'), created_at: spISO('2026-11-19T15:00:00') }),            // 14 dias exatos: sai
    p({ id: 'arq_velha', concluido_em: spISO('2026-12-01T10:00:00'), created_at: spISO('2026-10-01T10:00:00') }),          // sai
    p({ id: 'hoje_velha', concluido_em: spISO('2026-12-03T10:00:00'), created_at: spISO('2026-10-01T10:00:00') }),         // concluída hoje: fica riscada até virar o dia
  ];
  assert.deepEqual(ids(vencidasParaApagar(itens, AGORA_SP)).sort(), ['arq_14d', 'arq_velha']);
  // a vencida não aparece no Arquivo, mesmo antes de o banco apagar
  assert.deepEqual(ids(arquivo(itens, AGORA_SP)), ['arq_13d']);
  // concluída hoje com mais de 14 dias: some do quadro?  não: fica; no dia seguinte entra na limpeza
  assert.deepEqual(ids(quadro(itens, SEM_FILTRO, AGORA_SP).ambos), ['aberta_velha', 'hoje_velha']);
  assert.deepEqual(ids(vencidasParaApagar(itens, SP('2026-12-04T00:00:00'))).sort(), ['arq_14d', 'arq_velha', 'hoje_velha']);
});

test('cortes que o banco confere de novo: criadas há 14 dias e concluídas antes de hoje', () => {
  assert.deepEqual(cortesDaLimpeza(AGORA_SP), {
    criadasAntesDe: '2026-11-19T18:00:00.000Z',
    concluidasAntesDe: '2026-12-03T03:00:00.000Z',
  });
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
    p({ id: 'feito_vencido', prazo: '2026-11-01', concluido_em: AGORA.toISOString() }),   // concluído hoje: continua no quadro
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

// ── Minhas pendências (lista pessoal) ─────────────────────────────────
// Item pessoal: sem responsável nem "pego por".
let np = 0;
const pp = (extra) => ({
  id: extra.id || `pp${++np}`, titulo: extra.id || 'x', tipo: 'fazer', prioridade: 'media', prazo: null,
  concluido_em: null, created_at: spISO('2026-12-01T10:00:00'), dono_id: 'eu', updated_at: spISO('2026-12-01T10:00:00'), ...extra,
});

test('pessoal: abertas primeiro (atrasadas, prioridade, prazo), concluídas de hoje no fim, as de ontem fora', () => {
  const itens = [
    pp({ id: 'feita_hoje', concluido_em: spISO('2026-12-03T09:00:00') }),
    pp({ id: 'feita_ontem', concluido_em: spISO('2026-12-02T09:00:00') }),
    pp({ id: 'baixa', prioridade: 'baixa' }),
    pp({ id: 'alta', prioridade: 'alta' }),
    pp({ id: 'atrasada_baixa', prioridade: 'baixa', prazo: '2026-12-01' }),
  ];
  assert.deepEqual(ids(listaPessoal(itens, SEM_FILTRO, AGORA_SP)), ['atrasada_baixa', 'alta', 'baixa', 'feita_hoje']);
});

test('pessoal: "hoje" é o de São Paulo, não o do aparelho (22h em SP já é o dia seguinte no UTC)', () => {
  const noite = SP('2026-12-03T22:30:00');                    // 01:30Z do dia 4
  assert.equal(hojeEmSaoPaulo(noite), '2026-12-03');
  const itens = [pp({ id: 'vence_hoje', prazo: '2026-12-03' }), pp({ id: 'venceu_ontem', prazo: '2026-12-02' })];
  assert.deepEqual(ids(listaPessoal(itens, filtro({ soAtrasados: true }), noite)), ['venceu_ontem']);   // vence_hoje não é atrasada
  assert.equal(urgencia(itens[0], hojeEmSaoPaulo(noite)), 'hoje');
});

test('pessoal: filtros de prioridade, tipo e só atrasados valem como no quadro dos sócios', () => {
  const itens = [
    pp({ id: 'a', prioridade: 'alta', tipo: 'discutir' }), pp({ id: 'b', prioridade: 'baixa', prazo: '2026-12-01' }), pp({ id: 'c', tipo: 'tirar_da_frente' }),
  ];
  assert.deepEqual(ids(listaPessoal(itens, filtro({ prioridades: ['alta'] }), AGORA_SP)), ['a']);
  assert.deepEqual(ids(listaPessoal(itens, filtro({ tipo: 'tirar_da_frente' }), AGORA_SP)), ['c']);
  assert.deepEqual(ids(listaPessoal(itens, filtro({ soAtrasados: true }), AGORA_SP)), ['b']);
});

test('pessoal: Arquivo e limpeza dos 14 dias funcionam em item sem responsável; aberta nunca é apagada', () => {
  const itens = [
    pp({ id: 'aberta_velha', created_at: spISO('2026-01-01T10:00:00') }),
    pp({ id: 'arq_ok', concluido_em: spISO('2026-12-02T10:00:00'), created_at: spISO('2026-11-25T10:00:00') }),
    pp({ id: 'arq_vencida', concluido_em: spISO('2026-12-02T10:00:00'), created_at: spISO('2026-11-10T10:00:00') }),
    pp({ id: 'hoje_velha', concluido_em: spISO('2026-12-03T10:00:00'), created_at: spISO('2026-10-01T10:00:00') }),
  ];
  assert.deepEqual(ids(arquivo(itens, AGORA_SP)), ['arq_ok']);
  assert.deepEqual(ids(vencidasParaApagar(itens, AGORA_SP)), ['arq_vencida']);
});

test('pessoal: salvar a edição grava só o que mudou (e nada, se nada mudou)', () => {
  const original = pp({ id: 'x', titulo: 'Velho', prioridade: 'media', tipo: 'fazer', prazo: null });
  assert.deepEqual(camposAlteradosPessoais(original, { titulo: ' Novo ', prioridade: 'media', tipo: 'fazer', prazo: null }), { titulo: 'Novo' });
  assert.deepEqual(camposAlteradosPessoais(original, { titulo: 'Velho', prioridade: 'alta', tipo: 'discutir', prazo: '2026-12-10' }), { prioridade: 'alta', tipo: 'discutir', prazo: '2026-12-10' });
  assert.deepEqual(camposAlteradosPessoais(original, { titulo: 'Velho', prioridade: 'media', tipo: 'fazer', prazo: null }), {});
  assert.deepEqual(camposAlteradosPessoais(original, { titulo: '   ', prioridade: 'media', tipo: 'fazer', prazo: null }), {});
});

test('pessoal: reconhece que a tabela ainda não existe no banco (e não confunde com outros erros)', () => {
  assert.equal(semTabelaDePendenciasPessoais({ code: '42P01', message: 'relation "public.pendencias_pessoais" does not exist' }), true);
  assert.equal(semTabelaDePendenciasPessoais({ code: 'PGRST205', message: "Could not find the table 'public.pendencias_pessoais' in the schema cache" }), true);
  assert.equal(semTabelaDePendenciasPessoais({ code: '42501', message: 'permission denied for table pendencias_pessoais' }), false);
  assert.equal(semTabelaDePendenciasPessoais({ message: 'Failed to fetch' }), false);
  assert.equal(semTabelaDePendenciasPessoais(null), false);
});

test('Home: sócio vê só o quadro dos sócios; os demais ativos veem a lista pessoal; sem flicker enquanto verifica', () => {
  assert.equal(pendenciasDaHome('sim', 'ativo'), 'socios');
  assert.equal(pendenciasDaHome('nao', 'ativo'), 'pessoais');
  assert.equal(pendenciasDaHome('verificando', 'ativo'), null);     // ainda não sabe se é sócio: nenhum dos dois
  assert.equal(pendenciasDaHome('nao', 'inativo'), null);
  assert.equal(pendenciasDaHome('nao', undefined), null);
});
