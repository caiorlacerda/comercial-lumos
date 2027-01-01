// Bot "Revisor • Qualidade": regras e ações da revisor-api e as portas que recusam o papel 'revisor'.
// Rodar:  node --test scripts/testes/revisorApi.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACOES, DESTINOS_DO_STATUS, SITUACOES_DO_BOT, podeUsarApi, transicaoPermitida, atualizacaoDeEtapa,
  validarPedido, planejarRevisao, garantirLinkDoCliente, executarAcao,
} from '../../supabase/functions/_shared/revisorApi.mjs';
import {
  exigirEquipeInterna, exigirEquipeOuFreelaDaTarefa, exigirEquipeOuFreelaParaEnvio,
} from '../../supabase/functions/_shared/equipeInterna.ts';
import { exigirSessaoDoPlugin } from '../../supabase/functions/_shared/pluginSessao.ts';
import { obterOuCriarLink } from '../../src/lib/linkDoCliente.ts';

const VIDEO = '00000000-0000-4000-a000-000000000001';
const BOT = { id: '00000000-0000-4000-a000-0000000000b2' };
const AGORA = new Date('2027-01-05T12:00:00Z');
const STATUS = ['EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS', 'EM_REVISAO_CLIENTE', 'ALTERACOES_CLIENTE', 'APROVADO'];

/** Banco falso: cada consulta recebe a próxima resposta da fila "tabela.operação" e fica registrada. */
function bancoFalso(respostas = {}) {
  const chamadas = [];
  const consulta = (tabela) => {
    const c = { tabela, op: 'select', filtros: [], valores: null };
    const resolver = () => {
      chamadas.push(c);
      const fila = respostas[`${tabela}.${c.op}`] ?? [];
      return Promise.resolve(fila.length ? fila.shift() : { data: c.op === 'select' ? [] : null, error: null });
    };
    const q = new Proxy({}, {
      get(_, nome) {
        if (nome === 'then') return (a, b) => resolver().then(a, b);
        if (nome === 'single' || nome === 'maybeSingle') return () => resolver();
        return (...args) => {
          if (nome === 'insert' || nome === 'update' || nome === 'delete') { c.op = nome; c.valores = args[0]; }
          else if (['eq', 'gt', 'in', 'is'].includes(nome)) c.filtros.push([nome, ...args]);
          return q;
        };
      },
    });
    return q;
  };
  return {
    chamadas,
    from: consulta,
    rpc: (nome, args) => { chamadas.push({ tabela: nome, op: 'rpc', valores: args }); return Promise.resolve({ error: null }); },
    escritas: () => chamadas.filter((c) => c.op !== 'select'),
  };
}
const ok = (data) => ({ data, error: null });
const executar = (db, corpo) => executarAcao(db, validarPedido(corpo), BOT, AGORA);

// ── Quem entra e o que existe ──
test('só o revisor ativo usa a API', () => {
  assert.equal(podeUsarApi({ status: 'ativo', role: 'revisor' }), true);
  for (const role of ['admin', 'producao', 'time', 'freela', 'atendimento', 'service_role']) {
    assert.equal(podeUsarApi({ status: 'ativo', role }), false, role);
  }
  assert.equal(podeUsarApi({ status: 'inativo', role: 'revisor' }), false);
  assert.equal(podeUsarApi(null), false);
});

test('as ações são só as sete combinadas, sem exclusão nem financeiro', () => {
  assert.deepEqual(ACOES, ['listar_fila', 'ler_video', 'ler_comentarios', 'comentar', 'mudar_status_video', 'ligar_download', 'atualizar_revisao']);
  for (const acao of ['excluir', 'apagar_comentario', 'editar_comentario', 'ler_orcamento']) {
    assert.equal(validarPedido({ acao, video_version_id: VIDEO }).erro, 'acao_desconhecida');
  }
});

// ── Status ──
test('transições: só de revisão interna para ajuste ou cliente', () => {
  const permitidas = [];
  for (const de of STATUS) for (const para of STATUS) if (transicaoPermitida(de, para)) permitidas.push(`${de}>${para}`);
  assert.deepEqual(permitidas, ['EM_REVISAO_INTERNA>ALTERACOES_INTERNAS', 'EM_REVISAO_INTERNA>EM_REVISAO_CLIENTE']);
  assert.deepEqual(DESTINOS_DO_STATUS, ['ALTERACOES_INTERNAS', 'EM_REVISAO_CLIENTE']);
  for (const status of ['APROVADO', 'ALTERACOES_CLIENTE', 'EM_REVISAO_INTERNA', 'inventado']) {
    assert.equal(validarPedido({ acao: 'mudar_status_video', video_version_id: VIDEO, status }).erro, 'status_nao_permitido');
  }
});

test('mudar de etapa limpa a decisão do cliente', () => {
  assert.deepEqual(atualizacaoDeEtapa('EM_REVISAO_CLIENTE', AGORA), {
    status: 'EM_REVISAO_CLIENTE', updated_at: AGORA.toISOString(),
    client_decision: null, client_decided_by: null, client_decided_at: null,
  });
});

test('origem errada responde 409 e não escreve nada', async () => {
  for (const status of STATUS.slice(1)) {
    const db = bancoFalso({ 'video_versions.select': [ok({ id: VIDEO, group_id: 'g', task_id: 't', status, versao: 1 })] });
    const r = await executar(db, { acao: 'mudar_status_video', video_version_id: VIDEO, status: 'EM_REVISAO_CLIENTE' });
    assert.equal(r.status, 409);
    assert.equal(db.escritas().length, 0);
  }
});

test('versão já substituída não muda de etapa', async () => {
  const db = bancoFalso({ 'video_versions.select': [
    ok({ id: VIDEO, group_id: 'g', task_id: 't', status: 'EM_REVISAO_INTERNA', versao: 1 }), ok([{ id: 'v2' }]),
  ] });
  const r = await executar(db, { acao: 'mudar_status_video', video_version_id: VIDEO, status: 'EM_REVISAO_CLIENTE' });
  assert.deepEqual([r.status, r.corpo.error, db.escritas().length], [409, 'versao_substituida', 0]);
});

test('liberar: muda só a partir da origem, sincroniza a tarefa, cria o link e não devolve token', async () => {
  const db = bancoFalso({
    'video_versions.select': [ok({ id: VIDEO, group_id: 'g', task_id: 't', status: 'EM_REVISAO_INTERNA', versao: 2 }), ok([])],
    'video_versions.update': [ok([{ id: VIDEO }])],
    'review_links.insert': [ok({ id: 'l1' })],
  });
  const r = await executar(db, { acao: 'mudar_status_video', video_version_id: VIDEO, status: 'EM_REVISAO_CLIENTE' });
  assert.deepEqual(r, { status: 200, corpo: { ok: true, status: 'EM_REVISAO_CLIENTE', avisos: [] } });
  const [mudanca, rpc, link] = db.escritas();
  assert.deepEqual(mudanca.filtros, [['eq', 'id', VIDEO], ['eq', 'status', 'EM_REVISAO_INTERNA']]);
  assert.deepEqual([rpc.tabela, rpc.valores], ['sincronizar_status_tarefa', { p_task_id: 't' }]);
  assert.deepEqual(link.valores, [{ video_version_id: VIDEO, group_id: 'g', created_by: BOT.id }]);
});

test('ajuste não cria link; vídeo sem tarefa não sincroniza', async () => {
  const db = bancoFalso({
    'video_versions.select': [ok({ id: VIDEO, group_id: 'g', task_id: null, status: 'EM_REVISAO_INTERNA', versao: 1 }), ok([])],
    'video_versions.update': [ok([{ id: VIDEO }])],
  });
  await executar(db, { acao: 'mudar_status_video', video_version_id: VIDEO, status: 'ALTERACOES_INTERNAS' });
  assert.deepEqual(db.escritas().map((c) => c.tabela), ['video_versions']);
});

// ── Link e download ──
test('o link segue a mesma regra do app (existe, cria, corrida)', async () => {
  const roteiros = [
    { 'review_links.select': [ok([{ id: 'l' }])] },
    { 'review_links.insert': [ok({ id: 'novo' })] },
    { 'review_links.select': [ok([]), ok([{ id: 'da-outra-sessao' }])], 'review_links.insert': [{ data: null, error: { code: '23505' } }] },
  ];
  for (const roteiro of roteiros) {
    const copia = () => Object.fromEntries(Object.entries(roteiro).map(([k, v]) => [k, [...v]]));
    const nosso = bancoFalso(copia());
    const doApp = bancoFalso(copia());
    const video = { id: VIDEO, group_id: 'g' };
    assert.equal(await garantirLinkDoCliente(nosso, video, BOT.id), true);
    assert.ok((await obterOuCriarLink(doApp, video, BOT.id)).link);
    const resumo = (db) => db.chamadas.map((c) => [c.op, c.filtros, c.valores]);
    assert.deepEqual(resumo(nosso), resumo(doApp));
  }
});

test('ligar download só liga, no grupo e nos links ativos; sem link é 404', async () => {
  const db = bancoFalso({
    'video_versions.select': [ok({ id: VIDEO, group_id: 'g' })],
    'review_links.update': [ok([])],
  });
  const r = await executar(db, { acao: 'ligar_download', video_version_id: VIDEO });
  assert.deepEqual([r.status, r.corpo.error], [404, 'sem_link_ativo']);
  const [escrita] = db.escritas();
  assert.deepEqual(escrita.valores, { allow_download: true });
  assert.deepEqual(escrita.filtros, [['eq', 'group_id', 'g'], ['eq', 'active', true]]);
  assert.equal(db.escritas().length, 1);
});

// ── Comentários ──
test('comentário entra como equipe, assinado pelo bot', async () => {
  const db = bancoFalso({ 'video_versions.select': [ok({ id: VIDEO })], 'review_comments.insert': [ok({ id: 'c1' })] });
  const r = await executar(db, { acao: 'comentar', video_version_id: VIDEO, timecode_ms: 1500, body: '  legenda errada  ' });
  assert.equal(r.corpo.comentario_id, 'c1');
  assert.deepEqual(db.escritas()[0].valores, {
    author_name: 'Revisor • Qualidade', author_user_id: BOT.id, author_tipo: 'equipe', is_team: true,
    body: 'legenda errada', video_version_id: VIDEO, timecode_ms: 1500,
  });
});

test('resposta só em comentário da própria versão', async () => {
  const db = bancoFalso({ 'video_versions.select': [ok({ id: VIDEO })], 'review_comments.select': [ok(null)] });
  const r = await executar(db, { acao: 'comentar', video_version_id: VIDEO, responder: VIDEO, body: 'ok' });
  assert.deepEqual([r.status, db.escritas().length], [404, 0]);
});

test('comentário sem texto, sem tempo ou com tempo negativo é recusado', () => {
  const base = { acao: 'comentar', video_version_id: VIDEO };
  assert.equal(validarPedido({ ...base, timecode_ms: 0, body: '   ' }).campo, 'body');
  assert.equal(validarPedido({ ...base, body: 'x' }).campo, 'timecode_ms');
  assert.equal(validarPedido({ ...base, body: 'x', timecode_ms: -1 }).campo, 'timecode_ms');
  assert.equal(validarPedido({ ...base, body: 'x'.repeat(5001), timecode_ms: 0 }).campo, 'body');
});

// ── Fila ──
test('o bot não escreve cancelado, pendente nem campos de controle', () => {
  assert.deepEqual(SITUACOES_DO_BOT, ['em_analise', 'com_duvida', 'com_ajuste', 'liberado']);
  const base = { acao: 'atualizar_revisao', video_version_id: VIDEO };
  for (const situacao of ['cancelado', 'pendente']) assert.equal(validarPedido({ ...base, situacao }).erro, 'situacao_nao_permitida');
  assert.equal(validarPedido({ ...base, tentativas: 0, avisado_em: null, recebido_em: 'x', iniciado_em: 'x' }).erro, 'nada_para_atualizar');
  const { dados } = validarPedido({ ...base, situacao: 'liberado', tentativas: 0, apontamentos: 2, blocos: { b1: 'OK' } });
  assert.deepEqual(dados.mudancas, { situacao: 'liberado', blocos: { b1: 'OK' }, apontamentos: 2 });
});

test('em_analise: grava o início uma vez; repetido não muda; cancelada recusa', () => {
  const planejar = (linha, situacao) => planejarRevisao(linha, { situacao }, AGORA);
  assert.deepEqual(planejar({ situacao: 'pendente', iniciado_em: null }, 'em_analise').patch,
    { situacao: 'em_analise', iniciado_em: AGORA.toISOString(), concluido_em: null });
  assert.equal('iniciado_em' in planejar({ situacao: 'com_duvida', iniciado_em: 'antes' }, 'em_analise').patch, false);
  assert.equal(planejar({ situacao: 'em_analise' }, 'em_analise').tipo, 'ja_em_analise');
  for (const s of SITUACOES_DO_BOT) assert.equal(planejar({ situacao: 'cancelado' }, s).tipo, 'recusar', s);
});

test('concluido_em: preenche no resultado, fica vazio na dúvida', () => {
  const linha = { situacao: 'em_analise', iniciado_em: 'antes' };
  for (const situacao of ['com_ajuste', 'liberado']) {
    assert.equal(planejarRevisao(linha, { situacao }, AGORA).patch.concluido_em, AGORA.toISOString());
  }
  assert.equal(planejarRevisao(linha, { situacao: 'com_duvida' }, AGORA).patch.concluido_em, null);
  assert.equal('concluido_em' in planejarRevisao(linha, { alarmes_falsos: 1 }, AGORA).patch, false);
});

test('ja_em_analise não grava; a gravação exige que a situação não tenha mudado', async () => {
  const pedido = { acao: 'atualizar_revisao', video_version_id: VIDEO, situacao: 'em_analise' };
  const repetido = bancoFalso({ 'video_revisoes.select': [ok({ id: 'r', situacao: 'em_analise' })] });
  assert.equal((await executar(repetido, pedido)).corpo.resultado, 'ja_em_analise');
  assert.equal(repetido.escritas().length, 0);

  const corrida = bancoFalso({
    'video_revisoes.select': [ok({ id: 'r', situacao: 'pendente' }), ok({ id: 'r', situacao: 'em_analise' })],
    'video_revisoes.update': [ok([])],
  });
  assert.equal((await executar(corrida, pedido)).corpo.resultado, 'ja_em_analise');
  assert.deepEqual(corrida.escritas()[0].filtros, [['eq', 'id', 'r'], ['eq', 'situacao', 'pendente']]);
});

// ── As outras funções recusam o bot ──
const pedidoHttp = () => new Request('https://exemplo.invalid', { headers: { Authorization: 'Bearer t' } });
const bancoDoPerfil = (perfil) => Object.assign(bancoFalso({ 'app_users.select': [ok(perfil)] }), {
  auth: { getUser: async () => ({ data: { user: { id: 'u' } }, error: null }) },
});

test('portas da equipe: revisor toma 403 em todas; time continua passando', async () => {
  const portas = [
    (db) => exigirEquipeInterna(pedidoHttp(), db, {}),
    (db) => exigirEquipeOuFreelaDaTarefa(pedidoHttp(), db, {}, VIDEO),
    (db) => exigirEquipeOuFreelaParaEnvio(pedidoHttp(), db, {}, { projectId: VIDEO }),
  ];
  for (const porta of portas) {
    const negado = await porta(bancoDoPerfil({ id: 'b', status: 'ativo', role: 'revisor' }));
    assert.equal(negado.status, 403);
    const passou = await porta(bancoDoPerfil({ id: 't', status: 'ativo', role: 'time' }));
    assert.equal(passou instanceof Response, false);
  }
});

test('plugin: sessão de revisor não vale', async () => {
  const banco = (role) => bancoFalso({
    'plugin_sessions.select': [ok({ id: 's', app_user_id: 'a', expires_at: '2999-01-01', revoked_at: null, last_used_at: null })],
    'app_users.select': [ok({ id: 'a', status: 'ativo', role })],
  });
  assert.equal((await exigirSessaoDoPlugin(pedidoHttp(), banco('revisor'), {})).status, 401);
  assert.equal((await exigirSessaoDoPlugin(pedidoHttp(), banco('time'), {})).tipo, 'equipe');
});
