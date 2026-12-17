// Rodar: node --test scripts/testes/freelaEnvio.test.mjs
// Envio de vídeo pelo portal do freela: regras da tela, regras do envio, decisões das edge functions
// (com o banco falso) e a ligação com a migration 2026121500.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STATUS_QUE_BLOQUEIAM_ENVIO, podeEnviarNaTarefa, motivoDoBloqueio, mensagemDoBloqueio, tarefasParaEntregar,
  MENSAGEM_TAREFA_FECHADA, MENSAGEM_PROJETO_INATIVO, MENSAGEM_SEM_TAREFA_PARA_ENVIAR, ajudaDoEnvio,
} from '../../src/lib/freela/regras.ts';
import {
  ehArquivoDeVideo, separarArquivos, avisoDeIgnorados, avisoDeNome, nomeSeguro, nomeBase, motivoDeFalha, resumoDoEnvio,
  videoComMesmoNomeEmOutraTarefa, AVISO_SAIR_ENVIANDO, AVISO_SCAN_SEM_RESULTADO,
  LIMITE_DO_FREELA_BYTES, avisoDeArquivoGrande,
} from '../../src/lib/uploadVideoDaTarefa.ts';
import { exigirEquipeInterna, exigirEquipeOuFreelaDaTarefa } from '../../supabase/functions/_shared/equipeInterna.ts';
import {
  validarPedidoDoFreela, nomeSeguroDoArquivo, rotuloDoFreela, propriedadesDoArquivo, respostaDoScanParaFreela,
  escolherDestinatarios, montarAvisoDoVideoDoFreela, arquivoEhVideo, PROBLEMA_GENERICO_PARA_FREELA,
  urlDeUploadDoGoogleEhValida, LIMITE_DE_TAMANHO_BYTES, STATUS_QUE_FECHAM_ENVIO, filtroDeTarefaAindaAberta,
  nomesDoPedidoDeScan, desdeDoPedidoDeScan,
} from '../../supabase/functions/_shared/envioFreela.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = caminho => readFileSync(join(RAIZ, caminho), 'utf8');

// ── a lista de status da tela é a mesma do banco ────────────────────────────────────────────────────
test('STATUS_QUE_BLOQUEIAM_ENVIO é igual à lista da migration', () => {
  const sql = ler('supabase/migrations/2026121500_freela_envio_video.sql');
  const bloco = /freela_status_fecha_envio[\s\S]*?ARRAY\[([^\]]*)\]/.exec(sql);
  assert.ok(bloco, 'a função freela_status_fecha_envio existe na migration');
  const doBanco = [...bloco[1].matchAll(/'([^']+)'/g)].map(m => m[1]).sort();
  assert.deepEqual(doBanco, [...STATUS_QUE_BLOQUEIAM_ENVIO].sort());
});

test('o texto da regra no Edge e na migration usa a mesma função do banco', () => {
  const equipe = ler('supabase/functions/_shared/equipeInterna.ts');
  assert.match(equipe, /rpc\('freela_envio_permitido'/);
  const sql = ler('supabase/migrations/2026121500_freela_envio_video.sql');
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.freela_envio_permitido\(uuid, uuid\) TO service_role/);
  // Sem GRANT a anon/authenticated nessa função (quem decide o envio é o servidor).
  assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.freela_envio_permitido[^;]*(anon|authenticated)/);
});

// ── a tela: pode enviar ou não ──────────────────────────────────────────────────────────────────────
const PROJETO = { status: 'ativo', ver_videos: true, ver_tarefas: true };
const PARA_ENVIO = [
  { task_id: 't-ok', motivo_bloqueio: null },
  { task_id: 't-fechada', motivo_bloqueio: 'fechada' },
  { task_id: 't-aprovada-sem-motivo', motivo_bloqueio: null },
];
const tarefa = (id, status = 'na_fila') => ({ id, titulo: `Tarefa ${id}`, status });
const ctx = (extra = {}) => ({ projeto: PROJETO, paraEnvio: PARA_ENVIO, ...extra });

test('tarefa atribuída e aberta: pode enviar', () => {
  assert.equal(podeEnviarNaTarefa(tarefa('t-ok'), ctx()), true);
  assert.equal(motivoDoBloqueio(tarefa('t-ok'), ctx()), null);
});

test('tarefa de outro freela ou sem responsável não aparece como enviável', () => {
  assert.equal(motivoDoBloqueio(tarefa('t-de-outro'), ctx()), 'nao_atribuida');
  assert.equal(podeEnviarNaTarefa(tarefa('t-sem-responsavel'), ctx()), false);
});

test('cada status fechado bloqueia, e os abertos não', () => {
  for (const s of STATUS_QUE_BLOQUEIAM_ENVIO) {
    assert.equal(motivoDoBloqueio(tarefa('t-aprovada-sem-motivo', s), ctx()), 'fechada', s);
  }
  for (const s of ['na_fila', 'roteiro', 'captacao', 'em_progresso', 'revisao_interna', 'alteracoes', null]) {
    assert.equal(podeEnviarNaTarefa(tarefa('t-ok', s), ctx()), true, String(s));
  }
});

test('o motivo que o banco devolve vale mesmo se a tela achar que está aberta', () => {
  assert.equal(motivoDoBloqueio(tarefa('t-fechada', 'na_fila'), ctx()), 'fechada');
});

test('projeto inativo, sem vídeos ou sem tarefas: bloqueia', () => {
  assert.equal(motivoDoBloqueio(tarefa('t-ok'), ctx({ projeto: { ...PROJETO, status: 'concluido' } })), 'projeto_inativo');
  assert.equal(motivoDoBloqueio(tarefa('t-ok'), ctx({ projeto: { ...PROJETO, ver_videos: false } })), 'sem_acesso');
  assert.equal(motivoDoBloqueio(tarefa('t-ok'), ctx({ projeto: { ...PROJETO, ver_tarefas: false } })), 'sem_acesso');
  assert.equal(motivoDoBloqueio(tarefa('t-ok'), ctx({ projeto: null })), 'sem_acesso');
});

test('mensagens de bloqueio', () => {
  assert.equal(mensagemDoBloqueio('fechada'), MENSAGEM_TAREFA_FECHADA);
  assert.match(MENSAGEM_TAREFA_FECHADA, /^Esta tarefa está fechada ou com o cliente\. Fale com a equipe da Lumos/);
  assert.equal(mensagemDoBloqueio('projeto_inativo'), MENSAGEM_PROJETO_INATIVO);
  assert.equal(MENSAGEM_PROJETO_INATIVO, 'Este projeto não está ativo para novos envios.');
  assert.equal(mensagemDoBloqueio(null), '');
});

test('sem tarefa atribuída: lista vazia e mensagem de estado vazio', () => {
  assert.deepEqual(tarefasParaEntregar([tarefa('a'), tarefa('b')], []), []);
  assert.match(MENSAGEM_SEM_TAREFA_PARA_ENVIAR, /^Você ainda não foi escalado para nenhuma tarefa deste projeto\./);
  assert.match(MENSAGEM_SEM_TAREFA_PARA_ENVIAR, /o botão de enviar vídeo aparece aqui\.$/);
});

test('só as tarefas do banco viram cartão, na ordem do banco', () => {
  const todas = [tarefa('a'), tarefa('b'), tarefa('c')];
  const ids = tarefasParaEntregar(todas, [{ task_id: 'c', motivo_bloqueio: null }, { task_id: 'a', motivo_bloqueio: null }]).map(t => t.id);
  assert.deepEqual(ids, ['c', 'a']);
  // Tarefa que o banco listou mas que o detalhe não trouxe é ignorada (sem quebrar).
  assert.deepEqual(tarefasParaEntregar([tarefa('a')], [{ task_id: 'x', motivo_bloqueio: null }]), []);
});

test('texto de ajuda traz o título da tarefa e o padrão de nome', () => {
  const t = ajudaDoEnvio('03_Ética_V1');
  assert.match(t, /Tarefa: 03_Ética_V1\./);
  assert.match(t, /NN_Curso_H_V1\.mp4/);
  assert.match(t, /Não feche esta aba até chegar a 100%\./);
});

// ── arquivos ────────────────────────────────────────────────────────────────────────────────────────
const arq = (name, type = '') => ({ name, type });

test('ehArquivoDeVideo: tipo video/* ou extensão conhecida', () => {
  assert.equal(ehArquivoDeVideo(arq('a.mp4', 'video/mp4')), true);
  assert.equal(ehArquivoDeVideo(arq('a.MOV')), true);
  for (const ext of ['mp4', 'mov', 'm4v', 'webm', 'mkv']) assert.equal(ehArquivoDeVideo(arq(`x.${ext}`)), true, ext);
  assert.equal(ehArquivoDeVideo(arq('a.mkv', 'application/octet-stream')), true);
  assert.equal(ehArquivoDeVideo(arq('x', 'video/x-matroska')), true);
  assert.equal(ehArquivoDeVideo(arq('a.pdf', 'application/pdf')), false);
  assert.equal(ehArquivoDeVideo(arq('mp4')), false);
  assert.equal(ehArquivoDeVideo(arq('video.mp4.exe')), false);
});

test('separarArquivos e aviso dos ignorados', () => {
  const { videos, ignorados } = separarArquivos([arq('a.mp4', 'video/mp4'), arq('b.pdf'), arq('c.png', 'image/png'), arq('d.mov')]);
  assert.deepEqual(videos.map(f => f.name), ['a.mp4', 'd.mov']);
  assert.deepEqual(ignorados.map(f => f.name), ['b.pdf', 'c.png']);
  assert.equal(avisoDeIgnorados(ignorados),
    'Ignorei 2 arquivos que não são vídeo: b.pdf, c.png. Envie .mp4, .mov, .m4v, .webm ou .mkv.');
  assert.equal(avisoDeIgnorados([arq('b.pdf')]), 'Ignorei 1 arquivo que não é vídeo: b.pdf. Envie .mp4, .mov, .m4v, .webm ou .mkv.');
  assert.equal(avisoDeIgnorados([]), null);
  assert.deepEqual(separarArquivos(null), { videos: [], ignorados: [] });
});

test('avisoDeNome: só avisa, nunca bloqueia', () => {
  assert.equal(avisoDeNome('03_Etica_H_V1.mp4'), null);
  assert.equal(avisoDeNome('03_Etica_H_V12.mp4'), null);
  assert.match(avisoDeNome('03_Etica_H_V1 (1).mp4'), /cópia/);
  assert.match(avisoDeNome('03_Etica_H_V1 - Cópia.mp4'), /cópia/);
  assert.match(avisoDeNome('03_Etica_H_V1_copia.mp4'), /cópia/);
  assert.match(avisoDeNome('03_Etica_FINAL.mp4'), /final/);
  assert.match(avisoDeNome('03_Etica_H_final_v2.mp4'), /final/);
  assert.match(avisoDeNome('03_Etica_H.mp4', 'Etica'), /não termina em V1/);
  assert.match(avisoDeNome('03_Etica_H.mp4', 'Etica'), /Etica/);
});

test('nomeSeguro: sem barra, sem controle, até 200 caracteres', () => {
  assert.equal(nomeSeguro('a/b\\c.mp4'), 'a_b_c.mp4');
  assert.equal(nomeSeguro('  a\u0000b\u001f.mp4 '), 'ab.mp4');
  assert.equal(nomeSeguro('../../etc/passwd.mp4'), '.._.._etc_passwd.mp4');
  const longo = nomeSeguro(`${'x'.repeat(300)}.mp4`);
  assert.equal(longo.length, 200);
  assert.ok(longo.endsWith('.mp4'));
  assert.equal(nomeSeguro(null), '');
});

test('nomeBase ignora extensão, caixa, acento e a versão', () => {
  assert.equal(nomeBase('03_Ética_H_V1.mp4'), nomeBase('03_etica_h_v2.MOV'));
  assert.notEqual(nomeBase('03_Etica_H_V1.mp4'), nomeBase('03_Etica_V_V1.mp4'));
});

test('aviso quando o nome já existe em vídeo de OUTRA tarefa', () => {
  const videos = [{ file_name: '03_Etica_H_V1.mp4', task_id: 'outra' }, { file_name: '04_Mapa_H_V1.mp4', task_id: 'minha' }];
  assert.equal(videoComMesmoNomeEmOutraTarefa('03_Etica_H_V2.mp4', videos, 'minha')?.task_id, 'outra');
  assert.equal(videoComMesmoNomeEmOutraTarefa('04_Mapa_H_V2.mp4', videos, 'minha'), null);
  assert.equal(videoComMesmoNomeEmOutraTarefa('05_Novo_H_V1.mp4', videos, 'minha'), null);
});

test('motivos de falha legíveis (nunca http 502 cru)', () => {
  assert.equal(motivoDeFalha({ status: 0, message: 'rede' }), 'falha de rede');
  assert.equal(motivoDeFalha({ status: 403, message: 'sem_permissao' }), 'sem permissão para enviar nesta tarefa');
  assert.equal(motivoDeFalha({ status: 409, code: 'pasta_revisao_na_lixeira', message: 'x' }), 'a pasta do projeto está na lixeira do Drive');
  assert.equal(motivoDeFalha({ status: 502, message: 'init falhou 502' }), 'não foi possível enviar');
  // Drive não respondeu (o servidor devolve 503 + code): mensagem própria, sem culpar a pessoa nem o arquivo
  const semDrive = 'o Drive não respondeu agora, tente de novo em alguns minutos';
  assert.equal(motivoDeFalha({ status: 503, code: 'pasta_revisao_indeterminada', message: 'Não consegui confirmar a pasta de revisão no Drive agora (erro passageiro). Tente de novo em instantes.' }), semDrive);
  assert.equal(motivoDeFalha({ status: 503, message: 'init' }), semDrive);
  assert.equal(motivoDeFalha({ status: 0, code: 'pasta_revisao_indeterminada', message: 'x' }), semDrive);
  assert.doesNotMatch(semDrive, /lixeira|503|http/i);
  assert.doesNotMatch(motivoDeFalha({ status: 502, message: 'http 502' }), /http|502/);
  assert.equal(motivoDeFalha({ status: 400, message: 'arquivo_nao_e_video' }), 'não é um arquivo de vídeo');
});

test('resumo do lote: "2 enviados, 1 falhou: nome.mp4 (motivo)"', () => {
  assert.equal(resumoDoEnvio([{ nome: 'a.mp4', ok: true }, { nome: 'b.mp4', ok: true }, { nome: 'c.mp4', ok: false, motivo: 'falha de rede' }]),
    '2 enviados, 1 falhou: c.mp4 (falha de rede)');
  assert.equal(resumoDoEnvio([{ nome: 'a.mp4', ok: true }]), '1 enviado');
  assert.equal(resumoDoEnvio([{ nome: 'a.mp4', ok: false, motivo: 'x' }, { nome: 'b.mp4', ok: false, motivo: 'y' }]), '2 falharam: a.mp4 (x), b.mp4 (y)');
  assert.match(AVISO_SAIR_ENVIANDO, /^Você tem um vídeo sendo enviado\./);
  assert.match(AVISO_SCAN_SEM_RESULTADO, /em até 3 minutos\. Não envie de novo\.$/);
});

// ── edge functions: a porta (com banco falso) ───────────────────────────────────────────────────────
const CORS = { 'Access-Control-Allow-Origin': '*' };
const UUID_T = '11111111-1111-4111-8111-111111111111';
const UUID_P = '22222222-2222-4222-8222-222222222222';

/** Banco falso: o usuário logado, o perfil e a resposta da regra do banco para cada tarefa. */
function bancoFalso({ perfil, permitidas = [], erroDaRegra = null, logado = true, tarefas = { [UUID_T]: { id: UUID_T, titulo: 'Tarefa A', project_id: UUID_P } } }) {
  const chamadas = [];
  return {
    chamadas,
    auth: { getUser: async () => (logado ? { data: { user: { id: 'auth-1' } }, error: null } : { data: { user: null }, error: { message: 'x' } }) },
    from(tabela) {
      return { select: () => ({ eq: (_c, valor) => ({ maybeSingle: async () => ({ data: tabela === 'app_users' ? perfil : tarefas[valor] ?? null }) }) }) };
    },
    rpc: async (nome, args) => { chamadas.push([nome, args]); return erroDaRegra ? { data: null, error: erroDaRegra } : { data: permitidas.includes(args.p_task_id), error: null }; },
  };
}
const pedido = (jwt = 'tok') => ({ headers: { get: h => (h.toLowerCase() === 'authorization' && jwt ? `Bearer ${jwt}` : null) } });
const corpoDe = async r => (await r.json());
const FREELA = { id: 'u1', role: 'freela', status: 'ativo', full_name: 'Maria Souza', fornecedor_id: 'f1' };
const TIME = { id: 'u2', role: 'producao', status: 'ativo', full_name: 'Pessoa Time' };

test('porta: equipe interna passa sem consultar a regra do freela', async () => {
  const db = bancoFalso({ perfil: TIME });
  const r = await exigirEquipeOuFreelaDaTarefa(pedido(), db, CORS, null);
  assert.equal(r.ehFreela, false);
  assert.equal(r.projectId, null);
  assert.equal(db.chamadas.length, 0);
});

test('porta: freela com permissão do banco passa, e o projeto vem da TAREFA no banco', async () => {
  const db = bancoFalso({ perfil: FREELA, permitidas: [UUID_T] });
  const r = await exigirEquipeOuFreelaDaTarefa(pedido(), db, CORS, UUID_T);
  assert.equal(r.ehFreela, true);
  assert.equal(r.projectId, UUID_P);
  assert.deepEqual(db.chamadas, [['freela_envio_permitido', { p_auth_user_id: 'auth-1', p_task_id: UUID_T }]]);
});

test('porta: freela sem permissão do banco recebe 403 sem_permissao', async () => {
  const r = await exigirEquipeOuFreelaDaTarefa(pedido(), bancoFalso({ perfil: FREELA, permitidas: [] }), CORS, UUID_T);
  assert.equal(r.status, 403);
  assert.deepEqual(await corpoDe(r), { error: 'sem_permissao' });
});

test('porta: freela sem task_id, ou com task_id que não é UUID, é negado ANTES de consultar o banco', async () => {
  for (const t of [null, undefined, '', 'nao-e-uuid', "'; drop table x; --"]) {
    const db = bancoFalso({ perfil: FREELA, permitidas: [UUID_T] });
    const r = await exigirEquipeOuFreelaDaTarefa(pedido(), db, CORS, t);
    assert.equal(r.status, 403, String(t));
    assert.equal(db.chamadas.length, 0, String(t));
  }
});

test('porta: se a função do banco não existe ou dá erro, NEGA (fecha por padrão)', async () => {
  const log = console.error; console.error = () => {};
  try {
    const db = bancoFalso({ perfil: FREELA, erroDaRegra: { message: 'function freela_envio_permitido does not exist' } });
    const r = await exigirEquipeOuFreelaDaTarefa(pedido(), db, CORS, UUID_T);
    assert.equal(r.status, 403);
  } finally { console.error = log; }
});

test('porta: sem login, login inválido, usuário inativo ou sem cadastro', async () => {
  assert.equal((await exigirEquipeOuFreelaDaTarefa(pedido(''), bancoFalso({ perfil: FREELA }), CORS, UUID_T)).status, 401);
  assert.equal((await exigirEquipeOuFreelaDaTarefa(pedido(), bancoFalso({ perfil: FREELA, logado: false }), CORS, UUID_T)).status, 401);
  assert.equal((await exigirEquipeOuFreelaDaTarefa(pedido(), bancoFalso({ perfil: { ...FREELA, status: 'inativo' } }), CORS, UUID_T)).status, 403);
  assert.equal((await exigirEquipeOuFreelaDaTarefa(pedido(), bancoFalso({ perfil: null }), CORS, UUID_T)).status, 403);
});

test('exigirEquipeInterna continua barrando o freela (todas as outras funções)', async () => {
  const r = await exigirEquipeInterna(pedido(), bancoFalso({ perfil: FREELA, permitidas: [UUID_T] }), CORS);
  assert.equal(r.status, 403);
  assert.deepEqual(await corpoDe(r), { error: 'sem_permissao' });
  const ok = await exigirEquipeInterna(pedido(), bancoFalso({ perfil: TIME }), CORS);
  assert.equal(ok.id, 'u2');
});

test('só drive-upload e review-scan usam a porta do freela; as demais continuam só equipe interna', () => {
  const usam = ['drive-upload', 'review-scan', 'drive-delete', 'drive-rename', 'drive-bruto', 'drive-os-upload', 'review-stream']
    .filter(f => { try { return /exigirEquipeOuFreela(DaTarefa|ParaEnvio)/.test(ler(`supabase/functions/${f}/index.ts`)); } catch { return false; } });
  assert.deepEqual(usam, ['drive-upload', 'review-scan']);
  // As duas passam pela porta do envio (com ou sem tarefa), que delega à da tarefa quando vem task_id.
  for (const f of usam) assert.match(ler(`supabase/functions/${f}/index.ts`), /exigirEquipeOuFreelaParaEnvio\(req, db, CORS, \{/, f);
});

// ── drive-upload: validação do pedido do freela ─────────────────────────────────────────────────────
test('freela só pode init e probe', () => {
  for (const modo of [null, undefined, '', 'legacy', 'delete', 'INIT']) {
    assert.deepEqual(validarPedidoDoFreela({ modo, nomeArquivo: 'a.mp4', mime: 'video/mp4', tamanho: '10' }), { ok: false, status: 403, error: 'sem_permissao' }, String(modo));
  }
  assert.equal(validarPedidoDoFreela({ modo: 'probe' }).ok, true);
});

test('init do freela: exige vídeo, tamanho e nome limpo', () => {
  const ok = validarPedidoDoFreela({ modo: 'init', nomeArquivo: '03/Etica\\H_V1.mp4', mime: 'video/mp4', tamanho: '1048576' });
  assert.equal(ok.ok, true);
  assert.equal(ok.nome, '03_Etica_H_V1.mp4');
  assert.equal(ok.tamanho, 1048576);
  assert.equal(validarPedidoDoFreela({ modo: 'init', nomeArquivo: 'x.pdf', mime: 'application/pdf', tamanho: '10' }).error, 'arquivo_nao_e_video');
  assert.equal(validarPedidoDoFreela({ modo: 'init', nomeArquivo: '', mime: 'video/mp4', tamanho: '10' }).error, 'arquivo_nao_e_video');
  for (const tamanho of [null, '', '0', '-5', 'abc', 'NaN']) {
    assert.equal(validarPedidoDoFreela({ modo: 'init', nomeArquivo: 'a.mp4', mime: 'video/mp4', tamanho }).error, 'tamanho_invalido', String(tamanho));
  }
  // Extensão de vídeo vale mesmo com tipo genérico; o tipo vai para o Drive só se for seguro.
  const mkv = validarPedidoDoFreela({ modo: 'init', nomeArquivo: 'a.mkv', mime: 'application/octet-stream', tamanho: '10' });
  assert.equal(mkv.ok, true);
  assert.equal(mkv.mime, 'video/mp4');
  assert.equal(validarPedidoDoFreela({ modo: 'init', nomeArquivo: 'a.mp4', mime: 'video/mp4\r\nX-Evil: 1', tamanho: '10' }).mime, 'video/mp4');
  assert.equal(arquivoEhVideo('a.txt', 'text/plain'), false);
  assert.equal(nomeSeguroDoArquivo('a\u0000.mp4'), 'a.mp4');
});

test('propriedades do arquivo no Drive: freela leva "(freela)", app_task_id e app_freela', () => {
  assert.equal(rotuloDoFreela('Maria Souza'), 'Maria Souza (freela)');
  assert.equal(rotuloDoFreela('  '), 'Freela (freela)');
  assert.deepEqual(propriedadesDoArquivo({ taskId: UUID_T, uploader: rotuloDoFreela('Maria Souza'), ehFreela: true }),
    { app_uploader: 'Maria Souza (freela)', app_task_id: UUID_T, app_freela: '1' });
  // Equipe interna: igual a antes (sem app_freela).
  assert.deepEqual(propriedadesDoArquivo({ taskId: UUID_T, uploader: 'Pessoa Time', ehFreela: false }),
    { app_uploader: 'Pessoa Time', app_task_id: UUID_T });
  assert.deepEqual(propriedadesDoArquivo({ taskId: '', uploader: null, ehFreela: false }), {});
});

test('drive-upload: o freela nunca usa o project_id do navegador', () => {
  const src = ler('supabase/functions/drive-upload/index.ts');
  assert.match(src, /projectId = quem\.projectId as string/);
  assert.match(src, /if \(quem\.ehFreela\)/);
  // O caminho antigo (corpo passando pela função) só roda depois de init/probe, que o freela não alcança.
  assert.match(src, /MODOS|validarPedidoDoFreela/);
});

// ── review-scan: o que o freela recebe ──────────────────────────────────────────────────────────────
test('review-scan devolve ao freela um aviso genérico, sem a lista crua de problemas', () => {
  const bruto = { ok: true, found: 0, finalized: 2, problemas: [{ projeto: 'X', mensagem: 'Pasta 1AbC… na lixeira do Drive (drive_folder_id=secreto)' }] };
  const r = respostaDoScanParaFreela(bruto);
  assert.deepEqual(r, { ok: true, found: 0, problemas: [{ codigo: 'indisponivel', mensagem: PROBLEMA_GENERICO_PARA_FREELA }] });
  assert.doesNotMatch(JSON.stringify(r), /secreto|lixeira|drive_folder_id/);
  assert.deepEqual(respostaDoScanParaFreela({ ok: true, found: 1, problemas: [] }), { ok: true, found: 1, problemas: [] });
  assert.deepEqual(respostaDoScanParaFreela(null), { ok: false, found: 0, problemas: [] });
});

test('review-scan: freela só pode o scan do projeto da tarefa', () => {
  const src = ler('supabase/functions/review-scan/index.ts');
  const bloco = src.slice(src.indexOf('if (daTarefa.ehFreela)'), src.indexOf('// EQUIPE INTERNA'));
  assert.match(bloco, /project_id: daTarefa\.projectId/);
  assert.doesNotMatch(bloco, /corpo\??\.project_id/);
  assert.match(bloco, /corpo\.action !== 'scan'/);
  assert.doesNotMatch(bloco, /dedupe/);
});

// ── aviso à equipe ──────────────────────────────────────────────────────────────────────────────────
const U = (id, role, status = 'ativo') => ({ id, role, status });
test('destinatários: admin, produção e membros do projeto; sem freela, sem inativo, sem quem já foi avisado', () => {
  const usuarios = [U('a', 'admin'), U('p', 'producao'), U('m', 'basico'), U('n', 'basico'), U('i', 'admin', 'inativo'), U('f', 'freela'), U('e', 'editor'), U('ja', 'admin')];
  assert.deepEqual(escolherDestinatarios({ usuarios, membrosIds: ['m', 'f', 'i'], jaAvisados: ['ja'] }), ['a', 'p', 'm']);
  assert.deepEqual(escolherDestinatarios({ usuarios, membrosIds: [], jaAvisados: ['a', 'p', 'ja'] }), []);
  assert.deepEqual(escolherDestinatarios({ usuarios: [U('a', 'admin'), U('a', 'admin')] }), ['a']);
  assert.deepEqual(escolherDestinatarios({}), []);
});

test('texto, link e dados do aviso do freela', () => {
  const a = montarAvisoDoVideoDoFreela({ arquivo: '03_Etica_H_V1.mp4', uploader: 'Maria Souza (freela)', projeto: 'Vitru', tarefa: '03 Ética', versionId: 'v1', projectId: UUID_P, taskId: UUID_T });
  // Sem tarefa: o resto do texto, o link e os dados são os mesmos; só ganha o lembrete do vínculo no fim do corpo.
  const sem = montarAvisoDoVideoDoFreela({ arquivo: '03_Etica_H_V1.mp4', uploader: 'Maria Souza (freela)', projeto: 'Vitru', tarefa: null, versionId: 'v2', projectId: UUID_P, taskId: null });
  assert.equal(sem.body, '03_Etica_H_V1.mp4 de Maria Souza (freela) entrou em Vitru. · sem tarefa escolhida — confira o vínculo na Revisão de Vídeos');
  assert.equal(sem.link, `/producao/projetos?projectId=${UUID_P}`);
  assert.deepEqual(sem.data, { video_version_id: 'v2', project_id: UUID_P, task_id: null });
  assert.equal(sem.title, a.title);
  assert.doesNotMatch(a.body, /sem tarefa escolhida/);
  assert.equal(a.event_type, 'video_freela');
  assert.equal(a.category, 'producao');
  assert.equal(a.priority, 'normal');
  assert.equal(a.title, 'Freela enviou um vídeo 📤');
  assert.equal(a.body, '03_Etica_H_V1.mp4 de Maria Souza (freela) entrou em Vitru · 03 Ética.');
  assert.equal(a.link, `/producao/projetos?projectId=${UUID_P}&taskId=${UUID_T}`);
  assert.deepEqual(a.data, { video_version_id: 'v1', project_id: UUID_P, task_id: UUID_T });
});

test('o tipo video_freela está no catálogo e a categoria é válida no banco', async () => {
  const { NOTIFICATION_EVENTS } = await import('../../src/lib/notifications/events.ts');
  assert.equal(NOTIFICATION_EVENTS.VIDEO_FREELA.key, 'video_freela');
  assert.equal(NOTIFICATION_EVENTS.VIDEO_FREELA.category, 'producao');
  assert.equal(NOTIFICATION_EVENTS.VIDEO_FREELA.label, 'Freela enviou um vídeo');
  assert.equal(NOTIFICATION_EVENTS.VIDEO_FREELA.defaultEnabled, true);
});

test('drive-watch: só avisa quando o arquivo veio do portal do freela, e uma falha nunca derruba o registro', () => {
  const src = ler('supabase/functions/drive-watch/index.ts');
  assert.match(src, /file\.properties\?\.app_freela === '1'/);
  const funcao = src.slice(src.indexOf('async function avisarVideoDoFreela'), src.indexOf('// --- Monitor do dropzone'));
  assert.match(funcao, /try \{[\s\S]*\} catch/);
});

// ── revisão do PR: probe, status da tarefa, limite de tamanho, aviso do scan ───────────────────────────
test('probe: só aceita host googleapis.com ou subdomínio, em https, lido com URL', () => {
  const bons = [
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc',
    'https://upload.googleapis.com/x', 'https://googleapis.com/x', 'https://WWW.GoogleAPIs.com/x',
    'https://www.googleapis.com:443/x',
  ];
  for (const u of bons) assert.equal(urlDeUploadDoGoogleEhValida(u), true, u);
  const ruins = [
    'https://xgoogleapis.com/x', 'https://evilgoogleapis.com/upload', 'https://googleapis.com.evil.com/x',
    'https://evil.com/googleapis.com/x', 'https://evil.com/?u=https://www.googleapis.com/', 'https://evil.com#.googleapis.com/',
    'https://www.googleapis.com@evil.com/x', 'https://user:pw@www.googleapis.com/x', 'https://www.googleapis.com:8443/x',
    'http://www.googleapis.com/x', 'ftp://www.googleapis.com/x', '//www.googleapis.com/x', 'www.googleapis.com/x',
    'https://www.googleapis.com.', 'https://www.googleapis.comx/', '', null, undefined, 42, 'javascript:alert(1)',
  ];
  for (const u of ruins) assert.equal(urlDeUploadDoGoogleEhValida(u), false, String(u));
});

test('drive-upload usa a função de URL no probe, sem regex solta', () => {
  const src = ler('supabase/functions/drive-upload/index.ts');
  assert.match(src, /urlDeUploadDoGoogleEhValida\(uploadUrl\)/);
  assert.doesNotMatch(src, /googleapis\\\.com\\\/\/i\.test/);
});

test('status que fecham o envio: a lista do servidor é a do banco e a da tela', () => {
  const sql = ler('supabase/migrations/2026121500_freela_envio_video.sql');
  const bloco = /freela_status_fecha_envio[\s\S]*?ARRAY\[([^\]]*)\]/.exec(sql);
  const doBanco = [...bloco[1].matchAll(/'([^']+)'/g)].map(m => m[1]).sort();
  assert.deepEqual([...STATUS_QUE_FECHAM_ENVIO].sort(), doBanco);
  assert.deepEqual([...STATUS_QUE_FECHAM_ENVIO].sort(), [...STATUS_QUE_BLOQUEIAM_ENVIO].sort());
  assert.equal(filtroDeTarefaAindaAberta(), 'status.is.null,status.not.in.(concluido,entregue,revisao_cliente,aprov_interna)');
});

test('drive-watch: vídeo do freela NÃO muda tarefa fechada; equipe interna segue como antes', () => {
  const src = ler('supabase/functions/drive-watch/index.ts');
  const bloco = src.slice(src.indexOf('if (daTarefa) {'), src.indexOf('await log(proj.id, \'new_version\''));
  // O filtro só entra quando o arquivo veio do freela, e vai no próprio UPDATE (sem ler e depois trocar).
  assert.match(bloco, /const doFreela = file\.properties\?\.app_freela === '1'/);
  assert.match(bloco, /if \(doFreela\) upT = upT\.or\(filtroDeTarefaAindaAberta\(\)\)/);
  assert.match(bloco, /\.update\(\{ status: 'revisao_interna' \}\)\.eq\('id', daTarefa\)/);
  // O vídeo é registrado ANTES e independentemente dessa troca.
  assert.ok(src.indexOf("db.from('video_versions').insert") < src.indexOf('if (daTarefa) {'));
});

// Banco falso mínimo: aplica o filtro do jeito do PostgREST para provar o resultado de cada status.
function aplicaFiltro(statusAtual, filtro) {
  const m = /^status\.is\.null,status\.not\.in\.\(([^)]*)\)$/.exec(filtro);
  assert.ok(m, 'formato do filtro');
  return statusAtual == null || !m[1].split(',').includes(statusAtual);
}
test('freela: tarefa só vai para revisão interna se o status ainda permite', () => {
  const filtro = filtroDeTarefaAindaAberta();
  for (const fechado of ['concluido', 'entregue', 'revisao_cliente', 'aprov_interna']) assert.equal(aplicaFiltro(fechado, filtro), false, fechado);
  for (const aberto of ['na_fila', 'iniciar', 'em_progresso', 'alteracoes', 'revisao_interna', null]) assert.equal(aplicaFiltro(aberto, filtro), true, String(aberto));
});

test('init do freela: até 10 GB; acima disso 413 arquivo_grande_demais', () => {
  const GB10 = 10 * 1024 ** 3;
  assert.equal(LIMITE_DE_TAMANHO_BYTES, GB10);
  assert.equal(LIMITE_DO_FREELA_BYTES, LIMITE_DE_TAMANHO_BYTES, 'tela e servidor usam o mesmo limite');
  const pedido = tamanho => validarPedidoDoFreela({ modo: 'init', nomeArquivo: 'a.mp4', mime: 'video/mp4', tamanho: String(tamanho) });
  assert.equal(pedido(GB10).ok, true);
  assert.deepEqual(pedido(GB10 + 1), { ok: false, status: 413, error: 'arquivo_grande_demais' });
  assert.equal(pedido(50 * 1024 ** 3).status, 413);
  // probe e o resto do init não mudam.
  assert.equal(validarPedidoDoFreela({ modo: 'probe' }).ok, true);
  assert.equal(validarPedidoDoFreela({ modo: 'init', nomeArquivo: 'a.mp4', mime: 'video/mp4', tamanho: '0' }).error, 'tamanho_invalido');
});

test('limite de tamanho: mensagens em português na tela e no resumo', () => {
  const msg = avisoDeArquivoGrande('aula.mp4', 12.4 * 1024 ** 3);
  assert.match(msg, /"aula\.mp4"/);
  assert.match(msg, /12,4 GB/);
  assert.match(msg, /limite de 10 GB por arquivo/);
  assert.equal(motivoDeFalha({ status: 413, message: 'arquivo_grande_demais' }), 'o arquivo passa do limite de 10 GB por arquivo');
  assert.equal(motivoDeFalha({ message: 'arquivo_grande_demais' }), 'o arquivo passa do limite de 10 GB por arquivo');
  assert.match(ajudaDoEnvio('X'), /Tamanho máximo: 10 GB por arquivo/);
});

test('portal do freela passa o limite ao hook; o hook barra antes do init e segue com os outros', () => {
  assert.match(ler('src/components/freela/PortalEnviarVideo.tsx'), /limiteDeBytes: LIMITE_DO_FREELA_BYTES/);
  const hook = ler('src/hooks/useEnvioDeVideoDaTarefa.ts');
  assert.match(hook, /f\.size > limiteDeBytes/);
  assert.ok(hook.indexOf('f.size > limiteDeBytes') < hook.indexOf('mode=init'));
  // A tela interna da equipe não passa limite: sem mudança para ela.
  assert.doesNotMatch(ler('src/components/producao/TaskVideoReview.tsx'), /limiteDeBytes/);
});

test('scan: só avisa "deve aparecer em até 3 minutos" quando o vídeo ainda não foi registrado', () => {
  // Servidor: ja_registrados só aparece quando > 0, e o resto da resposta não muda.
  assert.deepEqual(respostaDoScanParaFreela({ ok: true, found: 0, problemas: [] }, 1), { ok: true, found: 0, problemas: [], ja_registrados: 1 });
  assert.deepEqual(respostaDoScanParaFreela({ ok: true, found: 0, problemas: [] }, 0), { ok: true, found: 0, problemas: [] });
  assert.equal(respostaDoScanParaFreela({ ok: true, found: 0 }, -3).ja_registrados, undefined);
  assert.equal(respostaDoScanParaFreela({ ok: true, found: 0 }, 'x').ja_registrados, undefined);
  // Pedido: nomes limpos (máx. 20) e janela de tempo segura.
  assert.deepEqual(nomesDoPedidoDeScan(['a/b.mp4', 7, null, '']), ['a_b.mp4']);
  assert.equal(nomesDoPedidoDeScan(Array.from({ length: 50 }, (_, i) => `v${i}.mp4`)).length, 20);
  assert.deepEqual(nomesDoPedidoDeScan('x'), []);
  const agora = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(desdeDoPedidoDeScan('2026-12-15T11:50:00Z', agora), '2026-12-15T11:40:00.000Z');
  for (const ruim of [undefined, null, 'ontem', '2026-12-15T13:00:00Z', '2026-12-14T12:00:00Z', 123]) assert.equal(desdeDoPedidoDeScan(ruim, agora), null, String(ruim));
  // Hook: só pula o aviso se o servidor contou tantos registrados quanto enviados com sucesso.
  const hook = ler('src/hooks/useEnvioDeVideoDaTarefa.ts');
  assert.match(hook, /!Number\(scan\.found\) && !\(Number\(scan\.ja_registrados\) >= certos\)/);
  assert.match(hook, /arquivos: feitos\.filter/);
  // review-scan consulta só a tarefa do freela, no banco, e só quando found = 0.
  const rs = ler('supabase/functions/review-scan/index.ts');
  assert.match(rs, /consulta\.eq\('task_id', daTarefa\.tarefa\.id\)/);
  assert.match(rs, /Number\(bruto\?\.found \?\? 0\) === 0/);
});
