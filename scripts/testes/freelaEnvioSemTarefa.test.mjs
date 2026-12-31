// Rodar: node --test scripts/testes/freelaEnvioSemTarefa.test.mjs
// Envio de vídeo do freela PARA O PROJETO, sem escolher tarefa: a decisão pura, a porta do servidor (com banco falso),
// as duas edge functions (por leitura do fonte), as regras da tela e o hook. O fluxo por tarefa não muda
// (os testes dele estão em freelaEnvio.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exigirEquipeOuFreelaDaTarefa, exigirEquipeOuFreelaParaEnvio } from '../../supabase/functions/_shared/equipeInterna.ts';
import {
  podeEnviarSemTarefa, propriedadesDoArquivo, montarAvisoDoVideoDoFreela, rotuloDoFreela,
} from '../../supabase/functions/_shared/envioFreela.mjs';
import {
  podeEnviarSemTarefaNaTela, TITULO_ENVIO_SEM_TAREFA, AJUDA_ENVIO_SEM_TAREFA, CONFIRMACAO_ENVIO_SEM_TAREFA,
  AVISO_SEM_ACESSO_NO_PROJETO, MENSAGEM_SEM_TAREFA_PARA_ENVIAR, MENSAGEM_SEM_TAREFA_MAS_PODE_ENVIAR_NO_PROJETO,
} from '../../src/lib/freela/regras.ts';
import { videoComMesmoNomeNoProjeto, videoComMesmoNomeEmOutraTarefa } from '../../src/lib/uploadVideoDaTarefa.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = caminho => readFileSync(join(RAIZ, caminho), 'utf8');

const AGORA = Date.parse('2026-12-17T12:00:00Z');
const FUTURO = '2027-01-01T00:00:00Z';
const PASSADO = '2026-12-01T00:00:00Z';

// ── a decisão pura ──────────────────────────────────────────────────────────────────────────────────
const PERFIL = { status: 'ativo', role: 'freela' };
const PROJETO = { status: 'ativo', drive_folder_id: 'pasta-1' };
const ACESSO = { task_id: null, ativo: true, valido_ate: null, ver_videos: true, ver_tarefas: true };
const decide = (extra = {}) => podeEnviarSemTarefa({ perfil: PERFIL, projeto: PROJETO, acesso: ACESSO, agora: AGORA, ...extra });

test('podeEnviarSemTarefa: passa só com tudo certo (validade futura ou sem validade)', () => {
  assert.equal(decide(), true);
  assert.equal(decide({ acesso: { ...ACESSO, valido_ate: FUTURO } }), true);
  assert.equal(decide({ acesso: { ...ACESSO, valido_ate: undefined } }), true);
});

test('podeEnviarSemTarefa: fecha em cada requisito que falta', () => {
  const nega = (motivo, extra) => assert.equal(decide(extra), false, motivo);
  nega('role diferente de freela', { perfil: { ...PERFIL, role: 'producao' } });
  nega('role admin', { perfil: { ...PERFIL, role: 'admin' } });
  nega('usuário inativo', { perfil: { ...PERFIL, status: 'inativo' } });
  nega('sem perfil', { perfil: null });
  nega('projeto nulo', { projeto: null });
  nega('projeto inativo', { projeto: { ...PROJETO, status: 'concluido' } });
  nega('projeto sem pasta', { projeto: { ...PROJETO, drive_folder_id: null } });
  nega('projeto com pasta vazia', { projeto: { ...PROJETO, drive_folder_id: '' } });
  nega('sem acesso', { acesso: null });
  nega('acesso só por tarefa (task_id preenchido)', { acesso: { ...ACESSO, task_id: '11111111-1111-4111-8111-111111111111' } });
  nega('acesso inativo', { acesso: { ...ACESSO, ativo: false } });
  nega('acesso sem o campo ativo', { acesso: { ...ACESSO, ativo: undefined } });
  nega('acesso vencido', { acesso: { ...ACESSO, valido_ate: PASSADO } });
  nega('acesso vence agora', { acesso: { ...ACESSO, valido_ate: new Date(AGORA).toISOString() } });
  nega('validade ilegível', { acesso: { ...ACESSO, valido_ate: 'amanhã' } });
  nega('sem ver_videos', { acesso: { ...ACESSO, ver_videos: false } });
  nega('sem ver_tarefas', { acesso: { ...ACESSO, ver_tarefas: false } });
  nega('flags ausentes', { acesso: { task_id: null, ativo: true, valido_ate: null } });
  assert.equal(podeEnviarSemTarefa(), false);
  assert.equal(podeEnviarSemTarefa({}), false);
});

// ── a porta do envio, com banco falso ───────────────────────────────────────────────────────────────
const CORS = { 'Access-Control-Allow-Origin': '*' };
const UUID_T = '11111111-1111-4111-8111-111111111111';
const UUID_P = '22222222-2222-4222-8222-222222222222';
const FREELA = { id: 'u1', role: 'freela', status: 'ativo', full_name: 'Maria Souza', fornecedor_id: 'f1' };
const TIME = { id: 'u2', role: 'producao', status: 'ativo', full_name: 'Pessoa Time' };

/**
 * Banco falso com as tabelas que a porta lê. `consultas` guarda cada leitura (tabela + filtros) para provar o que foi
 * perguntado. `falha` faz uma tabela devolver erro de consulta.
 */
function banco({
  perfil, projeto = { status: 'ativo', drive_folder_id: 'pasta-1' }, acesso = { task_id: null, ativo: true, valido_ate: null, ver_videos: true, ver_tarefas: true },
  permitidas = [], logado = true, falha = null,
}) {
  const consultas = [];
  const rpcs = [];
  const tabelas = { app_users: perfil, projects: projeto, freela_acessos: acesso, project_tasks: { id: UUID_T, titulo: 'Tarefa A', project_id: UUID_P } };
  return {
    consultas, rpcs,
    auth: { getUser: async () => (logado ? { data: { user: { id: 'auth-1' } }, error: null } : { data: { user: null }, error: { message: 'x' } }) },
    from(tabela) {
      const filtros = [];
      const q = {
        select: () => q,
        eq: (c, v) => { filtros.push(['eq', c, v]); return q; },
        is: (c, v) => { filtros.push(['is', c, v]); return q; },
        maybeSingle: async () => {
          consultas.push({ tabela, filtros });
          if (falha === tabela) return { data: null, error: { message: 'erro de consulta' } };
          return { data: tabelas[tabela] ?? null, error: null };
        },
      };
      return q;
    },
    rpc: async (nome, args) => { rpcs.push([nome, args]); return { data: permitidas.includes(args.p_task_id), error: null }; },
  };
}
const pedido = (jwt = 'tok') => ({ headers: { get: h => (h.toLowerCase() === 'authorization' && jwt ? `Bearer ${jwt}` : null) } });
const corpoDe = async r => r.json();
const porta = (db, opcoes, req = pedido()) => exigirEquipeOuFreelaParaEnvio(req, db, CORS, opcoes);
const tabelasLidas = db => db.consultas.map(c => c.tabela);

test('porta SEM tarefa: freela com acesso ao projeto inteiro passa, com o projeto validado e sem tarefa', async () => {
  const db = banco({ perfil: FREELA });
  const r = await porta(db, { taskId: null, projectId: UUID_P });
  assert.equal(r.ehFreela, true);
  assert.equal(r.projectId, UUID_P);
  assert.equal(r.tarefa, null);
  assert.equal(r.semTarefa, true);
  assert.equal(r.perfil.id, 'u1');
  // Não usa a regra por tarefa do banco.
  assert.deepEqual(db.rpcs, []);
});

test('porta SEM tarefa: a consulta do acesso é só a linha do PROJETO INTEIRO, do freela e do projeto pedido', async () => {
  const db = banco({ perfil: FREELA });
  await porta(db, { projectId: UUID_P });
  const acesso = db.consultas.find(c => c.tabela === 'freela_acessos');
  assert.ok(acesso, 'leu freela_acessos');
  assert.deepEqual(acesso.filtros, [['eq', 'app_user_id', 'u1'], ['eq', 'project_id', UUID_P], ['is', 'task_id', null]]);
  const projeto = db.consultas.find(c => c.tabela === 'projects');
  assert.deepEqual(projeto.filtros, [['eq', 'id', UUID_P]]);
});

test('porta SEM tarefa: equipe interna passa sem consultar projeto nem acesso do freela', async () => {
  for (const opcoes of [{ taskId: null, projectId: UUID_P }, { taskId: '', projectId: null }, {}]) {
    const db = banco({ perfil: TIME });
    const r = await porta(db, opcoes);
    assert.equal(r.ehFreela, false);
    assert.equal(r.projectId, null);
    assert.equal(r.tarefa, null);
    assert.equal(r.semTarefa, undefined);
    assert.deepEqual(tabelasLidas(db), ['app_users']);
  }
});

test('porta SEM tarefa: freela só com acesso por tarefa recebe 403 (a linha de projeto inteiro não existe)', async () => {
  const r = await porta(banco({ perfil: FREELA, acesso: null }), { projectId: UUID_P });
  assert.equal(r.status, 403);
  assert.deepEqual(await corpoDe(r), { error: 'sem_permissao' });
  // E se por engano a leitura trouxesse uma linha de tarefa, a decisão pura também nega.
  const r2 = await porta(banco({ perfil: FREELA, acesso: { task_id: UUID_T, ativo: true, valido_ate: null, ver_videos: true, ver_tarefas: true } }), { projectId: UUID_P });
  assert.equal(r2.status, 403);
});

test('porta SEM tarefa: projeto inativo, sem pasta ou inexistente; acesso vencido, inativo ou sem vídeos/tarefas: 403', async () => {
  const casos = {
    'projeto inativo': { projeto: { status: 'concluido', drive_folder_id: 'p' } },
    'projeto sem pasta': { projeto: { status: 'ativo', drive_folder_id: null } },
    'projeto inexistente': { projeto: null },
    'acesso vencido': { acesso: { task_id: null, ativo: true, valido_ate: PASSADO, ver_videos: true, ver_tarefas: true } },
    'acesso inativo': { acesso: { task_id: null, ativo: false, valido_ate: null, ver_videos: true, ver_tarefas: true } },
    'sem ver_videos': { acesso: { task_id: null, ativo: true, valido_ate: null, ver_videos: false, ver_tarefas: true } },
    'sem ver_tarefas': { acesso: { task_id: null, ativo: true, valido_ate: null, ver_videos: true, ver_tarefas: false } },
    'usuário inativo': { perfil: { ...FREELA, status: 'inativo' } },
  };
  for (const [nome, extra] of Object.entries(casos)) {
    const r = await porta(banco({ perfil: FREELA, ...extra }), { projectId: UUID_P });
    assert.equal(r.status, 403, nome);
    assert.deepEqual(await corpoDe(r), { error: 'sem_permissao' }, nome);
  }
});

test('porta SEM tarefa: project_id ausente ou que não é UUID nega ANTES de consultar projeto e acesso', async () => {
  for (const projectId of [null, undefined, '', 'nao-e-uuid', "'; drop table x; --", UUID_P + 'x']) {
    const db = banco({ perfil: FREELA });
    const r = await porta(db, { taskId: null, projectId });
    assert.equal(r.status, 403, String(projectId));
    assert.deepEqual(tabelasLidas(db), ['app_users'], String(projectId));
  }
});

test('porta SEM tarefa: erro de consulta (projeto ou acesso) nega, nunca libera', async () => {
  const log = console.error; console.error = () => {};
  try {
    for (const falha of ['projects', 'freela_acessos']) {
      const r = await porta(banco({ perfil: FREELA, falha }), { projectId: UUID_P });
      assert.equal(r.status, 403, falha);
    }
    // Consulta que lança exceção também nega.
    const db = banco({ perfil: FREELA });
    const original = db.from.bind(db);
    db.from = tabela => { if (tabela === 'projects') throw new Error('queda'); return original(tabela); };
    assert.equal((await porta(db, { projectId: UUID_P })).status, 403);
  } finally { console.error = log; }
});

test('porta SEM tarefa: sem login ou login inválido dá 401; sem cadastro dá 403', async () => {
  assert.equal((await porta(banco({ perfil: FREELA }), { projectId: UUID_P }, pedido(''))).status, 401);
  assert.equal((await porta(banco({ perfil: FREELA, logado: false }), { projectId: UUID_P })).status, 401);
  assert.equal((await porta(banco({ perfil: null }), { projectId: UUID_P })).status, 403);
});

test('porta COM tarefa: delega à porta antiga, sem fallback para o caminho "sem tarefa"', async () => {
  // Freela com acesso ao projeto inteiro, mas a tarefa não é dele (o banco diz que não): 403, e NÃO olha o projeto.
  const db = banco({ perfil: FREELA, permitidas: [] });
  const r = await porta(db, { taskId: UUID_T, projectId: UUID_P });
  assert.equal(r.status, 403);
  assert.deepEqual(await corpoDe(r), { error: 'sem_permissao' });
  assert.deepEqual(db.rpcs, [['freela_envio_permitido', { p_auth_user_id: 'auth-1', p_task_id: UUID_T }]]);
  assert.ok(!tabelasLidas(db).includes('projects') && !tabelasLidas(db).includes('freela_acessos'));

  // task_id estranho (não UUID) também é negado, mesmo com projeto liberado.
  const db2 = banco({ perfil: FREELA });
  assert.equal((await porta(db2, { taskId: 'nao-e-uuid', projectId: UUID_P })).status, 403);
  assert.deepEqual(db2.rpcs, []);
  assert.ok(!tabelasLidas(db2).includes('freela_acessos'));
});

test('porta COM tarefa: freela com permissão do banco passa, e o projeto vem da TAREFA (igual à porta antiga)', async () => {
  const db = banco({ perfil: FREELA, permitidas: [UUID_T] });
  // O project_id que o navegador mandou é outro: não vale.
  const nova = await porta(db, { taskId: UUID_T, projectId: '33333333-3333-4333-8333-333333333333' });
  const antiga = await exigirEquipeOuFreelaDaTarefa(pedido(), banco({ perfil: FREELA, permitidas: [UUID_T] }), CORS, UUID_T);
  assert.deepEqual(nova, antiga);
  assert.equal(nova.projectId, UUID_P);
  assert.equal(nova.tarefa.id, UUID_T);
  assert.equal(nova.semTarefa, undefined);
});

test('porta COM tarefa: equipe interna passa como sempre', async () => {
  const r = await porta(banco({ perfil: TIME }), { taskId: UUID_T, projectId: UUID_P });
  assert.equal(r.ehFreela, false);
  assert.equal(r.projectId, null);
});

// ── drive-upload e review-scan (leitura do fonte) ───────────────────────────────────────────────────
test('drive-upload: usa a porta do envio com task_id e project_id da URL; freela sem tarefa nunca grava app_task_id', () => {
  const src = ler('supabase/functions/drive-upload/index.ts');
  assert.match(src, /exigirEquipeOuFreelaParaEnvio\(req, db, CORS, \{ taskId, projectId: url\.searchParams\.get\('project_id'\) \}\)/);
  assert.doesNotMatch(src, /exigirEquipeOuFreelaDaTarefa/);
  // O projeto do freela continua vindo da porta (banco), nunca do que o navegador mandou.
  assert.match(src, /projectId = quem\.projectId as string/);
  // Sem tarefa, taskId fica vazio e propriedadesDoArquivo omite app_task_id.
  assert.match(src, /taskId = quem\.tarefa \? quem\.tarefa\.id : ''/);
  assert.doesNotMatch(src, /\(quem\.tarefa as \{ id: string \}\)/);
  assert.match(src, /propriedadesDoArquivo\(\{ taskId, uploader: uploaderName, uploaderId, ehFreela: quem\.ehFreela \}\)/);
  // O pedido do freela continua só init/probe, validado antes de tudo.
  assert.match(src, /validarPedidoDoFreela\(/);
});

test('propriedades do arquivo SEM tarefa: só app_uploader "(freela)" e app_freela, nunca app_task_id', () => {
  const props = propriedadesDoArquivo({ taskId: '', uploader: 'X (freela)', ehFreela: true });
  assert.deepEqual(props, { app_uploader: 'X (freela)', app_freela: '1' });
  assert.equal('app_task_id' in props, false);
  assert.equal(rotuloDoFreela('X'), 'X (freela)');
  // Com tarefa continua igual.
  assert.deepEqual(propriedadesDoArquivo({ taskId: UUID_T, uploader: 'X (freela)', ehFreela: true }),
    { app_uploader: 'X (freela)', app_task_id: UUID_T, app_freela: '1' });
});

test('review-scan: usa a porta do envio; o bloco do freela segue sem corpo.project_id, sem dedupe e com o scan do projeto da porta', () => {
  const src = ler('supabase/functions/review-scan/index.ts');
  assert.match(src, /exigirEquipeOuFreelaParaEnvio\(req, db, CORS, \{ taskId: corpo\?\.task_id, projectId: corpo\?\.project_id \}\)/);
  assert.doesNotMatch(src, /exigirEquipeOuFreelaDaTarefa/);
  // O corpo é lido ANTES da porta.
  assert.ok(src.indexOf('await req.json()') < src.indexOf('exigirEquipeOuFreelaParaEnvio('));
  const bloco = src.slice(src.indexOf('if (daTarefa.ehFreela)'), src.indexOf('// EQUIPE INTERNA'));
  assert.match(bloco, /project_id: daTarefa\.projectId/);
  assert.doesNotMatch(bloco, /corpo\??\.project_id/);
  assert.match(bloco, /corpo\.action !== 'scan'/);
  assert.doesNotMatch(bloco, /dedupe/);
});

test('review-scan: ja_registrados com tarefa filtra por task_id; sem tarefa, por project_id e SEM exigir task_id nulo', () => {
  const src = ler('supabase/functions/review-scan/index.ts');
  const bloco = src.slice(src.indexOf('if (daTarefa.ehFreela)'), src.indexOf('// EQUIPE INTERNA'));
  assert.match(bloco, /daTarefa\.tarefa\s*\?\s*consulta\.eq\('task_id', daTarefa\.tarefa\.id\)\s*:\s*consulta\.eq\('project_id', daTarefa\.projectId\)/);
  assert.match(bloco, /\.in\('file_name', nomes\)\.gte\('created_at', desde\)/);
  // O autolink pode ter vinculado o vídeo a uma tarefa: não filtra por task_id nulo.
  assert.doesNotMatch(bloco, /task_id', null|\.is\('task_id'/);
});

// ── o aviso à equipe ────────────────────────────────────────────────────────────────────────────────
test('aviso à equipe: sem tarefa ganha o lembrete do vínculo; com tarefa fica como sempre', () => {
  const base = { arquivo: '03_Etica_H_V1.mp4', uploader: 'Maria Souza (freela)', projeto: 'Vitru', versionId: 'v1', projectId: UUID_P };
  const com = montarAvisoDoVideoDoFreela({ ...base, tarefa: '03 Ética', taskId: UUID_T });
  const sem = montarAvisoDoVideoDoFreela({ ...base, tarefa: null, taskId: null });
  assert.ok(sem.body.endsWith(' · sem tarefa escolhida — confira o vínculo na Revisão de Vídeos'));
  assert.doesNotMatch(com.body, /sem tarefa escolhida/);
  assert.equal(com.body, '03_Etica_H_V1.mp4 de Maria Souza (freela) entrou em Vitru · 03 Ética.');
});

// ── a tela ──────────────────────────────────────────────────────────────────────────────────────────
test('podeEnviarSemTarefaNaTela: só projeto ativo com acesso inteiro a vídeos e tarefas', () => {
  const ok = { projeto: { status: 'ativo' }, acessoInteiro: { ver_videos: true, ver_tarefas: true } };
  assert.equal(podeEnviarSemTarefaNaTela(ok), true);
  assert.equal(podeEnviarSemTarefaNaTela({ ...ok, projeto: { status: 'concluido' } }), false);
  assert.equal(podeEnviarSemTarefaNaTela({ ...ok, projeto: null }), false);
  assert.equal(podeEnviarSemTarefaNaTela({ ...ok, acessoInteiro: null }), false);
  assert.equal(podeEnviarSemTarefaNaTela({ ...ok, acessoInteiro: { ver_videos: false, ver_tarefas: true } }), false);
  assert.equal(podeEnviarSemTarefaNaTela({ ...ok, acessoInteiro: { ver_videos: true, ver_tarefas: false } }), false);
});

test('videoComMesmoNomeNoProjeto: acha pelo nome-base (qualquer tarefa ou nenhuma); só avisa', () => {
  const videos = [{ file_name: '03_Etica_H_V1.mp4', task_id: 'outra' }, { file_name: '04_Mapa_H_V1.mp4', task_id: null }];
  assert.equal(videoComMesmoNomeNoProjeto('03_etica_h_v2.MOV', videos)?.task_id, 'outra');
  assert.equal(videoComMesmoNomeNoProjeto('04_Mapa_H_V3.mp4', videos)?.task_id, null);
  assert.equal(videoComMesmoNomeNoProjeto('05_Novo_H_V1.mp4', videos), null);
  assert.equal(videoComMesmoNomeNoProjeto('', videos), null);
  assert.equal(videoComMesmoNomeNoProjeto('03_Etica_H_V2.mp4', []), null);
  // O aviso do fluxo por tarefa não muda.
  assert.equal(videoComMesmoNomeEmOutraTarefa('03_Etica_H_V2.mp4', videos, 'minha')?.task_id, 'outra');
});

test('textos novos do envio sem tarefa', () => {
  assert.equal(TITULO_ENVIO_SEM_TAREFA, 'Enviar vídeo para o projeto (sem tarefa)');
  assert.equal(AJUDA_ENVIO_SEM_TAREFA, 'Use quando o vídeo não está numa tarefa sua. Ele entra no projeto e a equipe da Lumos vincula à tarefa certa. Envie o arquivo exportado (.mp4) no padrão NN_Curso_H_V1.mp4 — se o nome bater com um vídeo ou tarefa que já existe, ele pode ser vinculado automaticamente. Tamanho máximo: 10 GB por arquivo. Não feche esta aba até chegar a 100%.');
  assert.equal(CONFIRMACAO_ENVIO_SEM_TAREFA, 'Recebemos! A equipe da Lumos vai vincular à tarefa certa. O vídeo aparece em "Entregas e revisões" em até 3 minutos — não precisa enviar de novo.');
  assert.equal(AVISO_SEM_ACESSO_NO_PROJETO, 'Seu acesso a este projeto não está liberado para envio. Fale com a equipe da Lumos.');
  // O estado vazio não contradiz o cartão novo.
  assert.match(MENSAGEM_SEM_TAREFA_MAS_PODE_ENVIAR_NO_PROJETO, /Enviar vídeo para o projeto \(sem tarefa\)/);
  assert.doesNotMatch(MENSAGEM_SEM_TAREFA_MAS_PODE_ENVIAR_NO_PROJETO, /Peça para a equipe/);
  assert.match(MENSAGEM_SEM_TAREFA_PARA_ENVIAR, /^Você ainda não foi escalado para nenhuma tarefa deste projeto\./);
});

// ── o hook e o portal ───────────────────────────────────────────────────────────────────────────────
test('hook: sem tarefa não manda task_id na URL, manda task_id null no scan e tem textos próprios; com tarefa fica como hoje', () => {
  const hook = ler('src/hooks/useEnvioDeVideoDaTarefa.ts');
  assert.match(hook, /taskId: string \| null;/);
  // A URL (init e probe usam a mesma base) só leva task_id quando há tarefa.
  assert.match(hook, /\$\{taskId \? `&task_id=\$\{encodeURIComponent\(taskId\)\}` : ''\}/);
  assert.match(hook, /project_id: projectId, task_id: taskId,/);
  assert.match(hook, /taskId \? AVISO_SEM_ACESSO_NA_TAREFA : AVISO_SEM_ACESSO_NO_PROJETO/);
  assert.match(hook, /A equipe vai vincular à tarefa\./);
  assert.match(hook, /Vinculando à tarefa…/);
});

test('portal: o cartão sem tarefa fica no PortalEnviarVideo, com confirmação persistente e a lista dos vídeos sem tarefa', () => {
  const src = ler('src/components/freela/PortalEnviarVideo.tsx');
  assert.match(src, /podeEnviarSemTarefa: boolean/);
  assert.match(src, /taskId: null, limiteDeBytes: LIMITE_DO_FREELA_BYTES/);
  assert.match(src, /role="status" aria-live="polite"/);
  assert.match(src, /CONFIRMACAO_ENVIO_SEM_TAREFA/);
  assert.match(src, /videos\.filter\(v => !v\.task_id\)/);
  assert.match(src, /Registrando no projeto…/);
  assert.match(src, /accept="video\/\*,\.mkv" multiple/);
  assert.match(src, /e\.preventDefault\(\); setArrastando\(false\); escolher\(/);
  const tela = ler('src/pages/freela/FreelaProjeto.tsx');
  assert.match(tela, /acessoAoProjetoInteiro\(projectId\)\.catch\(\(\) => null\)/);
  assert.match(tela, /podeEnviarSemTarefa=\{podeEnviarSemTarefaNaTela\(\{ projeto, acessoInteiro \}\)\}/);
  assert.match(tela, /detalhe\.videos && detalhe\.tarefas/);
});

test('api do portal: o acesso ao projeto inteiro chama freela_acesso_para com task nula e aceita a lista que a RPC devolve', () => {
  const api = ler('src/lib/freela/api.ts');
  assert.match(api, /'freela_acesso_para', \{ p_project_id: projectId, p_task_id: null \}/);
});
