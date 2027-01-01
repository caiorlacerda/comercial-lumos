// Rodar: node --test scripts/testes/pluginV2Api.test.mjs
// Plugin V2: respostas a comentários e envio de nova versão pelo plugin (regras puras + fumaça dos arquivos).
// Fixtures fictícios: nenhum dado, e-mail ou segredo real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MENSAGENS_DE_ERRO, STATUS_DO_UPLOAD, LIMITE_DO_TEXTO, LIMITE_DA_NOTA, LIMITE_DE_UPLOADS_POR_HORA,
  montarComentarios, montarRespostas, montarResposta, lerPedidoDeResposta, podeResponderComentario, permissoesParaVideo,
  lerPedidoDeUploadInit, validarArquivoDoUpload, lerPedidoDeUploadComplete, podeEnviarVersao, podeSessaoUsarUpload,
  desdeDoUpload, interpretarConsultaDoUpload, estadoDoComplete, extensaoDoArquivo,
  normLabel, nomeBaseDaVersao, proximoNomeDeVersao, planejarProximaVersao,
} from '../../supabase/functions/_shared/pluginNle.mjs';
import { LIMITE_DE_TAMANHO_BYTES } from '../../supabase/functions/_shared/envioFreela.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const T1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const EQUIPE = { can_see_client_comments: true, can_resolve: true };
const FREELA_SEM_CLIENTE = { can_see_client_comments: false, can_resolve: true };

// ---- Respostas: montagem ---------------------------------------------------------------------------------
const comentario = (id, tc, o = {}) => ({
  id, timecode_ms: tc, author_name: 'Ana', author_tipo: 'equipe', is_team: true, body: 'texto', resolved: false,
  created_at: '2026-12-01T10:00:00Z', ...o,
});
const resposta = (id, quando, o = {}) => ({
  id, comment_id: 'c1', author_name: 'Bia', author_tipo: 'equipe', is_team: true, body: `r-${id}`, created_at: quando, ...o,
});

test('montarComentarios: replies ordenadas por created_at (depois id) e [] quando não há; nada mais muda', () => {
  const lista = [comentario('c1', 1000), comentario('c2', 2000)];
  const porComentario = {
    c1: [
      resposta('r3', '2026-12-01T12:00:00Z', { author_tipo: 'freela' }),
      resposta('r2', '2026-12-01T11:00:00Z'),
      resposta('r1', '2026-12-01T11:00:00Z'),   // empate no horário: desempata pelo id
    ],
  };
  const com = montarComentarios(lista, {}, EQUIPE, porComentario);
  assert.deepEqual(com[0].replies.map(r => r.id), ['r1', 'r2', 'r3']);
  assert.deepEqual(com[1].replies, []);
  assert.deepEqual(Object.keys(com[0].replies[0]), ['id', 'author_name', 'author_tipo', 'is_team', 'body', 'created_at']);
  assert.equal(com[0].replies[2].author_tipo, 'freela');
  // sem o 4º argumento: assinatura antiga continua valendo
  const sem = montarComentarios(lista, {}, EQUIPE);
  assert.deepEqual(sem.map(c => c.replies), [[], []]);
  // fora `replies`, o comentário é idêntico com e sem respostas
  const { replies: _a, ...restoCom } = com[0];
  const { replies: _b, ...restoSem } = sem[0];
  assert.deepEqual(restoCom, restoSem);
});

test('respostas: author_tipo vem de tipoDoAutor e a lista de entrada não é alterada', () => {
  const entrada = [resposta('b', '2026-12-01T11:00:00Z'), resposta('a', '2026-12-01T10:00:00Z', { author_tipo: null, is_team: false })];
  const copia = structuredClone(entrada);
  const saida = montarRespostas(entrada);
  assert.deepEqual(saida.map(r => r.id), ['a', 'b']);
  assert.equal(saida[0].author_tipo, 'cliente');   // is_team = false cai em cliente
  assert.equal(saida[0].is_team, false);
  assert.deepEqual(entrada, copia);
  assert.deepEqual(montarRespostas(null), []);
  assert.equal(montarResposta({ id: 'x', body: null, created_at: null }).body, '');
});

test('freela sem ver_comentarios_cliente: o comentário do cliente nem sai, e as respostas dele junto', () => {
  const lista = [comentario('eq', 1000), comentario('cli', 2000, { is_team: false, author_tipo: 'cliente' })];
  const porComentario = {
    eq: [resposta('r1', '2026-12-01T10:00:00Z')],
    cli: [resposta('r2', '2026-12-01T10:00:00Z', { body: 'resposta ao cliente' })],
  };
  const vistoPeloFreela = montarComentarios(lista, {}, FREELA_SEM_CLIENTE, porComentario);
  assert.deepEqual(vistoPeloFreela.map(c => c.id), ['eq']);
  assert.ok(!JSON.stringify(vistoPeloFreela).includes('resposta ao cliente'));
  const vistoPelaEquipe = montarComentarios(lista, {}, EQUIPE, porComentario);
  assert.deepEqual(vistoPelaEquipe.map(c => c.replies.length), [1, 1]);
});

test('lerPedidoDeResposta: uuid + texto de 1 a 5000 caracteres (depois do trim)', () => {
  assert.deepEqual(lerPedidoDeResposta({ comment_id: U1, body: '  ok  ' }), { comment_id: U1, body: 'ok' });
  assert.equal(lerPedidoDeResposta({ comment_id: U1, body: 'x'.repeat(LIMITE_DO_TEXTO) })?.body.length, 5000);
  assert.equal(LIMITE_DO_TEXTO, 5000);
  // 5000 emojis = 5000 caracteres para o banco (char_length), mesmo ocupando 2 unidades em JS
  assert.ok(lerPedidoDeResposta({ comment_id: U1, body: '😀'.repeat(5000) }));
  assert.equal(lerPedidoDeResposta({ comment_id: U1, body: 'x'.repeat(5001) }), null);
  for (const ruim of [null, undefined, 'x', 1, [], {}, { comment_id: U1 }, { comment_id: U1, body: '' }, { comment_id: U1, body: '   \n ' },
    { comment_id: U1, body: 5 }, { comment_id: 'x', body: 'a' }, { body: 'a' }, { comment_id: `${U1};drop`, body: 'a' }]) {
    assert.equal(lerPedidoDeResposta(ruim), null, JSON.stringify(ruim));
  }
  // campos extras (author_name, author_tipo...) são ignorados: o autor vem sempre da sessão
  assert.deepEqual(lerPedidoDeResposta({ comment_id: U1, body: 'a', author_name: 'Outro', author_tipo: 'cliente', is_team: false }), { comment_id: U1, body: 'a' });
});

test('podeResponderComentario: equipe responde tudo; freela só o que vê; sem acesso ao vídeo ninguém', () => {
  const versao = { project_id: P1, task_id: T1 };
  const doEquipe = comentario('a', 0);
  const doCliente = comentario('b', 0, { is_team: false, author_tipo: 'cliente' });
  const acesso = (flags = {}) => [{ project_id: P1, task_id: null, ver_videos: true, ver_comentarios_cliente: false, ativo: true, valido_ate: null, ...flags }];

  const eq = permissoesParaVideo('equipe', [], versao);
  assert.ok(podeResponderComentario(doEquipe, eq) && podeResponderComentario(doCliente, eq));

  const fr = permissoesParaVideo('freela', acesso(), versao);
  assert.ok(podeResponderComentario(doEquipe, fr));
  assert.equal(podeResponderComentario(doCliente, fr), false);
  const frCliente = permissoesParaVideo('freela', acesso({ ver_comentarios_cliente: true }), versao);
  assert.ok(podeResponderComentario(doCliente, frCliente));

  // sem acesso (ou só sem ver_videos): permissões nulas
  assert.equal(podeResponderComentario(doEquipe, permissoesParaVideo('freela', [], versao)), false);
  assert.equal(podeResponderComentario(doEquipe, permissoesParaVideo('freela', acesso({ ver_videos: false }), versao)), false);
  assert.equal(podeResponderComentario(doEquipe, permissoesParaVideo('freela', acesso({ ativo: false }), versao)), false);
  assert.equal(podeResponderComentario(doEquipe, permissoesParaVideo('freela', acesso({ valido_ate: '2020-01-01T00:00:00Z' }), versao)), false);
  // comentário inexistente
  assert.equal(podeResponderComentario(null, eq), false);
  assert.equal(podeResponderComentario(undefined, eq), false);
});

// ---- Envio: pedido, arquivo, estados ---------------------------------------------------------------------
test('lerPedidoDeUploadInit: só o formato (uuid, textos, número)', () => {
  const bom = { video_version_id: U1, file_name: 'Filme.mp4', mime_type: 'Video/MP4 ', size_bytes: 123 };
  assert.deepEqual(lerPedidoDeUploadInit(bom), { video_version_id: U1, file_name: 'Filme.mp4', mime_type: 'video/mp4', size_bytes: 123 });
  // nome limpo de barras e caracteres de controle
  assert.equal(lerPedidoDeUploadInit({ ...bom, file_name: '../../etc/Filme\u0000.mp4' }).file_name, '.._.._etc_Filme.mp4');
  for (const ruim of [null, 'x', [], {}, { ...bom, video_version_id: 'x' }, { ...bom, file_name: 5 }, { ...bom, file_name: '   ' },
    { ...bom, mime_type: null }, { ...bom, size_bytes: '123' }, { ...bom, size_bytes: NaN }, { ...bom, size_bytes: Infinity }, { ...bom, size_bytes: undefined }]) {
    assert.equal(lerPedidoDeUploadInit(ruim), null, JSON.stringify(ruim));
  }
});

test('validarArquivoDoUpload: só MP4/MOV (extensão E tipo), tamanho positivo e dentro do limite', () => {
  const arq = (o = {}) => validarArquivoDoUpload({ file_name: 'a.mp4', mime_type: 'video/mp4', size_bytes: 1000, ...o });
  assert.deepEqual(arq(), { ok: true, extensao: 'mp4', mime: 'video/mp4' });
  assert.deepEqual(arq({ file_name: 'A.MOV', mime_type: 'video/quicktime' }), { ok: true, extensao: 'mov', mime: 'video/quicktime' });
  // o tipo enviado vale só como confirmação: o que vai ao Drive vem da extensão
  assert.deepEqual(arq({ file_name: 'a.mov', mime_type: 'video/mp4' }), { ok: true, extensao: 'mov', mime: 'video/quicktime' });
  for (const [nome, mime] of [['a.mkv', 'video/x-matroska'], ['a.webm', 'video/webm'], ['a.m4v', 'video/x-m4v'], ['a.avi', 'video/x-msvideo'],
    ['a.mp4', 'application/octet-stream'], ['a.mp4', ''], ['a.txt', 'video/mp4'], ['a', 'video/mp4'], ['a.mp4.exe', 'video/mp4'], ['a.exe', 'video/mp4']]) {
    assert.deepEqual(arq({ file_name: nome, mime_type: mime }), { ok: false, status: 400, error: 'arquivo_nao_e_video' }, `${nome} ${mime}`);
  }
  for (const t of [0, -1, 1.5, NaN, undefined, '10', null]) {
    assert.deepEqual(arq({ size_bytes: t }), { ok: false, status: 400, error: 'tamanho_invalido' }, String(t));
  }
  assert.equal(arq({ size_bytes: LIMITE_DE_TAMANHO_BYTES }).ok, true);
  assert.deepEqual(arq({ size_bytes: LIMITE_DE_TAMANHO_BYTES + 1 }), { ok: false, status: 413, error: 'arquivo_grande_demais' });
  assert.equal(LIMITE_DE_TAMANHO_BYTES, 10 * 1024 ** 3);
  assert.equal(extensaoDoArquivo('x.MP4'), 'mp4');
  assert.equal(extensaoDoArquivo('sem_extensao'), '');
});

test('lerPedidoDeUploadComplete: upload_id e nota opcional (trim, até 2000, vazia vira null)', () => {
  assert.deepEqual(lerPedidoDeUploadComplete({ upload_id: U1 }), { upload_id: U1, nota: null });
  assert.deepEqual(lerPedidoDeUploadComplete({ upload_id: U1, nota: null }), { upload_id: U1, nota: null });
  assert.deepEqual(lerPedidoDeUploadComplete({ upload_id: U1, nota: '  ' }), { upload_id: U1, nota: null });
  assert.deepEqual(lerPedidoDeUploadComplete({ upload_id: U1, nota: '  Ajustei o áudio.  ' }), { upload_id: U1, nota: 'Ajustei o áudio.' });
  assert.equal(lerPedidoDeUploadComplete({ upload_id: U1, nota: 'x'.repeat(LIMITE_DA_NOTA) }).nota.length, 2000);
  assert.equal(LIMITE_DA_NOTA, 2000);
  for (const ruim of [null, 'x', [], {}, { upload_id: 'x' }, { nota: 'a' }, { upload_id: `${U1}x` }, { upload_id: U1, nota: 5 },
    { upload_id: U1, nota: 'x'.repeat(2001) }, { upload_id: U1, nota: {} }]) {
    assert.equal(lerPedidoDeUploadComplete(ruim), null, JSON.stringify(ruim));
  }
});

test('podeEnviarVersao: equipe sempre; freela só com tarefa E permissão do banco; sem versão ninguém', () => {
  const comTarefa = { task_id: T1 };
  const semTarefa = { task_id: null };
  assert.equal(podeEnviarVersao({ tipo: 'equipe', versao: comTarefa, freelaPermitido: false }), true);
  assert.equal(podeEnviarVersao({ tipo: 'equipe', versao: semTarefa }), true);
  assert.equal(podeEnviarVersao({ tipo: 'freela', versao: comTarefa, freelaPermitido: true }), true);
  assert.equal(podeEnviarVersao({ tipo: 'freela', versao: comTarefa, freelaPermitido: false }), false);
  assert.equal(podeEnviarVersao({ tipo: 'freela', versao: comTarefa }), false);
  assert.equal(podeEnviarVersao({ tipo: 'freela', versao: comTarefa, freelaPermitido: 'true' }), false);
  assert.equal(podeEnviarVersao({ tipo: 'freela', versao: semTarefa, freelaPermitido: true }), false, 'freela sem tarefa nunca');
  assert.equal(podeEnviarVersao({ tipo: 'freela', versao: undefined, freelaPermitido: true }), false);
  assert.equal(podeEnviarVersao({ tipo: 'equipe', versao: null }), false);
  assert.equal(podeEnviarVersao({ tipo: 'cliente', versao: comTarefa, freelaPermitido: true }), false);
  assert.equal(podeEnviarVersao({ tipo: undefined, versao: comTarefa, freelaPermitido: true }), false);
});

test('podeSessaoUsarUpload: só a sessão que abriu o envio (outra sessão, mesmo da mesma pessoa, não)', () => {
  const upload = { id: U1, plugin_session_id: U2 };
  assert.equal(podeSessaoUsarUpload(upload, U2), true);
  assert.equal(podeSessaoUsarUpload(upload, U3), false);
  assert.equal(podeSessaoUsarUpload(upload, ''), false);
  assert.equal(podeSessaoUsarUpload(upload, undefined), false);
  assert.equal(podeSessaoUsarUpload(null, U2), false);
  assert.equal(podeSessaoUsarUpload({ id: U1 }, undefined), false);
  assert.equal(podeSessaoUsarUpload({ id: U1, plugin_session_id: null }, 'null'), false);
});

test('estados do complete e leitura da consulta ao Google', () => {
  assert.deepEqual(STATUS_DO_UPLOAD, { INCOMPLETO: 'incompleto', PROCESSANDO: 'processando', REGISTRADA: 'registrada' });
  assert.equal(estadoDoComplete({ completo: false, versao: null }), 'incompleto');
  assert.equal(estadoDoComplete({ completo: false, versao: { id: 'v' } }), 'incompleto');
  assert.equal(estadoDoComplete({ completo: true, versao: null }), 'processando');
  assert.equal(estadoDoComplete({ completo: true, versao: { id: 'v' } }), 'registrada');

  assert.deepEqual(interpretarConsultaDoUpload(200, null), { tipo: 'completo' });
  assert.deepEqual(interpretarConsultaDoUpload(201, null), { tipo: 'completo' });
  assert.deepEqual(interpretarConsultaDoUpload(308, 'bytes=0-12345'), { tipo: 'incompleto', received: 12346 });
  assert.deepEqual(interpretarConsultaDoUpload(308, null), { tipo: 'incompleto', received: 0 });
  assert.deepEqual(interpretarConsultaDoUpload(308, 'lixo'), { tipo: 'incompleto', received: 0 });
  assert.deepEqual(interpretarConsultaDoUpload(404, null), { tipo: 'encerrado' });
  assert.deepEqual(interpretarConsultaDoUpload(410, null), { tipo: 'encerrado' });
  for (const s of [0, 400, 401, 403, 429, 500, 503]) assert.deepEqual(interpretarConsultaDoUpload(s, null), { tipo: 'indisponivel' }, String(s));

  // a busca da versão registrada começa 10 minutos antes do início do envio
  assert.equal(desdeDoUpload('2026-12-20T10:00:00.000Z'), '2026-12-20T09:50:00.000Z');
  assert.match(desdeDoUpload(undefined), /^\d{4}-\d\d-\d\dT/);
  assert.ok(LIMITE_DE_UPLOADS_POR_HORA > 0);
});

// ---- Envio: nome e grupo da próxima versão (espelham o gatilho autolink_video_to_task) ------------------------
test('normLabel: a mesma regra de public.norm_label (translate só dos acentos do banco, minúsculas, só a-z0-9)', () => {
  assert.equal(normLabel('Sicredi Copa do Mundo | 0X'), 'sicredicopadomundo0x');
  assert.equal(normLabel('Ação Ç-Ü_Ñ 01'), 'acaocu01');   // Ñ não está na lista do banco: some, não vira N
  assert.equal(normLabel('  ---  '), '');
  assert.equal(normLabel(null), '');
  // Unicode decomposto (NFD) NÃO é normalizado pelo banco: o acento solto some, a letra fica
  assert.equal(normLabel('Cafe\u0301'), 'cafe');
  // as duas listas do translate têm o mesmo tamanho (o banco teria erro de dado se não tivesse)
  const sql = ler('supabase/migrations/2026081000_video_task_link.sql');
  const m = /translate\(COALESCE\(p, ''\),\s*'([^']+)',\s*'([^']+)'\)/.exec(sql);
  assert.ok(m, 'translate de unaccent_safe não encontrado');
  assert.equal(Array.from(m[1]).length, Array.from(m[2]).length);
  for (const [i, c] of Array.from(m[1]).entries()) assert.equal(normLabel(c), m[2][i].toLowerCase(), c);
});

test('nomeBaseDaVersao: tira a extensão e o sufixo de versão, como o gatilho', () => {
  for (const [entrada, base] of [
    ['Filme.mp4', 'Filme'], ['Filme_v01.mp4', 'Filme'], ['Filme_V12.MOV', 'Filme'], ['Filme-v2.mp4', 'Filme'], ['Filme v03.mp4', 'Filme'],
    ['Filme v02 final.mp4', 'Filme v02 final'], ['Filme_v01_v02.mp4', 'Filme_v01'], ['Filme 1.5.mp4', 'Filme 1.5'], ['Filme', 'Filme'],
    ['Cliente | Campanha 02_v10.mp4', 'Cliente | Campanha 02'], ['v02.mp4', ''],
  ]) assert.equal(nomeBaseDaVersao(entrada), base, entrada);
  // o gatilho no banco: as duas regexp_replace são exatamente estas
  const sql = ler('supabase/migrations/2026091900_entrega_unificada.sql');
  assert.ok(sql.includes(`regexp_replace(COALESCE(NEW.file_name, ''), '\\.[^.]+$', '')`));
  assert.ok(sql.includes(`regexp_replace(v_base, '[ _-]*v[0-9]+$', '', 'i')`));
});

test('proximoNomeDeVersao: <base>_vNN.<ext>, versaoMax + 1, extensão enviada, colisão avança', () => {
  assert.equal(proximoNomeDeVersao('Filme.mp4', 1, []), 'Filme_v02.mp4');                // v1 sem sufixo
  assert.equal(proximoNomeDeVersao('Filme_v01.mp4', 1, []), 'Filme_v02.mp4');
  assert.equal(proximoNomeDeVersao('Filme_v03.mp4', 3, []), 'Filme_v04.mp4');
  assert.equal(proximoNomeDeVersao('Filme_v03.mp4', 5, []), 'Filme_v06.mp4');            // vale a maior do grupo, não o nome
  assert.equal(proximoNomeDeVersao('Filme_v09.mp4', 9, []), 'Filme_v10.mp4');
  assert.equal(proximoNomeDeVersao('Filme_v99.mp4', 99, []), 'Filme_v100.mp4');          // 3 dígitos a partir de 100
  assert.equal(proximoNomeDeVersao('Filme_v01.mp4', 1, [], 'mov'), 'Filme_v02.mov');     // extensão do ARQUIVO ENVIADO
  assert.equal(proximoNomeDeVersao('Filme_v01.mov', 1, [], '.MP4'), 'Filme_v02.mp4');
  assert.equal(proximoNomeDeVersao('Filme_v01.mov', 1, []), 'Filme_v02.mov');            // sem extensão enviada: a do nome atual
  assert.equal(proximoNomeDeVersao('Filme', 0, []), 'Filme_v01.mp4');
  // espaços, acentos e barras verticais ficam como estão (só a barra "/" vira "_", por segurança)
  assert.equal(proximoNomeDeVersao('Ação de Verão | 03_v01.mp4', 1, []), 'Ação de Verão | 03_v02.mp4');
  assert.equal(proximoNomeDeVersao('Cliente/Filme_v01.mp4', 1, []), 'Cliente_Filme_v02.mp4');
  // colisão (sem diferença de maiúscula): avança até achar um nome livre
  assert.equal(proximoNomeDeVersao('Filme_v01.mp4', 1, ['filme_V02.MP4']), 'Filme_v03.mp4');
  assert.equal(proximoNomeDeVersao('Filme_v01.mp4', 1, ['Filme_v02.mp4', 'Filme_v03.mp4', 'FILME_V04.MP4']), 'Filme_v05.mp4');
  assert.equal(proximoNomeDeVersao('Filme_v01.mp4', 1, ['Filme_v02.mov']), 'Filme_v02.mp4', 'outra extensão não colide');
  // entradas esquisitas
  assert.equal(proximoNomeDeVersao('Filme_v01.mp4', undefined, undefined), 'Filme_v01.mp4');
  assert.equal(proximoNomeDeVersao('Filme_v01.mp4', '2', []), 'Filme_v03.mp4');
  assert.equal(proximoNomeDeVersao('v02.mp4', 2, []), null, 'sem nome-base o gatilho não agrupa');
  assert.equal(proximoNomeDeVersao('---_v02.mp4', 2, []), null);
  // nome gigante: o sufixo de versão nunca é cortado
  const longo = proximoNomeDeVersao(`${'a'.repeat(300)}_v01.mp4`, 1, []);
  assert.ok(longo.length <= 200 && longo.endsWith('_v02.mp4'), longo);
});

const versaoDoProjeto = (id, group, versao, file_name) => ({ id, group_id: group, versao, file_name });

test('planejarProximaVersao: acha o grupo como o gatilho (nome-base normalizado no projeto) e o maior número', () => {
  // grupo G1: Filme (v1 sem sufixo), v2, v3
  const projeto = [
    versaoDoProjeto('a', 'G1', 1, 'Filme.mp4'),
    versaoDoProjeto('b', 'G1', 2, 'Filme_v02.mp4'),
    versaoDoProjeto('c', 'G1', 3, 'Filme_v03.mov'),
    versaoDoProjeto('x', 'G2', 1, 'Outro Filme.mp4'),
  ];
  // enviando a partir da v1: o próximo é v04, não v02
  let p = planejarProximaVersao({ nomeAtual: 'Filme.mp4', versaoAtualId: 'a', versoesDoProjeto: projeto, extensao: 'mp4' });
  assert.deepEqual(p, { ok: true, file_name_final: 'Filme_v04.mp4', group_id: 'G1', versao_max: 3 });
  // a extensão é a do arquivo enviado
  p = planejarProximaVersao({ nomeAtual: 'Filme_v03.mov', versaoAtualId: 'c', versoesDoProjeto: projeto, extensao: 'mov' });
  assert.equal(p.file_name_final, 'Filme_v04.mov');
  // video sem group_id (legado): vale o próprio id
  p = planejarProximaVersao({ nomeAtual: 'Solto.mp4', versaoAtualId: 's', versoesDoProjeto: [versaoDoProjeto('s', null, 1, 'Solto.mp4')], extensao: 'mp4' });
  assert.deepEqual(p, { ok: true, file_name_final: 'Solto_v02.mp4', group_id: 's', versao_max: 1 });
  // pendentes (envios abertos que ainda não viraram versão) seguram o nome
  p = planejarProximaVersao({ nomeAtual: 'Filme.mp4', versaoAtualId: 'a', versoesDoProjeto: projeto, nomesPendentes: ['Filme_v04.mp4'], extensao: 'mp4' });
  assert.equal(p.file_name_final, 'Filme_v05.mp4');
  // nome já existente no projeto (fora do grupo, mas mesmo nome-base) também segura
  p = planejarProximaVersao({ nomeAtual: 'Filme.mp4', versaoAtualId: 'a', versoesDoProjeto: [...projeto, versaoDoProjeto('z', 'G9', 1, 'filme_v04.MP4')], extensao: 'mp4' });
  assert.equal(p.file_name_final, 'Filme_v05.mp4');
});

test('planejarProximaVersao: agrupa por nome-base SEM acento, caixa nem pontuação (norm_label), e a versão mais alta decide o grupo', () => {
  const projeto = [
    versaoDoProjeto('a', 'G1', 1, 'Café com Leite | 01_v01.mp4'),
    versaoDoProjeto('b', 'G1', 2, 'cafe com leite 01 v02.mov'),    // outra grafia do mesmo nome-base: mesmo grupo
    versaoDoProjeto('c', 'G3', 1, 'Café com Leite | 01.mp4'),     // duplicata de grupo (dado antigo): versao menor
  ];
  const p = planejarProximaVersao({ nomeAtual: 'Café com Leite | 01_v01.mp4', versaoAtualId: 'a', versoesDoProjeto: projeto, extensao: 'mp4' });
  assert.equal(p.group_id, 'G1', 'o gatilho pega o de maior versao');
  assert.equal(p.versao_max, 2);
  assert.equal(p.file_name_final, 'Café com Leite | 01_v03.mp4');
  // empate de versao entre grupos: prefere o grupo da versão de origem
  const empate = [versaoDoProjeto('a', 'G1', 1, 'Filme.mp4'), versaoDoProjeto('b', 'G2', 1, 'filme_v01.mp4')];
  assert.equal(planejarProximaVersao({ nomeAtual: 'filme_v01.mp4', versaoAtualId: 'b', versoesDoProjeto: empate, extensao: 'mp4' }).group_id, 'G2');
  assert.equal(planejarProximaVersao({ nomeAtual: 'Filme.mp4', versaoAtualId: 'a', versoesDoProjeto: empate, extensao: 'mp4' }).group_id, 'G1');
  // versoes de outros vídeos com nome parecido (mas base diferente) não entram
  const parecidos = [versaoDoProjeto('a', 'G1', 1, 'Filme.mp4'), versaoDoProjeto('b', 'G2', 7, 'Filme Final.mp4')];
  assert.equal(planejarProximaVersao({ nomeAtual: 'Filme.mp4', versaoAtualId: 'a', versoesDoProjeto: parecidos, extensao: 'mp4' }).file_name_final, 'Filme_v02.mp4');
  // versao vem como texto do banco? (numeric) continua certo
  assert.equal(planejarProximaVersao({ nomeAtual: 'Filme.mp4', versaoAtualId: 'a', versoesDoProjeto: [versaoDoProjeto('a', 'G1', '4', 'Filme.mp4')], extensao: 'mp4' }).file_name_final, 'Filme_v05.mp4');
});

test('planejarProximaVersao: sem nome-base não monta nome (o gatilho não agruparia)', () => {
  for (const nome of ['v02.mp4', '_v01.mov', '- .mp4', '']) {
    assert.deepEqual(planejarProximaVersao({ nomeAtual: nome, versaoAtualId: 'a', versoesDoProjeto: [versaoDoProjeto('a', 'G', 1, nome)], extensao: 'mp4' }),
      { ok: false, error: 'nome_base_invalido' }, nome);
  }
  // a versão de origem fora da lista (apagada no meio do caminho): ainda monta, no grupo vazio
  const p = planejarProximaVersao({ nomeAtual: 'Filme.mp4', versaoAtualId: 'a', versoesDoProjeto: [], extensao: 'mp4' });
  assert.deepEqual(p, { ok: true, file_name_final: 'Filme_v01.mp4', group_id: null, versao_max: 0 });
});

test('mensagens de erro novas: em português e sem vazar detalhe interno', () => {
  for (const codigo of ['arquivo_nao_e_video', 'tamanho_invalido', 'arquivo_grande_demais', 'upload_invalido', 'nome_base_invalido', 'drive_indisponivel',
    'sem_pasta_revisao', 'pasta_revisao_na_lixeira', 'pasta_revisao_indeterminada', 'sem_permissao_responder', 'sem_permissao_enviar']) {
    assert.ok(typeof MENSAGENS_DE_ERRO[codigo] === 'string' && MENSAGENS_DE_ERRO[codigo].length > 10, codigo);
    assert.ok(!/token|service|supabase|http|upload_url/i.test(MENSAGENS_DE_ERRO[codigo]), codigo);
  }
  // a mensagem antiga de sem_permissao (login do plugin) não mudou
  assert.equal(MENSAGENS_DE_ERRO.sem_permissao, 'Sua conta não pode autorizar o plugin.');
});

// ---- Fumaça dos arquivos ---------------------------------------------------------------------------------
const FUNCOES_V2 = ['plugin-comment-reply', 'plugin-video-upload-init', 'plugin-video-upload-complete'];

test('V2: 3 funções novas com sessão do plugin, CORS aberto, OPTIONS, POST, no-store e deploy --no-verify-jwt', () => {
  for (const f of FUNCOES_V2) {
    const caminho = `supabase/functions/${f}/index.ts`;
    assert.ok(existsSync(join(RAIZ, caminho)), caminho);
    const src = ler(caminho);
    assert.match(src, /exigirSessaoDoPlugin\(req, db, CORS\)/, f);
    assert.match(src, /if \(quem instanceof Response\) return quem/, f);
    assert.match(src, /'Access-Control-Allow-Origin': '\*'/, f);
    assert.match(src, /'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'/, f);
    assert.match(src, /'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS'/, f);
    assert.match(src, /'Access-Control-Max-Age': '86400'/, f);
    assert.match(src, /req\.method === 'OPTIONS'/, f);
    assert.match(src, /req\.method !== 'POST'/, f);
    assert.match(src, /'Cache-Control': 'no-store'/, f);
    assert.match(src, /metodo_nao_permitido/, f);
    assert.ok(src.includes(`// Deploy: supabase functions deploy ${f} --no-verify-jwt --project-ref byntpekyfhzwfihjhzuo`), f);
    // erros com erro(codigo, status) no formato { error, message }
    assert.match(src, /json\(\{ error: codigo, message:/, f);
    // o service_role só é lido do ambiente para criar o client; nunca vai a log nem a resposta
    assert.equal((src.match(/SERVICE_ROLE/g) ?? []).length, 1, `${f}: SERVICE_ROLE só no createClient`);
    for (const linha of src.split('\n').filter(l => /console\.(log|error|warn|info|debug)\(/.test(l))) {
      assert.ok(!/token|secret|SERVICE_ROLE|upload_url|upload_?Url|sessaoDoGoogle|authorization|\bbody\b|\bnota\b/i.test(linha.replace(/'[^']*'/, '')), `${f} loga algo sensível: ${linha.trim()}`);
    }
    // sem service_role nem credencial do Google em resposta
    for (const linha of src.split('\n').filter(l => /\bjson\(|\berro\(/.test(l) && !/^const /.test(l.trim()))) {
      assert.ok(!/GOOGLE_SERVICE_ACCOUNT|private_key|SERVICE_ROLE|WEBHOOK_SECRET|access_token/i.test(linha), `${f} expõe credencial: ${linha.trim()}`);
    }
  }
});

test('V2: os imports relativos das funções novas existem (o deploy empacota o que está no repositório)', () => {
  for (const f of FUNCOES_V2) {
    const base = join(RAIZ, 'supabase/functions', f);
    for (const m of ler(`supabase/functions/${f}/index.ts`).matchAll(/from\s+['"](\.\.?\/[^'"]+)['"]/g)) {
      assert.ok(existsSync(resolve(base, m[1])), `${f}: import ${m[1]} não existe`);
    }
  }
  const mjs = ler('supabase/functions/_shared/pluginNle.mjs');
  assert.match(mjs, /from '\.\/envioFreela\.mjs'/);
});

test('plugin-comment-reply: autor SEMPRE pela sessão; comentário inexistente e sem permissão dão o mesmo 403', () => {
  const src = ler('supabase/functions/plugin-comment-reply/index.ts');
  assert.match(src, /lerPedidoDeResposta\(await req\.json\(\)/);
  assert.match(src, /podeResponderComentario\(comentario, permissoes\)/);
  assert.match(src, /permissoesParaVideo\(quem\.tipo, acessos, versao\)/);
  assert.match(src, /\.eq\('app_user_id', quem\.appUserId\)/, 'acessos do freela vêm da sessão');
  // o que é gravado como autor vem de app_users e da sessão, nunca do corpo
  assert.match(src, /from\('app_users'\)\.select\('id, full_name'\)\.eq\('id', quem\.appUserId\)/);
  assert.match(src, /author_user_id: perfil\.id/);
  assert.match(src, /author_tipo: quem\.tipo/);
  assert.match(src, /is_team: true/);
  assert.match(src, /body: pedido\.body/);
  assert.ok(!/pedido\.(author|is_team|tipo|name|nome)/.test(src));
  // 403 sem_permissao igual para "não existe" e "sem acesso"; e 201 no sucesso
  assert.equal((src.match(/SEM_PERMISSAO\(\)/g) ?? []).length, 2);   // os dois caminhos usam a MESMA resposta
  assert.match(src, /json\(montarResposta\(resposta\), 201\)/);
  assert.ok(!/erro\('sem_acesso'/.test(src), 'não usa 404 que revelaria a existência do comentário');
});

test('plugin-video-upload-init: permissão do freela pelo banco, grupo pelo gatilho, upload_url só na resposta', () => {
  const src = ler('supabase/functions/plugin-video-upload-init/index.ts');
  assert.match(src, /lerPedidoDeUploadInit\(await req\.json\(\)/);
  assert.match(src, /validarArquivoDoUpload\(pedido\)/);
  assert.match(src, /db\.rpc\('freela_envio_permitido', \{\s*p_auth_user_id: perfil\.auth_user_id, p_task_id: versao\.task_id/);
  assert.match(src, /podeEnviarVersao\(\{ tipo: quem\.tipo, versao, freelaPermitido \}\)/);
  assert.match(src, /planejarProximaVersao\(/);
  assert.match(src, /resolverPastaRevisao\(/);
  assert.match(src, /from '\.\.\/drive-upload\/pasta\.mjs'/);
  assert.match(src, /uploadType=resumable&supportsAllDrives=true/);
  assert.match(src, /'X-Upload-Content-Type': arquivo\.mime/);
  assert.match(src, /'X-Upload-Content-Length': String\(pedido\.size_bytes\)/);
  assert.match(src, /propriedadesDoArquivo\(\{ taskId: versao\.task_id \?\? '', uploader, uploaderId: quem\.appUserId, ehFreela \}\)/);
  assert.match(src, /rotuloDoFreela\(perfil\.full_name\)/);
  assert.match(src, /urlDeUploadDoGoogleEhValida\(sessaoDoGoogle\)/);
  // o nome do arquivo vem do plano (servidor), nunca de pedido.file_name
  assert.match(src, /name: plano\.file_name_final/);
  assert.ok(!/name: pedido\.file_name/.test(src));
  // o projeto vem da versão do banco, nunca do corpo
  assert.ok(!/pedido\.project_id/.test(src));
  // o upload_url aparece em UMA resposta (a de sucesso) e em nenhum log
  const respostas = src.split('\n').filter(l => /json\(\{.*upload_url/.test(l));
  assert.equal(respostas.length, 1);
  assert.match(respostas[0], /upload_id: envio\.id, upload_url: sessaoDoGoogle, file_name_final: plano\.file_name_final\s*\}, 201\)/);
  // sem permissão e versão inexistente: o mesmo 403
  assert.match(src, /if \(!versao \|\| !perfil\) return SEM_PERMISSAO\(\)/);
  assert.match(src, /if \(!podeEnviarVersao\([^)]*\)\) return SEM_PERMISSAO\(\)/);
  // quem abre envio demais é freado
  assert.match(src, /LIMITE_DE_UPLOADS_POR_HORA/);
  // user_kind gravado vem da sessão
  assert.match(src, /user_kind: quem\.tipo/);
  assert.match(src, /plugin_session_id: quem\.sessaoId/);
});

test('plugin-video-upload-complete: confere plugin_session_id, probe no Drive, varredura uma vez, upload_url nunca devolvido', () => {
  const src = ler('supabase/functions/plugin-video-upload-complete/index.ts');
  assert.match(src, /lerPedidoDeUploadComplete\(await req\.json\(\)/);
  assert.match(src, /\.select\('id, plugin_session_id,/);
  assert.match(src, /podeSessaoUsarUpload\(upload, quem\.sessaoId\)\) return erro\('upload_invalido', 404\)/);
  // a consulta ao upload é por id; a sessão é conferida logo depois, antes de qualquer outra coisa
  assert.ok(src.indexOf('podeSessaoUsarUpload(upload') < src.indexOf("db.rpc('freela_envio_permitido'"));
  assert.ok(src.indexOf('podeSessaoUsarUpload(upload') < src.indexOf('fetch(upload.upload_url'));
  assert.match(src, /urlDeUploadDoGoogleEhValida\(upload\.upload_url\)/);
  assert.ok(src.indexOf('urlDeUploadDoGoogleEhValida(upload.upload_url)') < src.indexOf('fetch(upload.upload_url'));
  assert.match(src, /'Content-Range': `bytes \*\/\$\{upload\.size_bytes\}`/);
  assert.match(src, /interpretarConsultaDoUpload\(consulta\.status, consulta\.headers\.get\('range'\)\)/);
  // varredura: ação 'scan' do projeto, com o segredo do servidor, só quem marca completed_at dispara
  assert.match(src, /action: 'scan', project_id: upload\.project_id/);
  assert.match(src, /'x-drive-secret': WEBHOOK_SECRET/);
  assert.match(src, /\.update\(\{ completed_at: new Date\(\)\.toISOString\(\) \}\)\.eq\('id', upload\.id\)\.is\('completed_at', null\)/);
  // nota: função atômica do banco, uma vez
  assert.match(src, /db\.rpc\('plugin_upload_gravar_nota'/);
  assert.match(src, /!upload\.nota_gravada_at/);
  // o upload_url é lido só para o probe: nunca entra numa resposta nem num log
  for (const linha of src.split('\n').filter(l => /\bjson\(|\berro\(/.test(l) && !/^const /.test(l.trim()))) {
    assert.ok(!/upload_url/.test(linha.slice(linha.search(/\bjson\(|\berro\(/))), `resposta com upload_url: ${linha.trim()}`);
  }
  assert.ok(!/upload_url/.test(src.split('\n').filter(l => /console\./.test(l)).join('\n')));
  // os três estados e só eles
  assert.match(src, /STATUS_DO_UPLOAD\.REGISTRADA/);
  assert.match(src, /estadoDoComplete\(\{ completo: false, versao: null \}\)/);
  assert.match(src, /estadoDoComplete\(\{ completo: true, versao: null \}\)/);
  // o freela precisa continuar com permissão
  assert.match(src, /podeEnviarVersao\(\{ tipo: quem\.tipo, versao: \{ task_id: upload\.task_id \}, freelaPermitido \}\)/);
});

test('plugin-video-comments: replies só dos comentários visíveis, sem derrubar a rota se a tabela faltar', () => {
  const src = ler('supabase/functions/plugin-video-comments/index.ts');
  assert.match(src, /from\('review_comment_replies'\)/);
  assert.match(src, /\.in\('comment_id', bloco\)\.order\('created_at'\)\.order\('id'\)/);
  assert.match(src, /for \(const bloco of emBlocos\(visiveis\.map\(c => c\.id\), 100\)\)/);
  assert.match(src, /montarComentarios\(comentarios, anotacoes, permissoes, respostas\)/);
  const trecho = src.slice(src.indexOf('const respostas'), src.indexOf('return json({'));
  assert.match(trecho, /try \{/);
  assert.match(trecho, /catch \(e\)/);
  // a rota continua só de leitura e com a mesma permissão
  assert.match(src, /req\.method !== 'GET'/);
  assert.match(src, /permissoesParaVideo\(quem\.tipo, acessos, versao\)/);
});

// ---- Migration -------------------------------------------------------------------------------------------
const MIGRATION = 'supabase/migrations/2026122001_review_comment_replies.sql';
const semComentarios = sql => sql.replace(/--.*$/gm, '');

test('migration 2026122001: tabelas com RLS, policies só da equipe, plugin_video_uploads sem policy e sem GRANT', () => {
  const sql = semComentarios(ler(MIGRATION));
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.review_comment_replies/);
  assert.match(sql, /comment_id\s+uuid NOT NULL REFERENCES public\.review_comments\(id\) ON DELETE CASCADE/);
  assert.match(sql, /author_tipo\s+text NOT NULL CHECK \(author_tipo IN \('equipe', 'freela', 'cliente'\)\)/);
  assert.match(sql, /is_team\s+boolean NOT NULL DEFAULT true/);
  assert.match(sql, /CHECK \(char_length\(btrim\(body\)\) BETWEEN 1 AND 5000\)/);
  assert.match(sql, /ON public\.review_comment_replies \(comment_id, created_at\)/);
  assert.match(sql, /ALTER TABLE public\.review_comment_replies ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON public\.review_comment_replies FROM PUBLIC, anon/);

  const policies = [...sql.matchAll(/CREATE POLICY (\w+) ON public\.(\w+)\s+FOR (\w+) TO (\w+)([\s\S]*?);/g)];
  assert.deepEqual(policies.map(m => [m[2], m[3], m[4]]), [
    ['review_comment_replies', 'SELECT', 'authenticated'],
    ['review_comment_replies', 'INSERT', 'authenticated'],
    ['review_comment_replies', 'UPDATE', 'authenticated'],
    ['review_comment_replies', 'DELETE', 'authenticated'],
  ]);
  for (const m of policies) {
    assert.match(m[5], /is_equipe_interna\(\)/, `${m[1]} precisa de is_equipe_interna()`);
    assert.ok(!/\bTO\s+(anon|public)\b/i.test(m[0]), m[1]);
  }
  const insere = policies.find(m => m[3] === 'INSERT')[5];
  assert.match(insere, /is_team = true/);
  assert.match(insere, /author_tipo = 'equipe'/);
  assert.match(insere, /author_user_id = \(SELECT public\.current_app_user_id\(\)\)/);
  for (const nome of ['update_own_review_comment_replies', 'delete_own_review_comment_replies']) {
    const m = policies.find(x => x[1] === nome);
    assert.match(m[5], /author_user_id = \(SELECT public\.current_app_user_id\(\)\)/, nome);
  }

  // plugin_video_uploads: só service_role
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.plugin_video_uploads/);
  assert.match(sql, /plugin_session_id uuid NOT NULL REFERENCES public\.plugin_sessions\(id\) ON DELETE CASCADE/);
  assert.match(sql, /upload_url\s+text NOT NULL/);
  assert.match(sql, /CHECK \(nota IS NULL OR char_length\(nota\) <= 2000\)/);
  assert.match(sql, /user_kind\s+text NOT NULL CHECK \(user_kind IN \('equipe', 'freela'\)\)/);
  assert.match(sql, /nota_gravada_at\s+timestamptz NULL/);
  assert.match(sql, /ALTER TABLE public\.plugin_video_uploads ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON public\.plugin_video_uploads FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT ALL ON public\.plugin_video_uploads TO service_role/);
  assert.ok(!policies.some(m => m[2] === 'plugin_video_uploads'), 'plugin_video_uploads não pode ter policy');
  assert.ok(!/GRANT[^;]*public\.plugin_video_uploads[^;]*\sTO\s+(anon|authenticated|PUBLIC)\b/i.test(sql));
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.plugin_upload_gravar_nota\(uuid, uuid, text\) TO service_role/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.plugin_upload_gravar_nota\(uuid, uuid, text\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /nota_gravada_at IS NULL/);

  // freela: função só para authenticated, nunca anon
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.freela_responder_comentario\(uuid, text\) FROM PUBLIC, anon/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.freela_responder_comentario\(uuid, text\) TO authenticated/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.freela_get_review\(uuid\) FROM PUBLIC, anon/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.freela_get_review\(uuid\) TO authenticated/);

  // não mexe em review_comments nem em video_versions
  assert.ok(!/(ALTER TABLE|ALTER POLICY|CREATE POLICY[^;]*ON|DROP POLICY[^;]* ON|CREATE TRIGGER[^;]* ON|UPDATE|DELETE FROM|INSERT INTO)\s+(public\.)?(review_comments|video_versions)\b/i
    .test(sql.replace(/INSERT INTO public\.review_comments \(video_version_id/, '')), 'não altera review_comments/video_versions');
  assert.ok(!/DROP (TABLE|FUNCTION)/.test(sql), 'DROP só nos comentários de rollback');
  assert.match(ler(MIGRATION), /^BEGIN;$/m);
  assert.match(ler(MIGRATION), /^COMMIT;$/m);
});

test('migration 2026122001: freela_responder_comentario segue a regra de freela_marcar_resolvido', () => {
  const sql = ler(MIGRATION);
  const fn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.freela_responder_comentario'), sql.indexOf('GRANT EXECUTE ON FUNCTION public.freela_responder_comentario'));
  assert.match(fn, /SECURITY DEFINER SET search_path = public/);
  assert.match(fn, /IF NOT public\.is_freela\(\) THEN RAISE EXCEPTION 'sem_permissao'/);
  assert.match(fn, /freela_acesso_para\(c\.project_id, c\.task_id\)/);
  assert.match(fn, /NOT f\.ver_videos/);
  assert.match(fn, /c\.is_team IS DISTINCT FROM true AND NOT f\.ver_comentarios_cliente/);
  assert.match(fn, /'freela', true, v_texto/);          // autor freela, is_team = true
  assert.match(fn, /char_length\(v_texto\) > 5000/);
  assert.match(fn, /'id', r\.id,\s*'author_name', r\.author_name,\s*'author_tipo', r\.author_tipo,\s*'is_team', r\.is_team,\s*'body', r\.body,\s*'created_at', r\.created_at/);
  // a regra original que ele copia
  const orig = ler('supabase/migrations/2026121001_freela_rls_fundacao.sql');
  assert.match(orig, /OR \(c\.is_team = false AND NOT f\.ver_comentarios_cliente\)/);
});

test('migration 2026122001: freela_get_review é a de 2026121002 + só o campo respostas (nenhuma outra migration a redefine)', () => {
  const definem = readdirSync(join(RAIZ, 'supabase/migrations'))
    .filter(f => f.endsWith('.sql') && /CREATE OR REPLACE FUNCTION public\.freela_get_review\(/.test(ler(`supabase/migrations/${f}`)))
    .sort();
  assert.deepEqual(definem, ['2026121001_freela_rls_fundacao.sql', '2026121002_freela_ajustes_portal.sql', '2026122001_review_comment_replies.sql']);

  const corpo = (arquivo) => {
    const s = ler(`supabase/migrations/${arquivo}`);
    const i = s.indexOf('CREATE OR REPLACE FUNCTION public.freela_get_review(');
    const f = s.indexOf('REVOKE ALL ON FUNCTION public.freela_get_review', i);
    return s.slice(i, f).replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim();
  };
  const antiga = corpo('2026121002_freela_ajustes_portal.sql');
  const nova = corpo('2026122001_review_comment_replies.sql');
  assert.notEqual(antiga, nova);
  assert.match(nova, /'respostas', COALESCE\(\(/);
  const semRespostas = nova.replace(/, 'respostas', COALESCE\(\( SELECT jsonb_agg\(jsonb_build_object\(.*?\) FROM public\.review_comment_replies r WHERE r\.comment_id = c\.id \), '\[\]'::jsonb\)/, '');
  assert.equal(semRespostas, antiga, 'fora o campo respostas, a função tem de ser idêntica à de 2026121002');
  // respostas na ordem de created_at e só dos comentários que a função já devolve (o SELECT está dentro do jsonb_build_object do comentário)
  assert.match(nova, /ORDER BY r\.created_at, r\.id/);
});

test('o aviso padrão da migration: rodar à mão, depois das anteriores, segura de repetir, rollback comentado', () => {
  const sql = ler(MIGRATION);
  assert.match(sql, /Rodar à mão no SQL Editor do Supabase, DEPOIS de 2026121905/);
  assert.match(sql, /Segura para rodar mais de uma vez/);
  assert.match(sql, /-- Rollback/);
  assert.match(sql, /--   DROP TABLE IF EXISTS public\.plugin_video_uploads;/);
  assert.match(sql, /POR QUE plugin_video_uploads É INDISPENSÁVEL/);
  assert.match(sql, /POR QUE O SELECT DE review_comment_replies É SÓ DA EQUIPE INTERNA/);
  // idempotente: CREATE TABLE/INDEX IF NOT EXISTS, DROP POLICY IF EXISTS antes de cada CREATE POLICY
  const s = semComentarios(sql);
  assert.equal((s.match(/CREATE POLICY/g) ?? []).length, (s.match(/DROP POLICY IF EXISTS/g) ?? []).length);
  assert.ok(!/CREATE TABLE (?!IF NOT EXISTS)/.test(s));
  assert.ok(!/CREATE INDEX (?!IF NOT EXISTS)/.test(s));
  // o teste de banco existe
  assert.ok(existsSync(join(RAIZ, 'supabase/tests/test_plugin_v2.sql')));
  assert.match(ler('supabase/tests/test_plugin_v2.sql'), /ROLLBACK;\s*$/);
});

test('a v0.1.0 não mudou: as 6 funções antigas e o drive-upload continuam sem referência ao V2', () => {
  for (const f of ['plugin-auth-start', 'plugin-auth-poll', 'plugin-auth-authorize', 'plugin-projects', 'plugin-comment-resolve']) {
    assert.ok(!/replies|plugin_video_uploads|review_comment_replies/.test(ler(`supabase/functions/${f}/index.ts`)), f);
  }
  const du = ler('supabase/functions/drive-upload/index.ts');
  assert.ok(!/plugin/i.test(du), 'drive-upload não pode saber do plugin');
});
