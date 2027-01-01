// Bots do fluxo (Vitru, Shopee, Criação, Pós, Produção): regras e ações da fluxo-api.
// Rodar:  node --test scripts/testes/fluxoApi.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BOTS, LEITURAS, ESCRITAS, ESCRITAS_DA_PRODUCAO, ETAPAS_DO_BOT, LIMITE_DE_GRAVACOES_POR_HORA,
  acaoPermitida, loginDeBot, validarPedido, executarAcao, duracaoDaDiaria, hojeEmSaoPaulo,
} from '../../supabase/functions/_shared/fluxoApi.mjs';

const id = n => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;
const P = id(1), T = id(2), D = id(3), U = id(4), CLI = id(5), OUTRO = id(6), BOT = id(9);
const AGORA = new Date('2027-01-05T12:00:00Z');

/** Banco falso: cada consulta recebe a próxima resposta da fila "tabela.operação"; sem fila, vale o padrão. */
function bancoFalso(respostas = {}) {
  const chamadas = [];
  const filas = Object.fromEntries(Object.entries(respostas).map(([k, v]) => [k, [...v]]));
  return {
    chamadas,
    gravacoes: () => chamadas.filter(c => c.op !== 'select' && !['bot_acoes', 'task_activity'].includes(c.tabela)),
    from(tabela) {
      const c = { tabela, op: 'select', filtros: [], valores: null, um: false, contagem: false };
      const resolver = () => {
        chamadas.push(c);
        const fila = filas[`${tabela}.${c.op}`];
        if (fila?.length) return Promise.resolve(fila.shift());
        if (c.contagem) return Promise.resolve({ count: 0, error: null });
        if (c.op === 'select') return Promise.resolve({ data: c.um ? null : [], error: null });
        return Promise.resolve({ data: c.um ? { id: id(77) } : [{ id: id(77) }], error: null });
      };
      const q = new Proxy({}, {
        get(_, nome) {
          if (nome === 'then') return (a, b) => resolver().then(a, b);
          if (nome === 'single' || nome === 'maybeSingle') return () => { c.um = true; return resolver(); };
          return (...args) => {
            if (['insert', 'update', 'delete'].includes(nome)) { c.op = nome; c.valores = args[0]; }
            else if (nome === 'select') c.contagem = c.contagem || args[1]?.head === true;
            else c.filtros.push([nome, ...args]);
            return q;
          };
        },
      });
      return q;
    },
  };
}
const um = data => ({ data, error: null });
const projeto = (extra = {}) => um({ id: P, name: 'Projeto X', code: 'PX', status: 'ativo', client_id: CLI, ...extra });
const tarefa = (extra = {}) => um({ id: T, project_id: P, titulo: 'Corte', descricao: '', status: 'na_fila', updated_at: 'u1', ...extra });
const diaria = (extra = {}) => um({ id: D, project_id: P, nome: 'Diária 1', data: '2027-01-10', hora_inicio: '08:00:00', hora_fim: '18:00:00', ...extra });
const pessoa = (extra = {}) => um({ id: U, full_name: 'Ana', role: 'time', status: 'ativo', ...extra });

const executar = (db, bot, corpo) => {
  const pedido = validarPedido(bot, corpo);
  assert.equal(pedido.ok, true, JSON.stringify(pedido));
  return executarAcao(db, pedido, { bot, perfil: { id: BOT }, agora: AGORA });
};

// ── Quem entra ──
test('só entra login ativo, de papel de bot e vinculado a um dos cinco', () => {
  const aceitos = Object.keys(BOTS), bot = { status: 'ativo', role: 'revisor' };
  for (const b of aceitos) assert.equal(loginDeBot(bot, { bot: b }, aceitos), true, b);
  assert.equal(loginDeBot(bot, null, aceitos), false, 'sem vínculo');
  assert.equal(loginDeBot(bot, { bot: 'revisor' }, aceitos), false, 'o Revisor usa a API dele');
  assert.equal(loginDeBot({ ...bot, status: 'inativo' }, { bot: 'vitru' }, aceitos), false);
  for (const role of ['admin', 'producao', 'time', 'freela']) assert.equal(loginDeBot({ status: 'ativo', role }, { bot: 'vitru' }, aceitos), false, role);
  assert.equal(loginDeBot(null, { bot: 'vitru' }, aceitos), false);
});

test('a revisor-api só atende o login vinculado ao Revisor', () => {
  const codigo = readFileSync(fileURLToPath(new URL('../../supabase/functions/revisor-api/index.ts', import.meta.url)), 'utf8');
  assert.match(codigo, /from\('bot_contas'\)/);
  assert.match(codigo, /vinculo\?\.bot !== 'revisor'\) return json\(\{ error: 'sem_permissao' \}, 403\)/);
});

test('diária e ordem do dia são só da Produção; nada de apagar nem de dinheiro', () => {
  for (const bot of Object.keys(BOTS)) {
    for (const a of [...LEITURAS, ...ESCRITAS]) assert.equal(acaoPermitida(bot, a), true, `${bot} ${a}`);
    for (const a of ESCRITAS_DA_PRODUCAO) assert.equal(acaoPermitida(bot, a), bot === 'producao', `${bot} ${a}`);
  }
  assert.equal(acaoPermitida('toString', 'criar_tarefa'), false);
  const todas = [...LEITURAS, ...ESCRITAS, ...ESCRITAS_DA_PRODUCAO].join(' ');
  assert.doesNotMatch(todas, /apagar|excluir|remover|orcamento|custo|contrato|financeiro|pagamento|nota/);
  const codigo = readFileSync(fileURLToPath(new URL('../../supabase/functions/_shared/fluxoApi.mjs', import.meta.url)), 'utf8');
  assert.doesNotMatch(codigo, /\.delete\(|production_value|freela_id:\s*(?!null)[a-z]|budget/);
});

// ── Validação ──
test('recusa campo que o bot não pode mudar, em vez de ignorar calado', () => {
  const erro = corpo => validarPedido('producao', corpo);
  assert.deepEqual(erro({ acao: 'editar_tarefa', task_id: T, data_entrega_cliente: '2027-02-01' }), { ok: false, erro: 'campo_desconhecido', campo: 'data_entrega_cliente' });
  assert.equal(erro({ acao: 'editar_diaria', diaria_id: D, data: '2027-02-01' }).erro, 'campo_desconhecido');
  assert.equal(erro({ acao: 'escalar_pessoa', diaria_id: D, freela_id: U }).erro, 'campo_desconhecido');
  assert.equal(erro({ acao: 'editar_ordem_do_dia', diaria_id: D, aprovacao: 'aprovada' }).erro, 'campo_desconhecido');
  for (const status of ['revisao_cliente', 'concluido', 'qualquer', undefined]) assert.equal(erro({ acao: 'mover_tarefa', task_id: T, status }).erro, 'etapa_nao_permitida');
  assert.equal(erro({ acao: 'constructor' }).erro, 'acao_desconhecida');
  assert.equal(erro(null).erro, 'pedido_invalido');
  assert.equal(validarPedido('vitru', { acao: 'escalar_pessoa', diaria_id: D, user_id: U }).erro, 'acao_nao_permitida');
});
test('confere formato de id, data, hora e texto', () => {
  const erro = (c) => validarPedido('producao', c).campo;
  assert.equal(erro({ acao: 'ler_tarefa', task_id: 'x' }), 'task_id');
  for (const d of ['2027-02-30', '01/02/2027', 20270201]) assert.equal(erro({ acao: 'criar_tarefa', project_id: P, titulo: 'a', data_fim: d }), 'data_fim');
  for (const h of ['24:00', '8:00', '08:60']) assert.equal(erro({ acao: 'editar_diaria', diaria_id: D, hora_inicio: h }), 'hora_inicio');
  assert.equal(erro({ acao: 'comentar_tarefa', task_id: T, texto: '   ' }), 'texto');
  assert.equal(erro({ acao: 'criar_tarefa', project_id: P, titulo: 'x'.repeat(201) }), 'titulo');
  assert.equal(erro({ acao: 'editar_ordem_do_dia', diaria_id: D, acrescentar_plano: [{ inicio: '08:00' }] }), 'acrescentar_plano.descricao');
});

// ── Alcance do bot de conta ──
test('Vitru e Shopee só enxergam os projetos dos clientes deles', async () => {
  for (const bot of ['vitru', 'shopee']) {
    const fora = bancoFalso({ 'projects.select': [projeto({ client_id: OUTRO })], 'fluxo_contas.select': [um([{ client_id: CLI }])] });
    assert.equal((await executar(fora, bot, { acao: 'criar_tarefa', project_id: P, titulo: 'Nova' })).status, 404);
    assert.equal(fora.gravacoes().length, 0);
    const semCliente = bancoFalso({ 'projects.select': [projeto({ client_id: null })], 'fluxo_contas.select': [um([{ client_id: CLI }])] });
    assert.equal((await executar(semCliente, bot, { acao: 'ler_projeto', project_id: P })).status, 404);
    const dentro = bancoFalso({ 'projects.select': [projeto()], 'fluxo_contas.select': [um([{ client_id: CLI }])] });
    assert.equal((await executar(dentro, bot, { acao: 'ler_projeto', project_id: P })).status, 200);
  }
  const semConta = bancoFalso({ 'fluxo_contas.select': [um([])] });
  assert.deepEqual((await executar(semConta, 'vitru', { acao: 'listar_projetos' })).corpo, { projetos: [] });
  const criacao = bancoFalso({ 'projects.select': [projeto({ client_id: OUTRO })] });
  assert.equal((await executar(criacao, 'criacao', { acao: 'ler_projeto', project_id: P })).status, 200);
});
test('tarefa e diária de projeto fora do alcance respondem como inexistentes', async () => {
  const db = () => bancoFalso({ 'project_tasks.select': [tarefa()], 'projects.select': [projeto({ client_id: OUTRO })], 'fluxo_contas.select': [um([{ client_id: CLI }])] });
  for (const c of [{ acao: 'ler_tarefa' }, { acao: 'comentar_tarefa', texto: 'oi' }, { acao: 'mover_tarefa', status: 'pausado' }, { acao: 'editar_tarefa', prioridade: 'alta' }]) {
    const b = db();
    assert.equal((await executar(b, 'shopee', { ...c, task_id: T })).corpo.error, 'tarefa_nao_encontrada', c.acao);
    assert.equal(b.gravacoes().length, 0);
  }
});

// ── Tarefas ──
test('cria tarefa na fila, assinada, e não repete título aberto', async () => {
  const db = bancoFalso({ 'projects.select': [projeto()], 'project_tasks.select': [um([{ id: id(8), titulo: 'Outra' }])] });
  const r = await executar(db, 'pos', { acao: 'criar_tarefa', project_id: P, titulo: ' Corte 2 ', data_fim: '2027-01-12' });
  assert.equal(r.status, 200);
  assert.deepEqual(db.gravacoes()[0].valores, { project_id: P, titulo: 'Corte 2', data_fim: '2027-01-12', status: 'na_fila', created_by: BOT });
  const assinatura = db.chamadas.find(c => c.tabela === 'task_activity');
  assert.deepEqual(assinatura.valores, { actor_id: BOT, actor_name: 'Pós-produção' });
  assert.ok(assinatura.filtros.some(f => f[0] === 'is' && f[1] === 'actor_id' && f[2] === null));

  const rep = bancoFalso({ 'projects.select': [projeto()], 'project_tasks.select': [um([{ id: id(8), titulo: 'corte 2 ' }])] });
  assert.deepEqual((await executar(rep, 'pos', { acao: 'criar_tarefa', project_id: P, titulo: 'Corte 2' })).corpo, { error: 'tarefa_ja_existe', task_id: id(8) });
  assert.equal(rep.gravacoes().length, 0);
});
test('não cria em projeto encerrado nem com responsável que não é da equipe', async () => {
  const c = { acao: 'criar_tarefa', project_id: P, titulo: 'x', responsavel_id: U };
  assert.equal((await executar(bancoFalso({ 'projects.select': [projeto({ status: 'concluido' })] }), 'pos', c)).corpo.error, 'projeto_encerrado');
  for (const p of [pessoa({ role: 'freela' }), pessoa({ role: 'revisor' }), pessoa({ status: 'inativo' }), um(null)]) {
    assert.equal((await executar(bancoFalso({ 'projects.select': [projeto()], 'app_users.select': [p] }), 'pos', c)).corpo.error, 'responsavel_invalido');
  }
});
test('edita sem apagar o que alguém escreveu e sem passar por cima de mudança recente', async () => {
  const base = extra => bancoFalso({ 'project_tasks.select': [tarefa(extra)], 'projects.select': [projeto()], 'app_users.select': [pessoa()] });
  const faz = (db, m) => executar(db, 'criacao', { acao: 'editar_tarefa', task_id: T, ...m });
  assert.equal((await faz(base({ descricao: '<p>combinado</p>' }), { descricao: 'nova' })).corpo.error, 'descricao_ja_preenchida');
  assert.equal((await faz(base({ status: 'concluido' }), { prioridade: 'alta' })).corpo.error, 'tarefa_concluida');
  assert.equal((await faz(base({ responsavel_freela_id: U }), { responsavel_id: U })).corpo.error, 'tarefa_e_de_freela');
  assert.equal((await faz(base({ data_inicio: '2027-01-20' }), { data_fim: '2027-01-10' })).corpo.error, 'prazo_antes_do_inicio');
  const ok = base();
  assert.equal((await faz(ok, { data_fim: '2027-01-10' })).status, 200);
  assert.ok(ok.gravacoes()[0].filtros.some(f => f[1] === 'updated_at' && f[2] === 'u1'));
  const corrida = bancoFalso({ 'project_tasks.select': [tarefa()], 'projects.select': [projeto()], 'project_tasks.update': [um([])] });
  assert.equal((await faz(corrida, { prioridade: 'alta' })).corpo.error, 'tarefa_mudou_no_meio');
});
test('não move tarefa com vídeo nem tira tarefa das etapas de gente', async () => {
  const mover = (db, status = 'em_progresso') => executar(db, 'pos', { acao: 'mover_tarefa', task_id: T, status });
  const comVideo = bancoFalso({ 'project_tasks.select': [tarefa()], 'projects.select': [projeto()], 'video_versions.select': [um([{ id: id(50) }])] });
  assert.equal((await mover(comVideo)).corpo.error, 'tarefa_tem_video');
  assert.equal(comVideo.gravacoes().length, 0);
  for (const status of ['concluido', 'revisao_cliente']) {
    const db = bancoFalso({ 'project_tasks.select': [tarefa({ status })], 'projects.select': [projeto()] });
    assert.equal((await mover(db)).corpo.error, 'etapa_atual_e_de_gente');
    assert.ok(!ETAPAS_DO_BOT.includes(status));
  }
  const ok = bancoFalso({ 'project_tasks.select': [tarefa()], 'projects.select': [projeto()] });
  assert.equal((await mover(ok)).status, 200);
  assert.deepEqual(ok.gravacoes()[0].valores, { status: 'em_progresso' });
});
test('comentário leva o nome do bot e não se repete no mesmo dia', async () => {
  const c = { acao: 'comentar_tarefa', task_id: T, texto: 'Prazo amanhã' };
  const db = bancoFalso({ 'project_tasks.select': [tarefa()], 'projects.select': [projeto()] });
  await executar(db, 'producao', c);
  assert.deepEqual(db.gravacoes()[0].valores, { task_id: T, user_id: BOT, content: '🤖 Produção: Prazo amanhã' });
  const rep = bancoFalso({ 'project_tasks.select': [tarefa()], 'projects.select': [projeto()], 'task_comments.select': [um([{ id: id(60) }])] });
  assert.equal((await executar(rep, 'producao', c)).corpo.resultado, 'repetido');
  assert.equal(rep.gravacoes().length, 0);
});

// ── Diária e ordem do dia ──
test('diária: só de hoje em diante, recalcula a duração e avisa da agenda', async () => {
  const faz = (d, m) => { const db = bancoFalso({ 'project_diarias.select': [d], 'projects.select': [projeto()] }); return executar(db, 'producao', { acao: 'editar_diaria', diaria_id: D, ...m }).then(r => ({ r, db })); };
  assert.equal((await faz(diaria({ data: '2027-01-04' }), { local: 'Estúdio' })).r.corpo.error, 'diaria_ja_passou');
  const { r, db } = await faz(diaria({ google_event_id: 'g' }), { hora_inicio: '20:00', hora_fim: '04:00' });
  assert.deepEqual(r.corpo, { ok: true, avisos: ['agenda_google_nao_atualizada'] });
  assert.deepEqual(db.gravacoes()[0].valores, { hora_inicio: '20:00', hora_fim: '04:00', duracao_horas: 8 });
  assert.equal((await faz(diaria(), { hora_fim: '08:00' })).r.corpo.error, 'horario_invalido');
  assert.equal((await faz(diaria({ descricao: 'x' }), { descricao: 'y' })).r.corpo.error, 'descricao_ja_preenchida');
});
test('escala só gente da equipe e para em conflito de dia', async () => {
  const c = { acao: 'escalar_pessoa', diaria_id: D, user_id: U, funcao: 'Câmera' };
  const base = extra => bancoFalso({ 'project_diarias.select': [diaria()], 'projects.select': [projeto()], 'app_users.select': [pessoa()], ...extra });
  const freela = base({ 'app_users.select': [pessoa({ role: 'freela' })] });
  assert.equal((await executar(freela, 'producao', c)).corpo.error, 'pessoa_invalida');
  assert.equal(freela.gravacoes().length, 0);
  assert.equal((await executar(base({ 'diaria_members.select': [um([{ id: id(70) }])] }), 'producao', c)).corpo.resultado, 'ja_escalado');
  assert.equal((await executar(base({ 'diaria_members.select': [um([]), um([{ id: id(71), diaria: { nome: 'Outra' } }])] }), 'producao', c)).corpo.error, 'pessoa_ja_escalada_no_dia');
  const ok = base({});
  assert.equal((await executar(ok, 'producao', c)).status, 200);
  assert.deepEqual(ok.gravacoes()[0].valores, { diaria_id: D, user_id: U, funcao: 'Câmera', added_by: BOT });
});
test('ordem do dia nasce rascunho, herda a diária e não duplica', async () => {
  const c = { acao: 'criar_ordem_do_dia', diaria_id: D };
  const db = bancoFalso({
    'project_diarias.select': [diaria({ local: 'Estúdio' })], 'projects.select': [projeto()], 'ordens_do_dia.select': [um([{ id: id(80), diaria_id: id(81) }])],
    'diaria_members.select': [um([{ funcao: 'Câmera', user: { full_name: 'Ana' } }, { funcao: null, freela: { nome: 'Beto' } }])],
  });
  assert.equal((await executar(db, 'producao', c)).status, 200);
  const v = db.gravacoes()[0].valores;
  assert.equal(v.codigo, 'PX-D2'); assert.equal(v.aprovacao, 'rascunho'); assert.equal(v.data_producao, '2027-01-10');
  assert.deepEqual(v.equipe, [{ nome: 'Ana', funcao: 'Câmera' }, { nome: 'Beto', funcao: '' }]);
  const ja = bancoFalso({ 'project_diarias.select': [diaria()], 'projects.select': [projeto()], 'ordens_do_dia.select': [um([{ id: id(80), diaria_id: D }])] });
  assert.equal((await executar(ja, 'producao', c)).corpo.error, 'ordem_ja_existe');
});
test('ordem do dia: acrescenta sem tirar linha, e não mexe em aprovada', async () => {
  const existente = { inicio: '08:00', descricao: 'Chegada', destaque: true };
  const faz = (o, m) => { const db = bancoFalso({ 'project_diarias.select': [diaria()], 'projects.select': [projeto()], 'ordens_do_dia.select': [um(o ? [o] : [])] }); return executar(db, 'producao', { acao: 'editar_ordem_do_dia', diaria_id: D, ...m }).then(r => ({ r, db })); };
  const ordem = { id: id(80), aprovacao: 'rascunho', versao: 4, plano_acao: [existente], equipe: [{ nome: 'Ana', funcao: 'Câmera' }] };
  const { db } = await faz(ordem, { acrescentar_plano: [{ inicio: '08:00', descricao: 'chegada' }, { inicio: '09:00', descricao: 'Gravação' }], acrescentar_equipe: [{ nome: 'ana' }] });
  const g = db.gravacoes()[0];
  assert.deepEqual(g.valores, { plano_acao: [existente, { inicio: '09:00', fim: '', responsavel: '', destaque: false, descricao: 'Gravação' }] });
  assert.ok(g.filtros.some(f => f[1] === 'versao' && f[2] === 4));
  assert.equal((await faz({ ...ordem, aprovacao: 'aprovada' }, { clima: 'Sol' })).r.corpo.error, 'ordem_aprovada');
  assert.equal((await faz(null, { clima: 'Sol' })).r.corpo.error, 'ordem_nao_encontrada');
  assert.equal((await faz(ordem, { acrescentar_equipe: [{ nome: 'Ana' }] })).r.corpo.resultado, 'ja_estava');
});

// ── Freio e registro ──
test('gravação é registrada sem conteúdo e para no limite por hora', async () => {
  const c = { acao: 'comentar_tarefa', task_id: T, texto: 'segredo do cliente' };
  const db = bancoFalso({ 'project_tasks.select': [tarefa()], 'projects.select': [projeto()] });
  await executar(db, 'pos', c);
  const log = db.chamadas.filter(x => x.tabela === 'bot_acoes' && x.op !== 'select');
  assert.deepEqual(log.map(x => x.valores), [{ bot: 'pos', acao: 'comentar_tarefa', alvo: T }, { resultado: 'ok' }]);
  const cheio = bancoFalso({ 'bot_acoes.select': [{ count: LIMITE_DE_GRAVACOES_POR_HORA, error: null }] });
  assert.equal((await executar(cheio, 'pos', c)).status, 429);
  assert.equal(cheio.chamadas.filter(x => x.op !== 'select').length, 0);
  const leitura = bancoFalso();
  await executar(leitura, 'pos', { acao: 'minhas_pendencias' });
  assert.ok(!leitura.chamadas.some(x => x.tabela === 'bot_acoes'));
});
test('erro do banco vira exceção e fica marcado no registro', async () => {
  const db = bancoFalso({ 'project_tasks.select': [{ data: null, error: { code: '42P01' } }] });
  await assert.rejects(executar(db, 'pos', { acao: 'comentar_tarefa', task_id: T, texto: 'x' }), e => e.codigo === '42P01');
  assert.deepEqual(db.chamadas.at(-1).valores, { resultado: 'erro_interno' });
});
test('lista de pessoas não traz bot, freela nem oculto', async () => {
  const db = bancoFalso({ 'app_users.select': [um([{ id: 1, full_name: 'A', role: 'time', hidden: false }, { id: 2, role: 'revisor' }, { id: 3, role: 'freela' }, { id: 4, role: 'admin', hidden: true }])] });
  assert.deepEqual((await executar(db, 'pos', { acao: 'listar_pessoas' })).corpo.pessoas, [{ id: 1, full_name: 'A', role: 'time' }]);
});
test('duração e dia de hoje', () => {
  assert.equal(duracaoDaDiaria('08:00', '18:30'), 10.5);
  assert.equal(duracaoDaDiaria('20:00', '04:00'), 8);
  assert.equal(duracaoDaDiaria('08:00', null), null);
  assert.equal(hojeEmSaoPaulo(new Date('2027-01-05T02:00:00Z')), '2027-01-04');
});
