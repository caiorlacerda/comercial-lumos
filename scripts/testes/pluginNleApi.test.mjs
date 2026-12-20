// Rodar: node --test scripts/testes/pluginNleApi.test.mjs
// API do plugin de revisão (Premiere / DaVinci): código de dispositivo, hashes, thumbnail, anotações, regras do freela,
// árvore projeto → vídeo → versões, destino pós-login e fumaça dos arquivos (funções, migration, rota).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALFABETO_DO_CODIGO, ehUuid, gerarCodigo, normalizarCodigo, gerarSegredo, gerarToken, sha256Hex, iguaisEmTempoConstante,
  tokenDoCabecalho, limitarTexto, thumbnailBaseUrl, fpsOuNull, duracaoOuNull, mapearAnotacao, tipoDoAutor,
  acessoEstaValido, acessoDoFreelaParaVideo, permissoesParaVideo, comentarioVisivel, podeResolverComentario, contarComentarios,
  montarArvore, filtrarPorBusca, aplicarContagens, emBlocos, montarVersao, montarComentarios, lerPedidoDeResolver,
  STATUS_DA_AUTORIZACAO, PREFIXO_DO_TOKEN,
} from '../../supabase/functions/_shared/pluginNle.mjs';
import { guardarDestinoDoLogin, consumirDestinoDoLogin } from '../../src/lib/linkDaTarefa.ts';
import { normalizarCodigoDoPlugin, ehCaminhoDeConectarPlugin, mensagemDoErroDoPlugin } from '../../src/lib/pluginConectar.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const P2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const T1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const T2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

// ---- Código, segredo, token e hash -------------------------------------------------------------
test('gerarCodigo: LULU-XXXX só com o alfabeto sem ambiguidade, e aleatório', () => {
  assert.equal(ALFABETO_DO_CODIGO.length, 32);
  assert.ok(!/[01IO]/.test(ALFABETO_DO_CODIGO));
  const vistos = new Set();
  for (let i = 0; i < 300; i++) {
    const c = gerarCodigo();
    assert.match(c, /^LULU-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
    vistos.add(c);
  }
  assert.ok(vistos.size > 250, `pouca variação: ${vistos.size}`);
});

test('normalizarCodigo: minúsculas, espaços e sem hífen viram LULU-XXXX; o resto é recusado', () => {
  for (const entrada of ['lulu-7k3p', ' LULU7K3P ', 'LULU-7K3P', 'lulu 7k3p', 'Lulu-7K3p']) assert.equal(normalizarCodigo(entrada), 'LULU-7K3P', entrada);
  for (const ruim of ['', 'LULU-7K3', 'LULU-7K3PP', 'LULU-7K30', 'LULU-7K3I', 'LULU-7K3O', 'LULU-7K3-', 'ABCD-7K3P', 'LULU-7K3P; drop', null, undefined, 123, {}, 'x'.repeat(100)]) {
    assert.equal(normalizarCodigo(ruim), null, String(ruim));
  }
});

test('sha256Hex: vetores conhecidos', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('segredo e token: 32 bytes em base64url, únicos, token com prefixo e sem "=" nem "+" "/"', () => {
  const s = gerarSegredo(), t = gerarToken();
  assert.match(s, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(t.startsWith(PREFIXO_DO_TOKEN));
  assert.match(t.slice(PREFIXO_DO_TOKEN.length), /^[A-Za-z0-9_-]{43}$/);
  const todos = new Set(Array.from({ length: 200 }, gerarToken));
  assert.equal(todos.size, 200);
  assert.notEqual(gerarSegredo(), s);
});

test('iguaisEmTempoConstante, tokenDoCabecalho e limitarTexto', () => {
  assert.equal(iguaisEmTempoConstante('abc', 'abc'), true);
  assert.equal(iguaisEmTempoConstante('abc', 'abd'), false);
  assert.equal(iguaisEmTempoConstante('abc', 'abcd'), false);
  assert.equal(iguaisEmTempoConstante('abc', null), false);
  assert.equal(tokenDoCabecalho('Bearer  xyz '), 'xyz');
  assert.equal(tokenDoCabecalho('bearer xyz'), 'xyz');
  assert.equal(tokenDoCabecalho(null), '');
  assert.equal(limitarTexto('a'.repeat(200), 80).length, 80);
  assert.equal(limitarTexto('   ', 80), null);
  assert.equal(limitarTexto(5, 80), null);
});

test('ehUuid', () => {
  assert.equal(ehUuid(U1), true);
  for (const ruim of ['', 'abc', U1 + 'x', null, undefined, 5, `${U1}; drop`]) assert.equal(ehUuid(ruim), false);
});

// ---- Miniatura -----------------------------------------------------------------------------------
test('thumbnailBaseUrl: só com stream pronto e hls no padrão do Cloudflare', () => {
  const hls = 'https://customer-nqy7rp9g0x77y65g.cloudflarestream.com/abc123/manifest/video.m3u8';
  assert.equal(thumbnailBaseUrl(hls, 'pronto'), 'https://customer-nqy7rp9g0x77y65g.cloudflarestream.com/abc123');
  assert.equal(thumbnailBaseUrl(hls, 'erro'), null);
  assert.equal(thumbnailBaseUrl(hls, 'processando'), null);
  assert.equal(thumbnailBaseUrl(hls, null), null);
  assert.equal(thumbnailBaseUrl(null, 'pronto'), null);
  assert.equal(thumbnailBaseUrl('', 'pronto'), null);
  assert.equal(thumbnailBaseUrl('http://x.com/abc/manifest/video.m3u8', 'pronto'), null);
  assert.equal(thumbnailBaseUrl('https://x.com/abc/video.m3u8', 'pronto'), null);
  assert.equal(thumbnailBaseUrl(123, 'pronto'), null);
});

// ---- Números e anotações -------------------------------------------------------------------------
test('fpsOuNull e duracaoOuNull', () => {
  assert.equal(fpsOuNull(23.976), 23.976);
  assert.equal(fpsOuNull('29.97'), 29.97);
  for (const ruim of [0, '0', null, undefined, -1, NaN, 'abc', '']) assert.equal(fpsOuNull(ruim), null, String(ruim));
  assert.equal(duracaoOuNull(123456), 123456);
  assert.equal(duracaoOuNull('9000'), 9000);
  assert.equal(duracaoOuNull(0), 0);
  for (const ruim of [null, undefined, '', 'x', -5, NaN]) assert.equal(duracaoOuNull(ruim), null, String(ruim));
});

test('mapearAnotacao: type→tool, data.color→color, data.points→points', () => {
  const a = mapearAnotacao({ id: 'a1', type: 'rect', data: { color: '#ef4444', points: [{ x: 0.18, y: 0.57 }, { x: 0.27, y: 0.71 }] } });
  assert.deepEqual(a, { id: 'a1', tool: 'rect', color: '#ef4444', points: [{ x: 0.18, y: 0.57 }, { x: 0.27, y: 0.71 }] });
  assert.equal(mapearAnotacao({ id: 'a2', type: 'arrow', data: { color: '#fff', points: [{ x: 0, y: 1 }] } }).tool, 'arrow');
  assert.equal(mapearAnotacao({ id: 'a3', type: 'draw', data: {} }).tool, 'draw');
});

test('mapearAnotacao: data vazio/nulo → color null e points []; pontos inválidos saem; imagem não devolve conteúdo', () => {
  for (const data of [null, undefined, {}, 'texto', 5]) {
    const a = mapearAnotacao({ id: 'x', type: 'rect', data });
    assert.equal(a.color, null);
    assert.deepEqual(a.points, []);
  }
  assert.deepEqual(mapearAnotacao({ id: 'x', type: 'rect', data: { points: [{ x: 1, y: 2 }, { x: 'a', y: 3 }, null, { y: 1 }] } }).points, [{ x: 1, y: 2 }]);
  assert.equal(mapearAnotacao({ id: 'x', type: 'rect', data: { color: '' } }).color, null);
  const img = mapearAnotacao({ id: 'i', type: 'image', data: { color: '#000', src: 'data:image/png;base64,AAAA', points: [{ x: 0.1, y: 0.1 }] } });
  assert.equal(img.tool, 'image');
  assert.deepEqual(img.points, []);
  assert.ok(!JSON.stringify(img).includes('base64'));
});

test('tipoDoAutor: is_team = false é sempre cliente', () => {
  assert.equal(tipoDoAutor({ is_team: false, author_tipo: 'equipe' }), 'cliente');
  assert.equal(tipoDoAutor({ is_team: true, author_tipo: 'freela' }), 'freela');
  assert.equal(tipoDoAutor({ is_team: true, author_tipo: null }), 'equipe');
  assert.equal(tipoDoAutor({ is_team: false, author_tipo: null }), 'cliente');
});

// ---- Regras do freela ----------------------------------------------------------------------------
const acesso = (o = {}) => ({ project_id: P1, task_id: null, ver_videos: true, ver_comentarios_cliente: false, ativo: true, valido_ate: null, ...o });
const video = (o = {}) => ({ project_id: P1, task_id: T1, ...o });
const AGORA = new Date('2026-12-19T12:00:00Z');

test('freela: linha do projeto inteiro x linha da tarefa', () => {
  assert.deepEqual(acessoDoFreelaParaVideo([acesso()], P1, T1, AGORA), { ver_videos: true, ver_comentarios_cliente: false });
  // projeto inteiro vale também com tarefa nula no vídeo
  assert.ok(acessoDoFreelaParaVideo([acesso()], P1, null, AGORA));
  // só a tarefa T1: vale para T1, não para T2 nem para vídeo sem tarefa
  const soTarefa = [acesso({ task_id: T1 })];
  assert.ok(acessoDoFreelaParaVideo(soTarefa, P1, T1, AGORA));
  assert.equal(acessoDoFreelaParaVideo(soTarefa, P1, T2, AGORA), null);
  assert.equal(acessoDoFreelaParaVideo(soTarefa, P1, null, AGORA), null);
  // outro projeto
  assert.equal(acessoDoFreelaParaVideo([acesso()], P2, T1, AGORA), null);
  assert.equal(acessoDoFreelaParaVideo([], P1, T1, AGORA), null);
  assert.equal(acessoDoFreelaParaVideo(null, P1, T1, AGORA), null);
});

test('freela: ativo = false e valido_ate vencido não valem; futuro vale', () => {
  assert.equal(acessoDoFreelaParaVideo([acesso({ ativo: false })], P1, T1, AGORA), null);
  assert.equal(acessoDoFreelaParaVideo([acesso({ valido_ate: '2026-12-18T00:00:00Z' })], P1, T1, AGORA), null);
  assert.equal(acessoDoFreelaParaVideo([acesso({ valido_ate: '2026-12-19T12:00:00Z' })], P1, T1, AGORA), null);   // vence exatamente agora
  assert.ok(acessoDoFreelaParaVideo([acesso({ valido_ate: '2026-12-20T00:00:00Z' })], P1, T1, AGORA));
  assert.equal(acessoEstaValido({ ativo: true, valido_ate: 'lixo' }, AGORA), false);
  assert.equal(acessoEstaValido(null, AGORA), false);
});

test('freela: ver_videos = false não enxerga o vídeo (permissoesParaVideo = null)', () => {
  assert.equal(permissoesParaVideo('freela', [acesso({ ver_videos: false })], video(), AGORA), null);
  assert.equal(permissoesParaVideo('freela', [], video(), AGORA), null);
  assert.deepEqual(permissoesParaVideo('freela', [acesso()], video(), AGORA), { can_see_client_comments: false, can_resolve: true });
});

test('freela: junção OR das duas linhas (projeto inteiro + tarefa)', () => {
  const linhas = [acesso({ ver_videos: false }), acesso({ task_id: T1, ver_videos: true, ver_comentarios_cliente: true })];
  assert.deepEqual(acessoDoFreelaParaVideo(linhas, P1, T1, AGORA), { ver_videos: true, ver_comentarios_cliente: true });
  // a linha da tarefa T1 não ajuda no vídeo da tarefa T2: sobra só a do projeto inteiro (sem ver_videos)
  assert.deepEqual(acessoDoFreelaParaVideo(linhas, P1, T2, AGORA), { ver_videos: false, ver_comentarios_cliente: false });
  assert.equal(permissoesParaVideo('freela', linhas, video({ task_id: T2 }), AGORA), null);
  assert.deepEqual(permissoesParaVideo('freela', linhas, video(), AGORA), { can_see_client_comments: true, can_resolve: true });
});

test('equipe: sempre vê tudo e resolve tudo', () => {
  assert.deepEqual(permissoesParaVideo('equipe', [], video(), AGORA), { can_see_client_comments: true, can_resolve: true });
});

const COMENTARIOS = [
  { id: 'c1', is_team: true, resolved: false }, { id: 'c2', is_team: false, resolved: false },
  { id: 'c3', is_team: false, resolved: true }, { id: 'c4', is_team: true, resolved: true },
];

test('freela sem ver_comentarios_cliente: esconde comentário de cliente, tira das contagens e não resolve', () => {
  const sem = { can_see_client_comments: false, can_resolve: true };
  const com = { can_see_client_comments: true, can_resolve: true };
  assert.deepEqual(contarComentarios(COMENTARIOS, sem), { comment_count: 2, unresolved_count: 1 });
  assert.deepEqual(contarComentarios(COMENTARIOS, com), { comment_count: 4, unresolved_count: 2 });
  assert.deepEqual(contarComentarios([], com), { comment_count: 0, unresolved_count: 0 });
  assert.equal(comentarioVisivel({ is_team: false }, sem), false);
  assert.equal(comentarioVisivel({ is_team: true }, sem), true);
  assert.equal(podeResolverComentario({ is_team: false }, sem), false);
  assert.equal(podeResolverComentario({ is_team: true }, sem), true);
  assert.equal(podeResolverComentario({ is_team: false }, com), true);
  assert.equal(podeResolverComentario({ is_team: true }, { can_see_client_comments: true, can_resolve: false }), false);
});

// ---- Árvore ----------------------------------------------------------------------------------------
const proj = (id, code, name, cliente) => ({ id, code, name, clients: cliente ? { name: cliente } : null });
const ver = (id, project_id, o = {}) => ({ id, project_id, group_id: null, versao: 1, file_name: `${id}.mp4`, fps: 25, duration_ms: 1000, stream_uid: null, created_at: '2026-12-01T10:00:00Z', ...o });

test('árvore: group_id nulo usa o id; versões por número desc; título é o da mais recente; fps 0 → null; duração número', () => {
  const g = 'gggggggg-gggg-4ggg-8ggg-ggggggggggg1';
  const arv = montarArvore({
    projetos: [proj(P1, '#2026-310', 'Vídeo Gerente', 'Bradesco')],
    versoes: [
      ver('v1', P1, { group_id: g, versao: 1, file_name: 'Aula_v01.mp4', fps: 0 }),
      ver('v3', P1, { group_id: g, versao: 3, file_name: 'Aula_v03.mp4', fps: '23.976', duration_ms: '123456', created_at: '2026-12-05T10:00:00Z' }),
      ver('v2', P1, { group_id: g, versao: 2, file_name: 'Aula_v02.mp4' }),
      ver('solo', P1, { versao: 1, file_name: 'Solo.mp4', created_at: '2026-12-10T10:00:00Z' }),
    ],
    contagens: { v3: { comment_count: 12, unresolved_count: 4 } },
  });
  assert.equal(arv.projects.length, 1);
  const p = arv.projects[0];
  assert.deepEqual([p.id, p.numero, p.nome, p.cliente_nome], [P1, '#2026-310', 'Vídeo Gerente', 'Bradesco']);
  assert.deepEqual(p.videos.map(v => v.id), ['solo', g]);                  // o mais recente primeiro; sem grupo usa o id
  const video = p.videos[1];
  assert.equal(video.titulo, 'Aula_v03.mp4');
  assert.deepEqual(video.versoes.map(v => v.numero), [3, 2, 1]);
  assert.equal(video.versoes[0].fps, 23.976);
  assert.equal(video.versoes[0].duration_ms, 123456);
  assert.equal(typeof video.versoes[0].duration_ms, 'number');
  assert.equal(video.versoes[2].fps, null);                                // 0 = não medido
  assert.equal(video.versoes[0].comment_count, 12);
  assert.equal(video.versoes[0].unresolved_count, 4);
  assert.equal(video.versoes[1].comment_count, 0);
  assert.deepEqual(Object.keys(video.versoes[0]), ['id', 'numero', 'file_name', 'fps', 'duration_ms', 'stream_uid', 'created_at', 'comment_count', 'unresolved_count']);
});

test('árvore: mesma versão em ordem por created_at; projetos por code desc; sem versão não aparece; cliente nulo', () => {
  const arv = montarArvore({
    projetos: [proj(P1, '#2026-100', 'A', null), proj(P2, '#2026-310', 'B', 'C'), proj('p3', null, 'Sem código', null), proj('p4', '#2026-500', 'Sem vídeo', null)],
    versoes: [
      ver('a', P1), ver('b', P2),
      ver('c1', 'p3'),
      ver('x', P2, { group_id: 'g', versao: 2, created_at: '2026-12-01T09:00:00Z' }), ver('y', P2, { group_id: 'g', versao: 2, created_at: '2026-12-02T09:00:00Z' }),
    ],
    contagens: {},
  });
  assert.deepEqual(arv.projects.map(p => p.numero), ['#2026-310', '#2026-100', null]);
  assert.equal(arv.projects[1].cliente_nome, null);
  assert.deepEqual(arv.projects[0].videos.find(v => v.id === 'g').versoes.map(v => v.id), ['y', 'x']);
  assert.deepEqual(montarArvore({ projetos: [], versoes: [], contagens: {} }), { projects: [] });
});

test('busca: número, nome, cliente e file_name; sem acento nem maiúscula; q longo é cortado', () => {
  const arv = montarArvore({
    projetos: [proj(P1, '#2026-310', 'Bradesco Expresso', 'Bradesco'), proj(P2, '#2026-200', 'Campanha', 'Itaú')],
    versoes: [ver('a', P1, { file_name: 'Gerente_v01.mp4' }), ver('b', P2, { file_name: 'Ação Final_v01.mp4' }), ver('c', P2, { file_name: 'Outro.mp4' })],
    contagens: {},
  });
  assert.deepEqual(filtrarPorBusca(arv, 'bradesco').projects.map(p => p.id), [P1]);
  assert.deepEqual(filtrarPorBusca(arv, '2026-200').projects.map(p => p.id), [P2]);
  assert.deepEqual(filtrarPorBusca(arv, 'itau').projects.map(p => p.id), [P2]);
  const porArquivo = filtrarPorBusca(arv, 'ACAO final').projects;
  assert.deepEqual(porArquivo.map(p => p.id), [P2]);
  assert.deepEqual(porArquivo[0].videos.map(v => v.id), ['b']);          // só o vídeo que casou
  assert.deepEqual(filtrarPorBusca(arv, 'campanha').projects[0].videos.length, 2);   // casou no projeto: inteiro
  assert.equal(filtrarPorBusca(arv, 'nada disso').projects.length, 0);
  assert.equal(filtrarPorBusca(arv, '').projects.length, 2);
  assert.equal(filtrarPorBusca(arv, null).projects.length, 2);
});

test('aplicarContagens e emBlocos', () => {
  const arv = montarArvore({ projetos: [proj(P1, 'x', 'n', null)], versoes: [ver('a', P1)], contagens: {} });
  aplicarContagens(arv, { a: { comment_count: 3, unresolved_count: 1 } });
  assert.deepEqual([arv.projects[0].videos[0].versoes[0].comment_count, arv.projects[0].videos[0].versoes[0].unresolved_count], [3, 1]);
  assert.deepEqual(emBlocos([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(emBlocos([], 2), []);
});

// ---- Vídeo e comentários -----------------------------------------------------------------------------
test('montarVersao e montarComentarios: ordem, visibilidade e anotações', () => {
  const v = montarVersao({ id: 'v', versao: 3, file_name: 'a.mp4', fps: '23.976', duration_ms: 5000, stream_uid: 'u', stream_status: 'pronto', stream_hls: 'https://h.com/u/manifest/video.m3u8' });
  assert.deepEqual(v, { id: 'v', numero: 3, file_name: 'a.mp4', fps: 23.976, duration_ms: 5000, stream_uid: 'u', thumbnail_base_url: 'https://h.com/u' });
  assert.equal(montarVersao({ id: 'v', versao: 1, stream_status: 'erro', stream_hls: 'https://h.com/u/manifest/x' }).thumbnail_base_url, null);

  const c = (id, tc, o = {}) => ({ id, timecode_ms: tc, author_name: 'A', author_tipo: 'equipe', is_team: true, body: 'b', resolved: false, created_at: `2026-12-01T10:0${tc % 10}:00Z`, ...o });
  const lista = [c('c', 3000), c('a', 1000), c('cli', 2000, { is_team: false, author_tipo: 'cliente' }), c('b', 1000, { created_at: '2026-12-01T11:00:00Z', resolved: true })];
  const anot = { a: [{ id: 'n1', type: 'rect', data: { color: '#f00', points: [{ x: 0.1, y: 0.2 }] } }] };
  const todos = montarComentarios(lista, anot, { can_see_client_comments: true, can_resolve: true });
  assert.deepEqual(todos.map(x => x.id), ['a', 'b', 'cli', 'c']);
  assert.deepEqual(todos[0].annotations, [{ id: 'n1', tool: 'rect', color: '#f00', points: [{ x: 0.1, y: 0.2 }] }]);
  assert.deepEqual(todos[1].annotations, []);
  assert.equal(todos[1].resolved, true);
  assert.equal(todos[2].author_tipo, 'cliente');
  // V2 só ACRESCENTA `replies` (sempre lista; vazia sem 4º argumento): nenhum campo da v0.1.0 mudou.
  assert.deepEqual(Object.keys(todos[0]), ['id', 'timecode_ms', 'author_name', 'author_tipo', 'body', 'resolved', 'created_at', 'annotations', 'replies']);
  assert.deepEqual(todos.map(x => x.replies), [[], [], [], []]);
  const semCliente = montarComentarios(lista, anot, { can_see_client_comments: false, can_resolve: true });
  assert.deepEqual(semCliente.map(x => x.id), ['a', 'b', 'c']);
});

test('lerPedidoDeResolver e status da autorização', () => {
  assert.deepEqual(lerPedidoDeResolver({ comment_id: U1, resolved: true }), { comment_id: U1, resolved: true });
  for (const ruim of [null, {}, { comment_id: U1 }, { comment_id: 'x', resolved: true }, { comment_id: U1, resolved: 'true' }, 'x']) assert.equal(lerPedidoDeResolver(ruim), null);
  assert.deepEqual(STATUS_DA_AUTORIZACAO, { codigo_invalido: 404, codigo_expirado: 410, codigo_ja_usado: 409, codigo_ja_autorizado: 409, sem_permissao: 403 });
});

// ---- Destino depois do login ----------------------------------------------------------------------------
function comSessionStorage(fn) {
  const guardado = {};
  globalThis.sessionStorage = { getItem: k => (k in guardado ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); }, removeItem: k => { delete guardado[k]; } };
  try { return fn(); } finally { delete globalThis.sessionStorage; }
}
const via = (caminho, busca = '') => comSessionStorage(() => { guardarDestinoDoLogin(caminho, busca); return consumirDestinoDoLogin(); });

test('destino do login: /plugin/conectar?code=LULU-XXXX é aceito; minúsculas viram maiúsculas', () => {
  assert.equal(via('/plugin/conectar', '?code=LULU-7K3P'), '/plugin/conectar?code=LULU-7K3P');
  assert.equal(via('/plugin/conectar', '?code=lulu-7k3p'), '/plugin/conectar?code=LULU-7K3P');
  assert.equal(ehCaminhoDeConectarPlugin('/plugin/conectar?code=LULU-7K3P'), true);
});

test('destino do login: variações perigosas ou erradas continuam recusadas (cai em "/")', () => {
  for (const [c, b] of [
    ['/plugin/conectar', '?code=abc'], ['/plugin/conectar', '?code=LULU-7K3P&next=https://x'], ['/plugin/conectar', '?next=//evil&code=LULU-7K3P'],
    ['/plugin/conectar', ''], ['/plugin/conectar', '?code=LULU-7K30'], ['/plugin/conectar', '?code=LULU-7K3P#x'],
    ['//evil', '?code=LULU-7K3P'], ['//evil.com/plugin/conectar', '?code=LULU-7K3P'], ['/plugin/conectar/extra', '?code=LULU-7K3P'],
    ['https://evil.com/plugin/conectar', '?code=LULU-7K3P'], ['/plugin/conectar', '?code=LULU-7K3P%0d%0a'], ['/plugin/conectar', '?code=LULU-7K3P ']
  ]) assert.equal(via(c, b), '/', `${c}${b}`);
  assert.equal(ehCaminhoDeConectarPlugin('//evil'), false);
  assert.equal(ehCaminhoDeConectarPlugin(null), false);
});

test('destino do login: tarefa e revisão interna antigas continuam aceitas', () => {
  assert.equal(via(`/tarefa/${U1}`), `/tarefa/${U1}`);
  const rev = `/producao/projetos?projectId=${P1}&review=${U1}`;
  const [caminho, busca] = [rev.slice(0, rev.indexOf('?')), rev.slice(rev.indexOf('?'))];
  assert.equal(via(caminho, busca), rev);
  assert.equal(via('/financeiro', ''), '/');
});

test('tela: normalizarCodigoDoPlugin e mensagens de erro', () => {
  assert.equal(normalizarCodigoDoPlugin(' lulu7k3p '), 'LULU-7K3P');
  assert.equal(normalizarCodigoDoPlugin('LULU-7K3'), null);
  assert.equal(normalizarCodigoDoPlugin(null), null);
  assert.equal(normalizarCodigoDoPlugin('LULU-7K3P'), normalizarCodigo('LULU-7K3P'));   // mesma regra do servidor
  assert.match(mensagemDoErroDoPlugin('codigo_invalido'), /não encontrado/);
  assert.match(mensagemDoErroDoPlugin('codigo_expirado'), /expirou/);
  assert.match(mensagemDoErroDoPlugin('codigo_ja_usado'), /já foi usado/);
  assert.match(mensagemDoErroDoPlugin('codigo_ja_autorizado'), /outra conta/);
  assert.match(mensagemDoErroDoPlugin('sem_permissao'), /não pode autorizar/);
  assert.match(mensagemDoErroDoPlugin('nao_autenticado'), /não pode autorizar/);
  assert.match(mensagemDoErroDoPlugin('qualquer'), /Tente de novo/);
});

// ---- Fumaça dos arquivos ---------------------------------------------------------------------------------
const FUNCOES = ['plugin-auth-start', 'plugin-auth-poll', 'plugin-auth-authorize', 'plugin-projects', 'plugin-video-comments', 'plugin-comment-resolve'];

test('as 6 Edge Functions existem, com CORS aberto, OPTIONS, no-store e deploy --no-verify-jwt', () => {
  for (const f of FUNCOES) {
    const caminho = `supabase/functions/${f}/index.ts`;
    assert.ok(existsSync(join(RAIZ, caminho)), caminho);
    const src = ler(caminho);
    assert.match(src, /'Access-Control-Allow-Origin': '\*'/, f);
    assert.match(src, /'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'/, f);
    assert.match(src, /'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS'/, f);
    assert.match(src, /'Access-Control-Max-Age': '86400'/, f);
    assert.match(src, /req\.method === 'OPTIONS'/, f);
    assert.match(src, /'Cache-Control': 'no-store'/, f);
    assert.match(src, /metodo_nao_permitido/, f);
    assert.ok(src.includes(`// Deploy: supabase functions deploy ${f} --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo`), f);
    // nunca loga segredo, token nem a chave
    assert.ok(!/console\.(log|error|warn|info)\([^)]*(token|secret|SERVICE_ROLE)/i.test(src), `${f} loga algo sensível`);
  }
});

test('rotas de dados exigem a sessão do plugin; as de login não usam o JWT do gateway', () => {
  for (const f of ['plugin-projects', 'plugin-video-comments', 'plugin-comment-resolve']) assert.match(ler(`supabase/functions/${f}/index.ts`), /exigirSessaoDoPlugin\(req, db, CORS\)/, f);
  const sessao = ler('supabase/functions/_shared/pluginSessao.ts');
  assert.match(sessao, /sessao_invalida/);
  assert.match(sessao, /sha256Hex\(token\)/);
  assert.ok(!/auth\.getUser/.test(sessao), 'o token do plugin não é JWT');
  assert.match(ler('supabase/functions/plugin-auth-authorize/index.ts'), /db\.auth\.getUser\(jwt\)/);
  assert.match(ler('supabase/functions/plugin-comment-resolve/index.ts'), /req\.method !== 'PATCH' && req\.method !== 'POST'/);
});

test('migration: duas tabelas com RLS e SEM policy para anon/authenticated; funções só para service_role', () => {
  const sql = ler('supabase/migrations/2026121905_plugin_nle_api.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.plugin_auth_codes/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.plugin_sessions/);
  assert.match(sql, /ALTER TABLE public\.plugin_auth_codes ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /ALTER TABLE public\.plugin_sessions\s+ENABLE ROW LEVEL SECURITY/);
  assert.ok(!/CREATE POLICY/i.test(sql), 'não pode haver policy');
  assert.match(sql, /REVOKE ALL ON public\.plugin_auth_codes FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /REVOKE ALL ON public\.plugin_sessions\s+FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT ALL ON public\.plugin_auth_codes TO service_role/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.plugin_auth_autorizar\(text, uuid\) TO service_role/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.plugin_auth_consumir\(text, text, text\) TO service_role/);
  assert.ok(!/GRANT[^;]*\sTO\s+(anon|authenticated|PUBLIC)\b/i.test(sql), 'nenhum GRANT para anon/authenticated');
  assert.match(sql, /secret_hash\s+text NOT NULL/);
  assert.match(sql, /token_hash\s+text NOT NULL UNIQUE/);
  assert.match(sql, /WHERE status IN \('pending', 'authorized'\)/);
  assert.equal((sql.match(/SECURITY DEFINER SET search_path = public/g) ?? []).length, 2);
  // não altera nada que já existe
  assert.ok(!/ALTER TABLE public\.(app_users|freela_acessos|review_|video_versions|projects)/.test(sql));
  assert.ok(!/DROP (TABLE|FUNCTION)/.test(sql.replace(/--.*$/gm, '')), 'DROP só nos comentários de rollback');
});

test('App.tsx: /plugin/conectar é lazy e fica FORA de AuthWrapper e FreelaWrapper', () => {
  const app = ler('src/App.tsx');
  assert.match(app, /const PluginConectar = lazy\(\(\) => import\('@\/pages\/PluginConectar'\)\)/);
  const linha = app.split('\n').find(l => l.includes('path="/plugin/conectar"'));
  assert.ok(linha, 'rota ausente');
  assert.match(linha, /element=\{<PluginConectar \/>\}/);
  assert.ok(!/AuthWrapper|FreelaWrapper/.test(linha));
  assert.ok(!/import PluginConectar/.test(app), 'sem import estático');
});

test('a tela exige o clique (não autoriza sozinha) e a revisão pública do cliente não mudou', () => {
  const tela = ler('src/pages/PluginConectar.tsx');
  assert.match(tela, /plugin-auth-authorize/);
  assert.match(tela, /onClick=\{autorizar\}/);
  const efeitos = [...tela.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\}, \[/g)].map(m => m[1]).join('\n');
  assert.ok(!/autorizar\(/.test(efeitos), 'não pode autorizar dentro de um efeito');
  assert.match(tela, /Entrar como Equipe Lumos/);
  assert.match(tela, /Entrar como Freela/);
  assert.match(tela, /Autorizar plugin no Premiere \/ DaVinci/);
  assert.ok(!/plugin/i.test(ler('src/pages/RevisaoPublica.tsx')), 'RevisaoPublica não pode mencionar o plugin');
});
