// Rodar: node --test scripts/testes/streamLimpeza.test.mjs
// Limpeza automática do Cloudflare Stream: regras puras, a rodada diária e a exclusão de versão no drive-watch.
// TUDO com banco e Cloudflare FALSOS: nenhum teste escreve no banco nem chama a API real do Stream.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JANELA_APROVACAO_MS, JANELA_ORFAO_MS, LIMITE_MAXIMO, LIMITE_PADRAO, STATUS_LIMPO,
  dataDeAprovacao, ehSimulacao, elegivelVersaoAntiga, grupoDe, limiteDaRodada, montarProtecaoPortfolio, nomeBase,
  planejarOrfaos, versaoAtualDoGrupo, versaoProtegida,
} from '../../supabase/functions/_shared/streamLimpeza.mjs';
import {
  apagarCopiasDoStreamAposExclusao, capturarAntesDeExcluir, criarBanco, criarCloudflare, rodarLimpeza,
} from '../../supabase/functions/_shared/streamLimpezaIO.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');

// ── Mundo falso ─────────────────────────────────────────────────────────────────────────────────────────────────────
const AGORA = new Date('2026-12-21T12:00:00.000Z');
const horasAtras = h => new Date(AGORA.getTime() - h * 3600_000).toISOString();
const diasAtras = d => horasAtras(d * 24);
const TOKEN_FALSO = 'TOKEN-FALSO-DE-TESTE';
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const uidStream = () => String(++seq).padStart(32, 'a');
const sleep0 = async () => {};

/** Banco em memória com a parte do PostgREST que o código usa. `falhas` = { tabela: { aPartirDaLeitura: n } } */
function bancoFalso(tabelas, { falhas = {}, aoLer = null } = {}) {
  const leituras = {};
  const registro = { atualizacoes: [], insercoes: [], exclusoes: [] };
  const valor = (linha, coluna) => {
    if (coluna.includes('->>')) { const [c, k] = coluna.split('->>'); return linha[c]?.[k]; }
    return linha[coluna];
  };
  const from = nome => {
    const q = { filtros: [], op: 'select', patch: null, ordem: null, faixa: null, linhas: null };
    const api = {
      select() { return api; },
      eq(c, v) { q.filtros.push(l => valor(l, c) === v); return api; },
      in(c, vs) { q.filtros.push(l => vs.includes(valor(l, c))); return api; },
      order(c) { q.ordem = c; return api; },
      range(a, b) { q.faixa = [a, b]; return api; },
      update(patch) { q.op = 'update'; q.patch = patch; return api; },
      delete() { q.op = 'delete'; return api; },
      insert(linhas) { q.op = 'insert'; q.linhas = linhas; return api; },
      then(resolve, reject) { return executar().then(resolve, reject); },
    };
    async function executar() {
      const tabela = tabelas[nome] ?? (tabelas[nome] = []);
      if (q.op === 'select') {
        leituras[nome] = (leituras[nome] ?? 0) + 1;
        aoLer?.(nome, leituras[nome], tabelas);
        const f = falhas[nome];
        if (f && leituras[nome] >= (f.aPartirDaLeitura ?? 1)) return { data: null, error: { message: `falha simulada em ${nome}` } };
      }
      if (q.op === 'insert') { registro.insercoes.push({ tabela: nome, linhas: q.linhas }); tabela.push(...q.linhas); return { data: q.linhas, error: null }; }
      let alvo = tabela.filter(l => q.filtros.every(f => f(l)));
      if (q.op === 'update') { registro.atualizacoes.push({ tabela: nome, patch: q.patch, ids: alvo.map(l => l.id) }); alvo.forEach(l => Object.assign(l, q.patch)); return { data: alvo, error: null }; }
      if (q.op === 'delete') {
        registro.exclusoes.push({ tabela: nome, ids: alvo.map(l => l.id) });
        const ids = new Set(alvo);
        tabelas[nome] = tabela.filter(l => !ids.has(l));
        return { data: alvo, error: null };
      }
      if (q.ordem) alvo = [...alvo].sort((a, b) => String(valor(a, q.ordem)).localeCompare(String(valor(b, q.ordem))));
      if (q.faixa) alvo = alvo.slice(q.faixa[0], q.faixa[1] + 1);
      return { data: alvo.map(l => ({ ...l })), error: null };
    }
    return api;
  };
  return { from, registro, tabelas };
}

/** Cloudflare falso: guarda quem foi apagado e deixa programar respostas por uid (ex.: [429, 200]). */
function cloudflareFalso({ videos = [], capPagina = 1000, respostas = {} } = {}) {
  const lista = new Map(videos.map(v => [v.uid, v]));
  const chamadas = [];
  const resposta = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo });
  const fetchFn = async (url, init = {}) => {
    const metodo = init.method ?? 'GET';
    const u = new URL(url);
    const caminho = u.pathname.replace(/^.*\/stream/, '');
    assert.equal(init.headers.Authorization, `Bearer ${TOKEN_FALSO}`);
    chamadas.push({ metodo, caminho, busca: u.search });
    if (metodo === 'DELETE') {
      const uid = caminho.slice(1);
      const fila = respostas[uid];
      const status = fila?.length ? fila.shift() : (lista.has(uid) ? 200 : 404);
      if (status === 200) { lista.delete(uid); return resposta(200, { success: true, result: {} }); }
      if (status === 404) return resposta(404, { success: false, errors: [{ message: 'video not found' }] });
      if (status === 429) return resposta(429, { success: false, errors: [{ message: 'Please wait and consider throttling your request speed' }] });
      return resposta(status, { success: false, errors: [{ message: `erro ${status}` }] });
    }
    if (metodo !== 'GET') throw new Error(`método inesperado ${metodo}`);
    const antes = u.searchParams.get('before');
    const ordenados = [...lista.values()].sort((a, b) => String(b.created).localeCompare(String(a.created)));
    const filtrados = antes ? ordenados.filter(v => v.created < antes) : ordenados;
    return resposta(200, { success: true, result: filtrados.slice(0, capPagina) });
  };
  return { fetchFn, lista, chamadas, apagados: () => chamadas.filter(c => c.metodo === 'DELETE').map(c => c.caminho.slice(1)) };
}

/** Constrói o banco com grupos de versões, tarefas, avisos e portfólio. */
function mundo() {
  const t = { video_versions: [], portfolio_videos: [], notifications: [], project_tasks: [], task_activity: [], drive_sync_log: [] };
  const w = {
    t,
    /**
     * Um grupo: `antigas` versões antigas + 1 atual. h = horas desde a aprovação (todas as fontes de data no mesmo instante).
     */
    grupo({ nome = 'Filme', antigas = 1, h = 24 * 10, atual = 'APROVADO', tarefa = 'concluido', semTarefa = false, tarefaApagada = false,
      antigaStatus = 'ALTERACOES_CLIENTE', datas = null, minutos = 1 } = {}) {
      const g = uuid();
      const tarefaId = semTarefa ? null : uuid();
      const quando = horasAtras(h);
      const doGrupo = [];
      for (let n = 1; n <= antigas; n++) {
        doGrupo.push({ id: uuid(), project_id: 'proj-1', group_id: g, versao: n, file_name: `${nome}_v${n}.mp4`, status: antigaStatus, client_decision: null, client_decided_at: null,
          updated_at: diasAtras(40), created_at: diasAtras(60 - n), task_id: tarefaId, stream_uid: uidStream(), stream_status: 'pronto', duration_ms: minutos * 60000 });
      }
      const atualV = { id: uuid(), project_id: 'proj-1', group_id: g, versao: antigas + 1, file_name: `${nome}_v${antigas + 1}.mp4`, status: atual,
        client_decision: atual === 'APROVADO' ? 'aprovado' : null, client_decided_at: atual === 'APROVADO' ? quando : null, updated_at: quando, created_at: diasAtras(30),
        task_id: tarefaId, stream_uid: uidStream(), stream_status: 'pronto', duration_ms: minutos * 60000, ...(datas ?? {}) };
      doGrupo.push(atualV);
      t.video_versions.push(...doGrupo);
      if (!semTarefa) {
        t.project_tasks.push({ id: tarefaId, status: tarefa, deleted_at: tarefaApagada ? diasAtras(1) : null });
        t.task_activity.push({ id: uuid(), task_id: tarefaId, action: 'status', new_value: 'concluido', created_at: quando });
      }
      t.notifications.push({ id: uuid(), event_type: 'video_aprovado_cliente', created_at: quando, data: { video_version_id: atualV.id } });
      return { g, antigas: doGrupo.slice(0, -1), atual: atualV, todas: doGrupo, tarefaId };
    },
    promover(versao) { t.portfolio_videos.push({ id: uuid(), video_version_id: versao.id, group_id: versao.group_id }); },
    /** Itens do Stream: um por versão com uid + os órfãos pedidos. */
    stream(orfaos = []) {
      const doBanco = t.video_versions.filter(v => v.stream_uid).map(v => ({ uid: v.stream_uid, created: diasAtras(55), meta: { name: v.file_name, version_id: v.id }, duration: (v.duration_ms ?? 0) / 1000 }));
      return [...doBanco, ...orfaos];
    },
  };
  return w;
}
const orfao = (o = {}) => ({ uid: uidStream(), created: diasAtras(10), meta: { name: 'Sumido_v1.mp4', version_id: uuid() }, duration: 120, ...o });

async function rodar(w, opcoes = {}) {
  const { orfaos = [], limite, cf = {}, falhas, aoLer, banco: bancoOpc, cloudflareOpc, orcamentoMs, relogioMs } = opcoes;
  // sem a chave dryRun é rodada REAL; com a chave (inclusive undefined) o valor passa direto, como o corpo do cron
  const dryRun = 'dryRun' in opcoes ? opcoes.dryRun : false;
  const db = bancoOpc ?? bancoFalso(w.t, { falhas, aoLer });
  const nuvem = cloudflareOpc ?? cloudflareFalso({ videos: w.stream(orfaos), ...cf });
  const relatorio = await rodarLimpeza({
    banco: criarBanco(db), cloudflare: criarCloudflare({ accountId: 'CONTA-FALSA', token: TOKEN_FALSO, fetchFn: nuvem.fetchFn, dormir: sleep0 }),
    agora: () => AGORA, dormir: sleep0, dryRun, limite, orcamentoMs, relogioMs,
  });
  return { relatorio, db, nuvem };
}
const uidsApagadosPor = (nuvem) => new Set(nuvem.apagados());

// ═══ Regras puras ═══════════════════════════════════════════════════════════════════════════════════════════════════

test('constantes: 7 dias completos (168 h), 24 h para órfão, padrão 150 e teto 300', () => {
  assert.equal(JANELA_APROVACAO_MS, 168 * 3600_000);
  assert.equal(JANELA_ORFAO_MS, 24 * 3600_000);
  assert.equal(LIMITE_PADRAO, 150);
  assert.equal(LIMITE_MAXIMO, 300);
  assert.equal(STATUS_LIMPO, 'limpo');
});

test('dry_run: só é falso quando vem false explícito; limite respeita padrão e teto', () => {
  assert.equal(ehSimulacao({}), true);
  assert.equal(ehSimulacao(undefined), true);
  assert.equal(ehSimulacao(null), true);
  for (const v of [true, 'false', 0, null, undefined, 'não', 1]) assert.equal(ehSimulacao({ dry_run: v }), true, String(v));
  assert.equal(ehSimulacao({ dry_run: false }), false);
  assert.equal(limiteDaRodada(undefined), 150);
  assert.equal(limiteDaRodada('abc'), 150);
  assert.equal(limiteDaRodada(-5), 150);
  assert.equal(limiteDaRodada(20), 20);
  assert.equal(limiteDaRodada(100000), 300);
});

test('versão atual do grupo: maior versao; empate pela criada por último', () => {
  const a = { id: 'a', versao: 2, created_at: '2026-01-01T00:00:00Z' };
  const b = { id: 'b', versao: 3, created_at: '2025-01-01T00:00:00Z' };
  const c = { id: 'c', versao: 3, created_at: '2026-02-01T00:00:00Z' };
  assert.equal(versaoAtualDoGrupo([a, b]).id, 'b');
  assert.equal(versaoAtualDoGrupo([a, b, c]).id, 'c');
  assert.equal(versaoAtualDoGrupo([]), null);
  assert.equal(grupoDe({ id: 'x', group_id: null }), 'x');
  assert.equal(grupoDe({ id: 'x', group_id: 'g' }), 'g');
});

test('data de aprovação: usa a MAIS RECENTE das fontes; client_decided_at só vale se a decisão foi "aprovado"', () => {
  const atual = { client_decision: 'aprovado', client_decided_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z' };
  const nots = [{ created_at: '2026-12-03T00:00:00Z' }, { created_at: '2026-12-01T10:00:00Z' }];
  const tarefa = { atividades: [{ action: 'status', new_value: 'concluido', created_at: '2026-12-05T00:00:00Z' }, { action: 'status', new_value: 'concluido', created_at: '2026-12-04T00:00:00Z' }] };
  let r = dataDeAprovacao(atual, nots, tarefa);
  assert.equal(r.data.toISOString(), '2026-12-05T00:00:00.000Z');
  assert.equal(r.fonte, 'tarefa_concluida');
  // updated_at mais novo que tudo vence (só atrasa a limpeza)
  r = dataDeAprovacao({ ...atual, updated_at: '2026-12-10T00:00:00Z' }, nots, tarefa);
  assert.equal(r.fonte, 'updated_at');
  assert.equal(r.data.toISOString(), '2026-12-10T00:00:00.000Z');
  // sem decisão do cliente (aprovação manual da equipe): client_decided_at é ignorado
  r = dataDeAprovacao({ client_decision: null, client_decided_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-02T00:00:00Z' }, [], null);
  assert.equal(r.fonte, 'updated_at');
  assert.equal(r.data.toISOString(), '2026-12-02T00:00:00.000Z');
  // só a notificação
  r = dataDeAprovacao({}, [{ created_at: '2026-11-30T00:00:00Z' }], null);
  assert.equal(r.fonte, 'notificacao_aprovado_cliente');
  // atividade que não é a conclusão não conta
  r = dataDeAprovacao({}, [], { atividades: [{ action: 'prioridade', new_value: 'concluido', created_at: '2026-12-09T00:00:00Z' }, { action: 'status', new_value: 'em_andamento', created_at: '2026-12-09T00:00:00Z' }] });
  assert.equal(r.data, null);
  // sem nenhuma data
  r = dataDeAprovacao({}, [], null);
  assert.equal(r.data, null);
  assert.equal(r.fonte, null);
  r = dataDeAprovacao({ updated_at: 'lixo', client_decision: 'aprovado', client_decided_at: 'não é data' }, [{ created_at: null }], { atividades: [{ action: 'status', new_value: 'concluido', created_at: 'x' }] });
  assert.equal(r.data, null, 'datas inválidas são ignoradas');
});

test('portfólio: versão promovida, versões irmãs do grupo e uid compartilhado ficam protegidos; outras não', () => {
  const g = 'grupo-1';
  const v1 = { id: 'v1', group_id: g, stream_uid: 'U1', file_name: 'ClienteA_V1.mp4' };
  const v2 = { id: 'v2', group_id: g, stream_uid: 'U2', file_name: 'ClienteA_V2.mp4' };
  const v3 = { id: 'v3', group_id: g, stream_uid: 'U3', file_name: 'ClienteA_V3.mp4' };
  const outro = { id: 'o1', group_id: 'outro', stream_uid: 'U9', file_name: 'Outro_v1.mp4' };
  const copia = { id: 'o2', group_id: 'outro2', stream_uid: 'U3', file_name: 'Copia.mp4' }; // divide o uid com a promovida
  const solta = { id: 'o3', group_id: null, stream_uid: 'U7' };
  const p = montarProtecaoPortfolio([{ video_version_id: 'v3', group_id: null }], [v1, v2, v3, outro, copia, solta]);
  for (const v of [v1, v2, v3]) assert.equal(versaoProtegida(v, p), true, v.id);
  assert.equal(versaoProtegida(copia, p), true, 'uid compartilhado com versão protegida');
  assert.equal(versaoProtegida(outro, p), false);
  assert.equal(versaoProtegida(solta, p), false);
  assert.equal(versaoProtegida(null, p), true, 'sem informação = protegida');
  assert.equal(versaoProtegida(outro, null), true, 'sem proteção calculada = protegida');
  // versão que nem estava na lista quando a proteção foi montada (criada depois) mas é do grupo promovido: protegida pelo grupo
  assert.equal(versaoProtegida({ id: 'nova-no-grupo', group_id: g, stream_uid: 'NOVO' }, p), true);
  assert.equal(versaoProtegida({ id: 'nova-em-outro', group_id: 'x', stream_uid: 'NOVO' }, p), false);
  // grupo gravado em portfolio_videos.group_id vale mesmo se a linha da versão não veio na lista
  const p2 = montarProtecaoPortfolio([{ video_version_id: 'zzz', group_id: g }], [v1, v2]);
  assert.equal(versaoProtegida(v1, p2), true);
  assert.equal(versaoProtegida(v2, p2), true);
  // versão sem group_id é o próprio grupo (COALESCE(group_id, id))
  const p3 = montarProtecaoPortfolio([{ video_version_id: 's1', group_id: null }], [{ id: 's1', group_id: null }, { id: 's2', group_id: 's1' }]);
  assert.equal(versaoProtegida({ id: 's2', group_id: 's1' }, p3), true);
});

test('nomeBase: tira extensão, _APROVADO e sufixo de versão', () => {
  assert.equal(nomeBase('FilmeInstitucional_V3.mp4'), 'filmeinstitucional');
  assert.equal(nomeBase('FilmeInstitucional_V2_APROVADO.mov'), 'filmeinstitucional');
  assert.equal(nomeBase('Campanha Produto | Titulo Longo v02.mp4'), 'campanha produto | titulo longo');
  assert.equal(nomeBase(null), '');
});

function versaoParaRegra(o = {}) {
  return { id: 'ant', group_id: 'g', versao: 1, status: 'ALTERACOES_CLIENTE', client_decision: null, stream_uid: 'UID', stream_status: 'pronto', ...o };
}
const atualAprovada = (h, o = {}) => ({ id: 'cur', group_id: 'g', versao: 2, status: 'APROVADO', client_decision: 'aprovado', client_decided_at: horasAtras(h), updated_at: horasAtras(h), task_id: 't1', ...o });
const tarefaOk = h => ({ status: 'concluido', deleted_at: null, atividades: [{ action: 'status', new_value: 'concluido', created_at: horasAtras(h) }] });
const semPortfolio = montarProtecaoPortfolio([], []);

test('trava de 7 dias no limite: 6d23h NÃO apaga, exatamente 7d00h NÃO apaga, 7d01h apaga', () => {
  const decide = h => elegivelVersaoAntiga({ versao: versaoParaRegra(), atual: atualAprovada(h), protecao: semPortfolio, tarefa: tarefaOk(h), notificacoes: [{ created_at: horasAtras(h) }], agora: AGORA });
  assert.equal(decide(167).elegivel, false);
  assert.equal(decide(167).categoria, 'poupado_menos_7d');
  assert.equal(decide(168).elegivel, false, 'exatamente 7 dias não basta');
  assert.equal(decide(168).categoria, 'poupado_menos_7d');
  assert.equal(decide(168 + 1).elegivel, true);
  assert.equal(decide(168 + 1).categoria, 'versao_antiga_elegivel');
  assert.equal(decide(24 * 30).elegivel, true);
  assert.equal(decide(1).elegivel, false);
  // 1 milissegundo depois dos 7 dias já vale; 1 ms antes não
  const d = ms => elegivelVersaoAntiga({ versao: versaoParaRegra(), atual: atualAprovada(0, { client_decided_at: new Date(AGORA.getTime() - ms).toISOString(), updated_at: new Date(AGORA.getTime() - ms).toISOString() }),
    protecao: semPortfolio, tarefa: { status: 'concluido', deleted_at: null, atividades: [] }, notificacoes: [], agora: AGORA });
  assert.equal(d(JANELA_APROVACAO_MS).elegivel, false);
  assert.equal(d(JANELA_APROVACAO_MS + 1).elegivel, true);
  assert.equal(d(JANELA_APROVACAO_MS - 1).elegivel, false);
});

test('elegibilidade da versão antiga: todas as travas, na ordem', () => {
  const base = { versao: versaoParaRegra(), atual: atualAprovada(24 * 10), protecao: semPortfolio, tarefa: tarefaOk(24 * 10), notificacoes: [], agora: AGORA };
  assert.equal(elegivelVersaoAntiga(base).elegivel, true);
  const cat = o => elegivelVersaoAntiga({ ...base, ...o }).categoria;
  assert.equal(cat({ versao: versaoParaRegra({ stream_uid: null }) }), 'ignorada');
  assert.equal(cat({ versao: versaoParaRegra({ stream_status: 'limpo' }) }), 'ignorada');
  assert.equal(cat({ versao: versaoParaRegra({ id: 'cur' }) }), 'poupado_versao_atual', 'a atual nunca sai');
  assert.equal(cat({ atual: null }), 'poupado_versao_atual');
  assert.equal(cat({ atual: atualAprovada(240, { status: 'EM_REVISAO_CLIENTE' }) }), 'poupado_atual_nao_aprovada', 'grupo com versão nova ainda em revisão');
  assert.equal(cat({ versao: versaoParaRegra({ status: 'APROVADO' }) }), 'poupado_antiga_aprovada');
  assert.equal(cat({ versao: versaoParaRegra({ client_decision: 'aprovado' }) }), 'poupado_antiga_aprovada');
  assert.equal(cat({ tarefa: { status: 'em_andamento', deleted_at: null, atividades: [] } }), 'poupado_tarefa_nao_concluida');
  assert.equal(cat({ tarefa: { status: 'entregue', deleted_at: null, atividades: [] } }), 'poupado_tarefa_nao_concluida');
  assert.equal(cat({ tarefa: { status: 'concluido', deleted_at: diasAtras(1), atividades: [] } }), 'poupado_tarefa_nao_concluida', 'tarefa apagada');
  assert.equal(cat({ tarefa: null }), 'poupado_tarefa_nao_concluida', 'tarefa inexistente');
  assert.equal(cat({ atual: atualAprovada(240, { task_id: null }) }), 'poupado_tarefa_nao_concluida', 'sem tarefa');
  assert.equal(cat({ atual: { id: 'cur', group_id: 'g', versao: 2, status: 'APROVADO', task_id: 't1' }, tarefa: { status: 'concluido', deleted_at: null, atividades: [] } }), 'poupado_sem_data', 'sem nenhuma data = não apaga');
  assert.equal(cat({ protecao: montarProtecaoPortfolio([{ video_version_id: 'ant', group_id: 'g' }], []) }), 'poupado_portfolio');
  assert.equal(cat({ protecao: null }), 'poupado_portfolio', 'sem proteção = falha fechada');
});

test('órfãos: >24h elegível; <24h, sem criação e sem version_id poupados; uid ou version_id existentes = em uso', () => {
  const v = { id: 'vid-existe', group_id: 'g1', stream_uid: 'UIDBANCO', file_name: 'A_v1.mp4' };
  const ctx = { uidsDoBanco: new Set(['UIDBANCO']), versoesPorId: new Map([['vid-existe', v]]), protecao: semPortfolio, agora: AGORA };
  const um = item => planejarOrfaos({ ...ctx, streamVideos: [item] });
  const cat = item => { const r = um(item); return (r.candidatos[0] ?? r.poupados[0]).categoria; };
  assert.equal(cat({ uid: 'X1', created: horasAtras(25), meta: { version_id: 'sumiu' } }), 'orfao_elegivel');
  assert.equal(cat({ uid: 'X2', created: horasAtras(24), meta: { version_id: 'sumiu' } }), 'poupado_orfao_menos_24h', 'exatamente 24 h não basta');
  assert.equal(cat({ uid: 'X3', created: horasAtras(23), meta: { version_id: 'sumiu' } }), 'poupado_orfao_menos_24h');
  assert.equal(cat({ uid: 'X4', created: null, meta: { version_id: 'sumiu' } }), 'poupado_orfao_sem_criacao');
  assert.equal(cat({ uid: 'X5', created: 'lixo', meta: { version_id: 'sumiu' } }), 'poupado_orfao_sem_criacao');
  assert.equal(cat({ uid: 'X6', created: horasAtras(500), meta: { name: 'externo.mp4' } }), 'desconhecido', 'sem version_id: só lista');
  assert.equal(cat({ uid: 'X7', created: horasAtras(500), meta: { version_id: '' } }), 'desconhecido');
  assert.equal(cat({ uid: 'UIDBANCO', created: horasAtras(500), meta: { version_id: 'sumiu' } }), 'em_uso');
  assert.equal(cat({ uid: 'X8', created: horasAtras(500), meta: { version_id: 'vid-existe' } }), 'em_uso', 'version_id ainda existe no banco');
});

test('órfãos e portfólio: version_id promovido, de grupo promovido, uid protegido e nome do grupo nunca são candidatos', () => {
  const prom = { id: 'prom', group_id: 'gP', stream_uid: 'UP', file_name: 'FilmeInstitucional_V3.mp4' };
  const irma = { id: 'irma', group_id: 'gP', stream_uid: 'UI', file_name: 'FilmeInstitucional_V4.mp4' };
  const protecao = montarProtecaoPortfolio([{ video_version_id: 'prom', group_id: 'gP' }], [prom, irma]);
  const ctx = { uidsDoBanco: new Set(['UP', 'UI']), versoesPorId: new Map([['prom', prom], ['irma', irma]]), protecao, agora: AGORA };
  const velho = { created: horasAtras(900) };
  const orfaos = [
    { uid: 'O1', ...velho, meta: { version_id: 'prom', name: 'x' } },
    { uid: 'O2', ...velho, meta: { version_id: 'irma', name: 'x' } },
    { uid: 'O3', ...velho, meta: { version_id: 'gP', name: 'x' } },
    { uid: 'O4', ...velho, meta: { version_id: 'apagada-do-banco', name: 'FilmeInstitucional_V2' } }, // a V2 que já não existe no banco
    { uid: 'O5', ...velho, meta: { version_id: 'apagada-do-banco', name: 'FilmeInstitucional_V1.mov' } },
    { uid: 'O6', ...velho, meta: { name: 'FilmeInstitucional_V0.mp4' } }, // nem version_id tem, mas o nome é do grupo
    { uid: 'UP', ...velho, meta: { version_id: 'x', name: 'x' } },
  ];
  const r = planejarOrfaos({ ...ctx, streamVideos: orfaos });
  assert.deepEqual(r.candidatos, [], 'nenhum candidato');
  for (const uid of ['O1', 'O2', 'O3', 'O4', 'O5', 'O6']) assert.equal(r.poupados.find(p => p.uid === uid).categoria, 'poupado_portfolio', uid);
  // sem a ligação, o mesmo vídeo velho é candidato
  const livre = planejarOrfaos({ ...ctx, streamVideos: [{ uid: 'L1', ...velho, meta: { version_id: 'apagada', name: 'Outro Filme_v1.mp4' } }] });
  assert.equal(livre.candidatos.length, 1);
  // sem proteção calculada, nada é candidato
  const semProt = planejarOrfaos({ ...ctx, protecao: null, streamVideos: [{ uid: 'L2', ...velho, meta: { version_id: 'apagada' } }] });
  assert.equal(semProt.candidatos.length, 0);
});

// ═══ A rodada (banco e Cloudflare falsos) ═══════════════════════════════════════════════════════════════════════════

test('rodada real: apaga só versões antigas elegíveis e órfãos, marca "limpo" e mantém tudo o mais', async () => {
  const w = mundo();
  const g1 = w.grupo({ nome: 'Elegivel', antigas: 2, h: 24 * 10 });
  const atual = g1.atual;
  const o1 = orfao();
  const { relatorio, db, nuvem } = await rodar(w, { orfaos: [o1] });
  assert.equal(relatorio.ok, true);
  assert.equal(relatorio.dry_run, false);
  const apagados = uidsApagadosPor(nuvem);
  assert.deepEqual([...apagados].sort(), [g1.antigas[0].stream_uid, g1.antigas[1].stream_uid, o1.uid].sort());
  assert.equal(apagados.has(atual.stream_uid), false, 'a versão atual nunca sai');
  for (const a of g1.antigas) {
    const linha = w.t.video_versions.find(v => v.id === a.id);
    assert.equal(linha.stream_status, 'limpo');
    assert.equal(linha.stream_hls, null);
    assert.equal(linha.stream_uid, a.stream_uid, 'stream_uid é mantido');
  }
  const linhaAtual = w.t.video_versions.find(v => v.id === atual.id);
  assert.equal(linhaAtual.stream_status, 'pronto');
  // nada além de stream_status/stream_hls foi gravado, e só em video_versions
  assert.deepEqual(db.registro.atualizacoes.map(a => a.tabela), ['video_versions', 'video_versions']);
  for (const a of db.registro.atualizacoes) assert.deepEqual(Object.keys(a.patch).sort(), ['stream_hls', 'stream_status']);
  assert.deepEqual(db.registro.exclusoes, [], 'nenhuma linha do banco é apagada');
  assert.equal(w.t.video_versions.length, 3);
  assert.equal(relatorio.contagens.versao_antiga_elegivel, 2);
  assert.equal(relatorio.contagens.orfao_elegivel, 1);
  assert.equal(relatorio.minutos_liberados, relatorio.minutos_a_liberar);
  assert.ok(relatorio.minutos_liberados > 0);
  assert.equal(relatorio.apagados.length, 3);
  // o resumo foi para o log da rodada
  assert.ok(w.t.drive_sync_log.some(l => l.action === 'stream_cleanup' && /3 apagada/.test(l.detail)));
});

test('REGRA #0: o portfólio (promovida, irmãs do grupo, grupo da antiga, uid compartilhado e órfão do grupo) nunca recebe DELETE', async () => {
  const w = mundo();
  // A) promovida é a ATUAL; as irmãs antigas seriam elegíveis (aprovado há 30 dias, tarefa concluída)
  const A = w.grupo({ nome: 'ClienteA', antigas: 3, h: 24 * 30 });
  w.promover(A.atual);
  // B) promovida é uma ANTIGA; a atual aprovada também fica protegida pelo grupo
  const B = w.grupo({ nome: 'ClienteB', antigas: 2, h: 24 * 30 });
  w.promover(B.antigas[0]);
  // C) uid compartilhado: uma versão de grupo comum aponta para a mesma cópia da promovida
  const C = w.grupo({ nome: 'Comum', antigas: 1, h: 24 * 30 });
  C.antigas[0].stream_uid = A.atual.stream_uid;
  // D) um grupo elegível de controle (precisa ser apagado, senão o teste não prova nada)
  const D = w.grupo({ nome: 'Controle', antigas: 1, h: 24 * 30 });
  // órfãos: do grupo promovido (por version_id de irmã, por grupo e por nome) e um livre de controle
  const livre = orfao({ meta: { name: 'Livre_v1.mp4', version_id: uuid() } });
  const orfaos = [
    orfao({ meta: { name: 'x.mp4', version_id: A.antigas[1].id } }),
    orfao({ meta: { name: 'x.mp4', version_id: A.g } }),
    orfao({ meta: { name: 'ClienteA_v0.mp4', version_id: uuid() } }),
    orfao({ meta: { name: 'ClienteB_v7.mp4', version_id: uuid() } }),
    livre,
  ];
  const { relatorio, nuvem } = await rodar(w, { orfaos });
  const apagados = uidsApagadosPor(nuvem);
  const protegidos = [...A.todas, ...B.todas].map(v => v.stream_uid);
  for (const uid of protegidos) assert.equal(apagados.has(uid), false, `uid do portfólio ${uid} não pode ser apagado`);
  // o uid compartilhado com a promovida NÃO sai, nem pela linha "comum"
  assert.equal(apagados.has(C.antigas[0].stream_uid), false);
  for (const o of orfaos.slice(0, 4)) assert.equal(apagados.has(o.uid), false, `órfão ligado ao portfólio ${o.meta.name}`);
  // controle: o que não é portfólio é apagado
  assert.deepEqual([...apagados].sort(), [D.antigas[0].stream_uid, livre.uid].sort());
  assert.ok(relatorio.contagens.poupado_portfolio >= 6);
  // as linhas protegidas continuam 'pronto' com stream_hls intacto
  for (const v of [...A.todas, ...B.todas]) assert.equal(w.t.video_versions.find(x => x.id === v.id).stream_status, 'pronto');
});

test('falha ao ler portfolio_videos: NADA é apagado e a rodada avisa (falha fechada)', async () => {
  const w = mundo();
  w.grupo({ antigas: 2, h: 24 * 30 });
  const { relatorio, nuvem, db } = await rodar(w, { orfaos: [orfao()], falhas: { portfolio_videos: { aPartirDaLeitura: 1 } } });
  assert.equal(relatorio.ok, false);
  assert.match(relatorio.erro_fatal, /portfólio/);
  assert.deepEqual(nuvem.apagados(), []);
  assert.deepEqual(db.registro.atualizacoes, []);
  assert.equal(nuvem.chamadas.length, 0, 'nem consultou o Stream');
  assert.ok(w.t.drive_sync_log.some(l => l.status === 'error' && /NÃO rodou/.test(l.detail)));
});

test('a leitura do portfólio falha só na reconferência (antes do DELETE): a rodada para e nada mais é apagado', async () => {
  const w = mundo();
  w.grupo({ nome: 'A', antigas: 1, h: 24 * 30 });
  w.grupo({ nome: 'B', antigas: 1, h: 24 * 30 });
  // 1ª leitura = plano; a partir da 2ª = reconferência antes do primeiro DELETE
  const { relatorio, nuvem } = await rodar(w, { orfaos: [orfao()], falhas: { portfolio_videos: { aPartirDaLeitura: 2 } } });
  assert.deepEqual(nuvem.apagados(), []);
  assert.equal(relatorio.apagados.length, 0);
  assert.ok(relatorio.avisos.some(a => /interrompida/.test(a)));
  assert.equal(relatorio.nao_processados, 3);
});

test('promoção feita no meio da rodada: a reconferência imediatamente antes do DELETE pega e poupa', async () => {
  const w = mundo();
  const g = w.grupo({ nome: 'Promovido-no-meio', antigas: 1, h: 24 * 30 });
  const outro = w.grupo({ nome: 'Outro', antigas: 1, h: 24 * 30 });
  // depois da leitura do plano, alguém promove o grupo "g" ao portfólio
  const { relatorio, nuvem } = await rodar(w, {
    aoLer: (tabela, n, t) => { if (tabela === 'portfolio_videos' && n === 2 && !t.portfolio_videos.length) t.portfolio_videos.push({ id: 'novo', video_version_id: g.atual.id, group_id: g.g }); },
  });
  const apagados = uidsApagadosPor(nuvem);
  assert.equal(apagados.has(g.antigas[0].stream_uid), false, 'promovido no meio da rodada não sai');
  assert.equal(apagados.has(outro.antigas[0].stream_uid), true);
  assert.equal(relatorio.contagens.poupado_portfolio >= 1, true);
  assert.equal(w.t.video_versions.find(v => v.id === g.antigas[0].id).stream_status, 'pronto');
});

test('órfão: reconferência vê que o version_id passou a existir (upload em andamento) e não apaga', async () => {
  const w = mundo();
  const o = orfao();
  const { nuvem, relatorio } = await rodar(w, {
    orfaos: [o],
    aoLer: (tabela, n, t) => { if (tabela === 'portfolio_videos' && n === 2) t.video_versions.push({ id: o.meta.version_id, project_id: 'p', group_id: o.meta.version_id, versao: 1, file_name: 'novo.mp4', status: 'EM_REVISAO_INTERNA', stream_uid: null }); },
  });
  assert.deepEqual(nuvem.apagados(), []);
  assert.equal(relatorio.contagens.poupado_reconferencia, 1);
});

test('travas na rodada: atual não aprovada, antiga aprovada, tarefa em andamento/sem tarefa/apagada e <7 dias ficam', async () => {
  const w = mundo();
  const casos = {
    atualNaoAprovada: w.grupo({ nome: 'a', atual: 'EM_REVISAO_CLIENTE', h: 24 * 30 }),
    antigaAprovada: w.grupo({ nome: 'b', antigaStatus: 'APROVADO', h: 24 * 30 }),
    tarefaAndamento: w.grupo({ nome: 'c', tarefa: 'em_andamento', h: 24 * 30 }),
    semTarefa: w.grupo({ nome: 'd', semTarefa: true, h: 24 * 30 }),
    tarefaApagada: w.grupo({ nome: 'e', tarefaApagada: true, h: 24 * 30 }),
    seisDias23h: w.grupo({ nome: 'f', h: 167 }),
    seteDias: w.grupo({ nome: 'g', h: 168 }),
    seteDias1h: w.grupo({ nome: 'h', h: 169 }),
    semData: w.grupo({ nome: 'i', h: 24 * 30, datas: { updated_at: null, client_decision: null, client_decided_at: null } }),
    atualizadoRecente: w.grupo({ nome: 'j', h: 24 * 30, datas: { updated_at: horasAtras(5) } }), // cliente aprovou há 30 d, mas mexeram há 5 h
    ok: w.grupo({ nome: 'ok', h: 24 * 30 }),
  };
  // 'semData': tira também o aviso e a conclusão da tarefa
  w.t.notifications = w.t.notifications.filter(n => n.data.video_version_id !== casos.semData.atual.id);
  w.t.task_activity = w.t.task_activity.filter(a => a.task_id !== casos.semData.tarefaId);
  const { nuvem } = await rodar(w);
  const apagados = uidsApagadosPor(nuvem);
  const sairam = Object.entries(casos).filter(([, c]) => c.antigas.some(a => apagados.has(a.stream_uid))).map(([k]) => k).sort();
  assert.deepEqual(sairam, ['ok', 'seteDias1h']);
  for (const c of Object.values(casos)) assert.equal(apagados.has(c.atual.stream_uid), false, 'versão atual nunca sai');
});

test('dry_run: true e dry_run ausente NÃO chamam DELETE nem gravam no banco, mas devolvem os candidatos', async () => {
  for (const dryRun of [true, undefined]) {
    const w = mundo();
    const g = w.grupo({ antigas: 2, h: 24 * 30 });
    const o = orfao();
    const { relatorio, nuvem, db } = await rodar(w, { orfaos: [o], dryRun });
    assert.equal(relatorio.dry_run, true);
    assert.deepEqual(nuvem.apagados(), []);
    assert.deepEqual(nuvem.chamadas.filter(c => c.metodo !== 'GET'), []);
    assert.deepEqual(db.registro.atualizacoes, []);
    assert.deepEqual(db.registro.exclusoes, []);
    assert.equal(relatorio.candidatos.length, 3);
    assert.deepEqual(relatorio.candidatos.map(c => c.uid).sort(), [g.antigas[0].stream_uid, g.antigas[1].stream_uid, o.uid].sort());
    assert.equal(relatorio.apagados.length, 0);
    assert.ok(relatorio.minutos_a_liberar > 0);
    for (const v of w.t.video_versions) assert.equal(v.stream_status, 'pronto');
    // cada candidato traz uid, nome, version_id, grupo, motivo, data e fonte
    const versao = relatorio.candidatos.find(c => c.tipo === 'versao');
    for (const k of ['uid', 'nome', 'version_id', 'grupo', 'motivo', 'aprovado_em', 'fonte_da_data']) assert.ok(versao[k] !== undefined, k);
    assert.ok(w.t.drive_sync_log.some(l => /SIMULAÇÃO/.test(l.detail)), 'a simulação deixa o resumo no log');
  }
});

test('a Edge Function só apaga com dry_run === false explícito e nunca expõe segredo', () => {
  const fonte = ler('supabase/functions/stream-cleanup/index.ts');
  assert.match(fonte, /dryRun: ehSimulacao\(corpo\)/);
  assert.doesNotMatch(fonte, /dry_run\s*!==?\s*true/);
  assert.match(fonte, /x-drive-secret/);
  assert.match(fonte, /DRIVE_WEBHOOK_SECRET/);
  assert.match(fonte, /unauthorized/);
  assert.match(fonte, /CLOUDFLARE_STREAM_TOKEN/);
  assert.match(fonte, /CLOUDFLARE_ACCOUNT_ID/);
  assert.match(fonte, /--no-verify-jwt/);
  assert.doesNotMatch(fonte, /console\.log\([^)]*(TOKEN|SECRET)/i);
});

test('idempotência: a 2ª rodada não tenta apagar de novo o que já está "limpo" nem o que já saiu do Stream', async () => {
  const w = mundo();
  const g = w.grupo({ antigas: 2, h: 24 * 30 });
  const o = orfao();
  const db = bancoFalso(w.t);
  const nuvem = cloudflareFalso({ videos: w.stream([o]) });
  const r1 = await rodar(w, { banco: db, cloudflareOpc: nuvem });
  assert.equal(r1.relatorio.apagados.length, 3);
  const deletesDepoisDa1 = nuvem.apagados().length;
  const r2 = await rodar(w, { banco: db, cloudflareOpc: nuvem });
  assert.equal(r2.relatorio.candidatos.length, 0);
  assert.equal(r2.relatorio.apagados.length, 0);
  assert.equal(nuvem.apagados().length, deletesDepoisDa1, 'nenhum DELETE novo');
  assert.equal(g.antigas.every(a => w.t.video_versions.find(v => v.id === a.id).stream_status === 'limpo'), true);
});

test('404 do Stream conta como sucesso e a linha é marcada "limpo" (cura o caso "apagou no Stream mas não marcou o banco")', async () => {
  const w = mundo();
  const g = w.grupo({ antigas: 1, h: 24 * 30 });
  const uid = g.antigas[0].stream_uid;
  const { relatorio } = await rodar(w, { cf: { respostas: { [uid]: [404] } } });
  assert.equal(relatorio.falhas.length, 0);
  assert.equal(relatorio.ja_nao_existiam, 1);
  assert.equal(w.t.video_versions.find(v => v.id === g.antigas[0].id).stream_status, 'limpo');
});

test('limites: 429 recua e tenta de novo; 429 persistente para a rodada; limite por rodada e tempo respeitados', async () => {
  // 429 e depois 200: apaga
  let w = mundo();
  let g = w.grupo({ antigas: 1, h: 24 * 30 });
  let r = await rodar(w, { cf: { respostas: { [g.antigas[0].stream_uid]: [429, 429, 200] } } });
  assert.equal(r.relatorio.apagados.length, 1);
  assert.equal(r.relatorio.falhas.length, 0);
  // 429 sempre: para, registra e deixa o resto para o dia seguinte; nada é marcado
  w = mundo();
  const g1 = w.grupo({ nome: 'a', antigas: 1, h: 24 * 30 });
  const g2 = w.grupo({ nome: 'b', antigas: 1, h: 24 * 31 });
  r = await rodar(w, { cf: { respostas: { [g1.antigas[0].stream_uid]: [429, 429, 429, 429, 429, 429], [g2.antigas[0].stream_uid]: [429, 429, 429, 429, 429, 429] } } });
  assert.equal(r.relatorio.apagados.length, 0);
  assert.equal(r.relatorio.falhas.length, 1, 'só uma tentativa e para');
  assert.equal(r.relatorio.nao_processados, 1);
  assert.ok(r.relatorio.avisos.some(a => /429|desacelerar/.test(a)));
  assert.equal(w.t.video_versions.filter(v => v.stream_status === 'limpo').length, 0);
  // limite por rodada
  w = mundo();
  for (let i = 0; i < 5; i++) w.grupo({ nome: `n${i}`, antigas: 1, h: 24 * (20 + i) });
  r = await rodar(w, { limite: 2 });
  assert.equal(r.relatorio.apagados.length, 2);
  assert.equal(r.relatorio.nao_processados, 3);
  assert.equal(r.relatorio.limite, 2);
  // teto fixo de 300
  r = await rodar(mundo(), { limite: 99999 });
  assert.equal(r.relatorio.limite, 300);
  // orçamento de tempo
  w = mundo();
  for (let i = 0; i < 4; i++) w.grupo({ nome: `t${i}`, antigas: 1, h: 24 * (20 + i) });
  let tempo = 0;
  r = await rodar(w, { orcamentoMs: 1000, relogioMs: () => { tempo += 600; return tempo; } });
  assert.ok(r.relatorio.apagados.length < 4);
  assert.ok(r.relatorio.nao_processados > 0);
  assert.ok(r.relatorio.avisos.some(a => /tempo da rodada/.test(a)));
});

test('erro 5xx persistente é falha registrada (não derruba a rodada) e a linha NÃO é marcada', async () => {
  const w = mundo();
  const g1 = w.grupo({ nome: 'a', antigas: 1, h: 24 * 30 });
  const g2 = w.grupo({ nome: 'b', antigas: 1, h: 24 * 31 });
  const { relatorio } = await rodar(w, { cf: { respostas: { [g1.antigas[0].stream_uid]: [500, 500, 500, 500] } } });
  assert.equal(relatorio.falhas.length, 1);
  assert.equal(relatorio.apagados.length, 1, 'a outra segue');
  assert.equal(w.t.video_versions.find(v => v.id === g1.antigas[0].id).stream_status, 'pronto');
  assert.equal(w.t.video_versions.find(v => v.id === g2.antigas[0].id).stream_status, 'limpo');
  assert.ok(w.t.drive_sync_log.some(l => l.status === 'error' && /Falha ao apagar/.test(l.detail)));
});

test('uid dividido: só sai se TODAS as linhas que o usam saem', async () => {
  const w = mundo();
  const a = w.grupo({ nome: 'a', antigas: 1, h: 24 * 30 });
  const b = w.grupo({ nome: 'b', antigas: 1, h: 24 * 30, atual: 'EM_REVISAO_CLIENTE' });
  b.antigas[0].stream_uid = a.antigas[0].stream_uid; // a antiga de "b" não pode sair, e divide o uid com a antiga de "a"
  const { relatorio, nuvem } = await rodar(w);
  assert.deepEqual(nuvem.apagados(), []);
  assert.equal(relatorio.contagens.poupado_uid_compartilhado, 1);
});

test('listagem do Stream paginada: percorre todas as páginas e acha todos os órfãos', async () => {
  const w = mundo();
  const orfaos = Array.from({ length: 7 }, (_, i) => orfao({ created: new Date(AGORA.getTime() - (i + 3) * 86400_000).toISOString() }));
  const { relatorio, nuvem } = await rodar(w, { orfaos, cf: { capPagina: 3 } });
  assert.equal(relatorio.videos_no_stream, 7);
  assert.equal(relatorio.apagados.length, 7);
  assert.deepEqual(new Set(nuvem.apagados()), new Set(orfaos.map(o => o.uid)));
  assert.ok(nuvem.chamadas.filter(c => c.metodo === 'GET').length >= 3, 'mais de uma página');
});

test('falha ao listar o Stream pula só os órfãos; as versões antigas seguem', async () => {
  const w = mundo();
  const g = w.grupo({ antigas: 1, h: 24 * 30 });
  const nuvem = cloudflareFalso({ videos: w.stream() });
  const original = nuvem.fetchFn;
  const falhaNaLista = async (url, init = {}) => (init.method ?? 'GET') === 'GET'
    ? { ok: false, status: 500, json: async () => ({ success: false, errors: [{ message: 'fora do ar' }] }) } : original(url, init);
  const { relatorio } = await rodar(w, { cloudflareOpc: { ...nuvem, fetchFn: falhaNaLista } });
  assert.ok(relatorio.avisos.some(a => /varredura de órfãos pulada/.test(a)));
  assert.equal(relatorio.apagados.length, 1);
  assert.equal(w.t.video_versions.find(v => v.id === g.antigas[0].id).stream_status, 'limpo');
});

test('sem credenciais do Cloudflare: avisa e não apaga nada', async () => {
  const w = mundo();
  w.grupo({ antigas: 1, h: 24 * 30 });
  const db = bancoFalso(w.t);
  const relatorio = await rodarLimpeza({ banco: criarBanco(db), cloudflare: criarCloudflare({ accountId: '', token: '', fetchFn: async () => { throw new Error('não devia chamar'); }, dormir: sleep0 }),
    agora: () => AGORA, dormir: sleep0, dryRun: false });
  assert.ok(relatorio.avisos.some(a => /CLOUDFLARE/.test(a)));
  assert.equal(relatorio.apagados.length, 0, 'sem credencial o DELETE falha e nada é marcado');
  assert.equal(w.t.video_versions.filter(v => v.stream_status === 'limpo').length, 0);
});

test('o token nunca vai para o relatório nem para o log', async () => {
  const w = mundo();
  w.grupo({ antigas: 1, h: 24 * 30 });
  const { relatorio } = await rodar(w, { orfaos: [orfao()] });
  assert.doesNotMatch(JSON.stringify(relatorio), new RegExp(TOKEN_FALSO));
  assert.doesNotMatch(JSON.stringify(w.t.drive_sync_log), new RegExp(TOKEN_FALSO));
});

test('uid fora do formato nunca vira caminho de DELETE', async () => {
  const nuvem = cloudflareFalso();
  const cf = criarCloudflare({ accountId: 'C', token: TOKEN_FALSO, fetchFn: nuvem.fetchFn, dormir: sleep0 });
  for (const uid of ['../../stream', 'abc', '', null, 'a/b/c/d/e/f/g/h/i/j/k', 'x'.repeat(100)]) {
    const r = await cf.apagar(uid);
    assert.equal(r.ok, false, String(uid));
  }
  assert.equal(nuvem.chamadas.length, 0);
});

test('o banco lê todas as páginas (o PostgREST corta em 1000 linhas)', async () => {
  const linhas = Array.from({ length: 2345 }, (_, i) => ({ id: `id-${String(i).padStart(5, '0')}`, video_version_id: `v${i}`, group_id: null }));
  const db = bancoFalso({ portfolio_videos: linhas });
  const banco = criarBanco(db);
  assert.equal((await banco.lerPortfolio()).length, 2345);
});

// ═══ Exclusão de versão e dedupe (drive-watch) ══════════════════════════════════════════════════════════════════════

/** Simula a ação 'delete' do drive-watch com a MESMA sequência do código: captura → apaga linhas (com cascade) → Stream. */
async function excluirVersoes(w, ids, { cf = {}, cfConfigurado = true, falhas, dbOpc } = {}) {
  const db = dbOpc ?? bancoFalso(w.t, { falhas });
  const banco = criarBanco(db);
  const nuvem = cloudflareFalso({ videos: w.stream(), ...cf });
  const cloudflare = criarCloudflare({ accountId: cfConfigurado ? 'CONTA' : '', token: cfConfigurado ? TOKEN_FALSO : '', fetchFn: nuvem.fetchFn, dormir: sleep0 });
  const logs = [];
  const antes = await capturarAntesDeExcluir(banco, ids);
  // delete das linhas + ON DELETE CASCADE do portfólio
  w.t.video_versions = w.t.video_versions.filter(v => !ids.includes(v.id));
  db.tabelas.video_versions = w.t.video_versions;
  w.t.portfolio_videos = w.t.portfolio_videos.filter(p => !ids.includes(p.video_version_id));
  db.tabelas.portfolio_videos = w.t.portfolio_videos;
  const resumo = await apagarCopiasDoStreamAposExclusao({
    banco, cloudflare, versoesApagadas: antes.versoes, protecaoAntes: antes.protecaoAntes,
    registrar: async (e, a, d, s) => { logs.push({ a, d, s }); }, origem: 'stream_cleanup_delete', dormir: sleep0,
  });
  return { resumo, nuvem, logs, antes };
}

test('excluir versão no Lulu apaga a cópia no Stream quando não é do portfólio e ninguém mais usa', async () => {
  const w = mundo();
  const g = w.grupo({ antigas: 2, h: 24 });
  const alvo = g.antigas[0];
  const { resumo, nuvem } = await excluirVersoes(w, [alvo.id]);
  assert.deepEqual(nuvem.apagados(), [alvo.stream_uid]);
  assert.deepEqual(resumo.apagados, [alvo.stream_uid]);
});

test('excluir versão do PORTFÓLIO (a promovida, a irmã ou o grupo todo) não apaga nada no Stream, mesmo com o ON DELETE CASCADE', async () => {
  const w = mundo();
  const g = w.grupo({ antigas: 2, h: 24 });
  w.promover(g.atual);
  // exclui a promovida (a linha do portfólio some por cascade) e uma irmã do grupo
  const { nuvem, resumo } = await excluirVersoes(w, [g.atual.id, g.antigas[0].id]);
  assert.deepEqual(nuvem.apagados(), [], 'a proteção foi lida ANTES de apagar a linha');
  assert.equal(resumo.poupados.length, 2);
  assert.ok(resumo.poupados.every(p => p.motivo === 'portfólio'));
  // excluir TODAS as versões do grupo do portfólio também não apaga nada
  const w2 = mundo();
  const g2 = w2.grupo({ antigas: 2, h: 24 });
  w2.promover(g2.antigas[1]);
  const r2 = await excluirVersoes(w2, g2.todas.map(v => v.id));
  assert.deepEqual(r2.nuvem.apagados(), []);
});

test('excluir uma versão comum que divide o stream_uid com a promovida: a cópia do portfólio fica', async () => {
  const w = mundo();
  const prom = w.grupo({ nome: 'Prom', antigas: 0, h: 24 });
  w.promover(prom.atual);
  const comum = w.grupo({ nome: 'Comum', antigas: 1, h: 24 });
  comum.antigas[0].stream_uid = prom.atual.stream_uid;
  const { nuvem, resumo } = await excluirVersoes(w, [comum.antigas[0].id]);
  assert.deepEqual(nuvem.apagados(), []);
  assert.equal(resumo.poupados[0].motivo, 'portfólio');
});

test('excluir versão: não apaga se outra video_versions ainda usa o mesmo stream_uid', async () => {
  const w = mundo();
  const g = w.grupo({ antigas: 2, h: 24 });
  g.antigas[1].stream_uid = g.antigas[0].stream_uid;
  const { nuvem, resumo } = await excluirVersoes(w, [g.antigas[0].id]);
  assert.deepEqual(nuvem.apagados(), []);
  assert.equal(resumo.poupados[0].motivo, 'outra versão usa a mesma cópia');
});

test('excluir versão: erro do Stream (429, 5xx, rede) não quebra nada e fica no log; credencial ausente também', async () => {
  const w = mundo();
  const g = w.grupo({ antigas: 1, h: 24 });
  const alvo = g.antigas[0];
  const r = await excluirVersoes(w, [alvo.id], { cf: { respostas: { [alvo.stream_uid]: [500, 500, 500, 500] } } });
  assert.equal(r.resumo.falhas.length, 1);
  assert.ok(r.logs.some(l => l.s === 'error' && /falha/.test(l.d)));
  // rede caindo: o fetch lança
  const w2 = mundo();
  const g2 = w2.grupo({ antigas: 1, h: 24 });
  const db2 = bancoFalso(w2.t);
  const banco2 = criarBanco(db2);
  const antes = await capturarAntesDeExcluir(banco2, [g2.antigas[0].id]);
  w2.t.video_versions = w2.t.video_versions.filter(v => v.id !== g2.antigas[0].id);
  db2.tabelas.video_versions = w2.t.video_versions;
  const resumo = await apagarCopiasDoStreamAposExclusao({
    banco: banco2, cloudflare: criarCloudflare({ accountId: 'C', token: 'T', fetchFn: async () => { throw new Error('rede caiu'); }, dormir: sleep0 }),
    versoesApagadas: antes.versoes, protecaoAntes: antes.protecaoAntes, registrar: async () => {}, origem: 'x', dormir: sleep0,
  });
  assert.equal(resumo.falhas.length, 1);
  // sem credenciais: não chama nada e registra
  const w3 = mundo();
  const g3 = w3.grupo({ antigas: 1, h: 24 });
  const r3 = await excluirVersoes(w3, [g3.antigas[0].id], { cfConfigurado: false });
  assert.equal(r3.nuvem.chamadas.length, 0);
  assert.ok(r3.logs.some(l => /sem credenciais/.test(l.d)));
});

test('excluir versão: se o portfólio não puder ser lido ANTES, o Stream não é tocado (e a exclusão no Lulu segue)', async () => {
  const w = mundo();
  const g = w.grupo({ antigas: 1, h: 24 });
  const db = bancoFalso(w.t, { falhas: { portfolio_videos: { aPartirDaLeitura: 1 } } });
  const banco = criarBanco(db);
  const antes = await capturarAntesDeExcluir(banco, [g.antigas[0].id]);
  assert.equal(antes.protecaoAntes, null);
  assert.ok(antes.erro);
  const nuvem = cloudflareFalso({ videos: w.stream() });
  const logs = [];
  const resumo = await apagarCopiasDoStreamAposExclusao({
    banco, cloudflare: criarCloudflare({ accountId: 'C', token: TOKEN_FALSO, fetchFn: nuvem.fetchFn, dormir: sleep0 }),
    versoesApagadas: antes.versoes, protecaoAntes: antes.protecaoAntes, registrar: async (e, a, d, s) => logs.push({ d, s }), origem: 'x', dormir: sleep0,
  });
  assert.deepEqual(nuvem.apagados(), []);
  assert.deepEqual(resumo.apagados, []);
  assert.ok(logs.some(l => l.s === 'error' && /Não consegui ler o portfólio antes/.test(l.d)), 'o motivo fica no log');
  // as versões lidas seguem junto (o log tem o que explicar), mas sem a proteção o Stream não é tocado
  assert.equal(antes.versoes.length, 1);
});

test('dedupe: a cópia duplicada some do Stream só se não for do portfólio; a gêmea que fica não é tocada', async () => {
  const w = mundo();
  const g = w.grupo({ antigas: 0, h: 24 });
  // gêmea = a atual (fica); duplicada = outra linha do mesmo grupo e nome, com cópia própria no Stream
  const dup = { ...g.atual, id: uuid(), versao: 2, stream_uid: uidStream(), created_at: new Date(new Date(g.atual.created_at).getTime() + 5000).toISOString() };
  w.t.video_versions.push(dup);
  const r = await excluirVersoes(w, [dup.id]);
  assert.deepEqual(r.nuvem.apagados(), [dup.stream_uid]);
  assert.equal(r.nuvem.apagados().includes(g.atual.stream_uid), false);
  // mesmo caso, mas o grupo está no portfólio: nada é apagado
  const w2 = mundo();
  const g2 = w2.grupo({ antigas: 0, h: 24 });
  w2.promover(g2.atual);
  const dup2 = { ...g2.atual, id: uuid(), versao: 2, stream_uid: uidStream() };
  w2.t.video_versions.push(dup2);
  const r2 = await excluirVersoes(w2, [dup2.id]);
  assert.deepEqual(r2.nuvem.apagados(), []);
});

test('drive-watch: a ordem é capturar portfólio → apagar linhas → apagar no Stream, e a resposta do delete não mudou', () => {
  const fonte = ler('supabase/functions/drive-watch/index.ts');
  // ação 'delete'
  const del = fonte.slice(fonte.indexOf("payload?.action === 'delete'"));
  const iCaptura = del.indexOf('capturarAntesDeExcluir');
  const iApagaLinhas = del.indexOf(".delete().in('id', payload.version_ids)");
  const iStream = del.indexOf('apagarCopiasDoStreamAposExclusao');
  assert.ok(iCaptura > 0 && iApagaLinhas > iCaptura && iStream > iApagaLinhas, 'captura antes, Stream depois de apagar as linhas');
  assert.match(del, /JSON\.stringify\(\{ ok: true, deleted: \(vers \|\| \[\]\)\.length \}\), \{ status: 200 \}/);
  assert.match(del, /trashed: true/, 'a lixeira do Drive continua');
  // dedupe
  const dd = fonte.slice(fonte.indexOf('async function dedupe'), fonte.indexOf('async function renameVersion'));
  const dCaptura = dd.indexOf('capturarAntesDeExcluir');
  const dApaga = dd.indexOf("await db.from('video_versions').delete().eq('id', c.id)");
  const dStream = dd.indexOf('apagarCopiasDoStreamAposExclusao');
  assert.ok(dCaptura > 0 && dApaga > dCaptura && dStream > dApaga);
  assert.match(dd, /stream_uid'?\)?/);
  // o Stream só é chamado por funções que nunca lançam; nenhum DELETE direto na API
  assert.doesNotMatch(fonte, /method: 'DELETE'/);
  assert.match(fonte, /CLOUDFLARE_STREAM_TOKEN/);
});

// ═══ A marcação 'limpo' e o resto do app ════════════════════════════════════════════════════════════════════════════

test("marcação 'limpo': os players só usam o Stream com 'pronto', então voltam ao Drive; nada reenvia nem reconfere", () => {
  const regra = v => (v.stream_status === 'pronto' ? v.stream_hls : null); // a mesma regra dos players
  assert.equal(regra({ stream_status: 'limpo', stream_hls: null }), null);
  assert.equal(regra({ stream_status: 'pronto', stream_hls: 'https://x/m.m3u8' }), 'https://x/m.m3u8');
  for (const [arquivo, trecho] of [
    ['src/pages/RevisaoPublica.tsx', "stream_status === 'pronto'"],
    ['src/components/producao/InternalReviewModal.tsx', "stream_status === 'pronto'"],
    ['src/pages/freela/FreelaRevisao.tsx', "stream_status === 'pronto'"],
    ['src/pages/Portfolio.tsx', "stream_status === 'pronto'"],
  ]) assert.ok(ler(arquivo).includes(trecho), `${arquivo} só usa o Stream com 'pronto'`);
  assert.match(ler('src/lib/videoThumb.ts'), /'pronto'/);
  // stream-ingest: 'lote' só pega stream_uid nulo; 'conferir' só olha 'processando' e 'pronto sem hls'; 'limpo' fica fora dos dois
  const ingest = ler('supabase/functions/stream-ingest/index.ts');
  assert.match(ingest, /\.is\('stream_uid', null\)\s*\n\s*\.or\(filtroStatus\)/);
  assert.match(ingest, /eq\('stream_status', 'processando'\)/);
  assert.match(ingest, /eq\('stream_status', 'pronto'\)\s*\n\s*\.is\('stream_hls', null\)/);
  assert.doesNotMatch(ingest, /'limpo'/, 'a stream-ingest não precisa conhecer o novo valor');
  // a RPC pública do portfólio só entrega o manifesto com 'pronto'
  assert.match(ler('supabase/migrations/20261209_portfolio_videos.sql'), /CASE WHEN vv\.stream_status = 'pronto' THEN vv\.stream_hls ELSE NULL END/);
  // não há CHECK em stream_status que rejeitaria o valor novo
  for (const f of readdirSync(join(RAIZ, 'supabase/migrations'))) {
    if (/^2026122[12]/.test(f)) continue;
    assert.doesNotMatch(ler(`supabase/migrations/${f}`), /CHECK\s*\([^)]*stream_status/i, f);
  }
});

test('o que é novo no repositório não apaga registros do banco: nada de DELETE FROM nem DROP nas migrations novas', () => {
  for (const f of ['2026122101_stream_limpeza_cron_simulacao.sql', '2026122102_stream_limpeza_cron_real.sql']) {
    const sql = ler(`supabase/migrations/${f}`);
    const semComentarios = sql.replace(/--.*$/gm, '');
    assert.doesNotMatch(semComentarios, /\b(DELETE\s+FROM|DROP\s+(TABLE|COLUMN|FUNCTION|SCHEMA)|TRUNCATE|ALTER\s+TABLE)\b/i, f);
  }
  const io = ler('supabase/functions/_shared/streamLimpezaIO.mjs') + ler('supabase/functions/stream-cleanup/index.ts');
  assert.doesNotMatch(io, /\.delete\(\)/, 'a limpeza nunca apaga linhas do banco');
});

test('migrations do cron: sem segredo literal, com o plano de volta, o Vault e o corpo certo em cada passo', () => {
  const sim = ler('supabase/migrations/2026122101_stream_limpeza_cron_simulacao.sql');
  const real = ler('supabase/migrations/2026122102_stream_limpeza_cron_real.sql');
  for (const sql of [sim, real]) {
    assert.match(sql, /cron\.schedule\(\s*'stream-cleanup-diario',\s*'30 6 \* \* \*'/);
    assert.match(sql, /'x-drive-secret', private\.drive_webhook_secret\(\)/, 'o segredo vem do Vault');
    assert.match(sql, /functions\/v1\/stream-cleanup/);
    assert.match(sql, /timeout_milliseconds := 120000/);
    assert.match(sql, /SELECT cron\.unschedule\('stream-cleanup-diario'\)/, 'plano de volta');
    assert.match(sql, /NÃO RODAR/);
    assert.doesNotMatch(sql, /x-drive-secret['"]?\s*,\s*'[A-Za-z0-9+/_=-]{16,}'/);
    assert.doesNotMatch(sql, /eyJ[A-Za-z0-9_-]{20,}/, 'nenhum JWT');
  }
  assert.match(sim, /body := '\{"dry_run": true\}'::jsonb/);
  assert.match(real, /body := '\{"dry_run": false\}'::jsonb/);
  assert.ok('2026122101_stream_limpeza_cron_simulacao.sql' < '2026122102_stream_limpeza_cron_real.sql', 'a simulação vem antes');
});
