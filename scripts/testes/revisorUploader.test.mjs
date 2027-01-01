// Rodar: node --test scripts/testes/revisorUploader.test.mjs
// Quem enviou o vídeo, por id (app_uploader_id), a pergunta da tarefa depois do upload e as migrations de repositório.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { idDoUploader, propriedadesDoArquivo, rotuloDoFreela } from '../../supabase/functions/_shared/envioFreela.mjs';
import { juntarPerguntas, videosSemTarefaDoEnvio, FOLGA_DO_RELOGIO_MS } from '../../src/lib/tarefaDoUpload.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');

const ID = '11111111-2222-4333-8444-555555555555';
const TAREFA = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

// ── propriedades do arquivo ─────────────────────────────────────────────────────────────────────────
test('propriedadesDoArquivo grava app_uploader_id quando o id é conhecido, sem mudar o texto de app_uploader', () => {
  assert.deepEqual(
    propriedadesDoArquivo({ taskId: TAREFA, uploader: rotuloDoFreela('Pessoa Exemplo'), uploaderId: ID, ehFreela: true }),
    { app_uploader: 'Pessoa Exemplo (freela)', app_uploader_id: ID, app_task_id: TAREFA, app_freela: '1' });
  assert.deepEqual(propriedadesDoArquivo({ taskId: '', uploader: 'Pessoa Time', uploaderId: ID, ehFreela: false }),
    { app_uploader: 'Pessoa Time', app_uploader_id: ID });
  // Limite do Drive: chave + valor com no máximo 124 bytes.
  assert.ok(Buffer.byteLength('app_uploader_id' + ID) <= 124);
});

test('propriedadesDoArquivo sem id (ou com id inválido) é igual a antes', () => {
  for (const uploaderId of [undefined, null, '', 'abc', 42, `${ID}x`]) {
    assert.deepEqual(propriedadesDoArquivo({ taskId: TAREFA, uploader: 'Pessoa Time', uploaderId, ehFreela: false }),
      { app_uploader: 'Pessoa Time', app_task_id: TAREFA }, String(uploaderId));
  }
});

test('idDoUploader: só aceita uuid bem formado', () => {
  assert.equal(idDoUploader({ app_uploader_id: ID }), ID);
  for (const p of [undefined, null, {}, { app_uploader_id: '' }, { app_uploader_id: 'abc' }, { app_uploader_id: 7 },
    { app_uploader_id: `${ID}'; drop table x;--` }]) assert.equal(idDoUploader(p), null);
});

test('as três portas de envio passam o id de quem enviou', () => {
  const up = ler('supabase/functions/drive-upload/index.ts');
  assert.match(up, /select\('id, full_name'\)\.eq\('auth_user_id', claims\.sub\)/);
  assert.match(up, /uploaderId = quem\.perfil\.id/);
  assert.match(ler('supabase/functions/plugin-video-upload-init/index.ts'), /uploaderId: quem\.appUserId/);
});

test('drive-watch: confere que o cadastro existe e o vídeo entra mesmo se o id for recusado', () => {
  const src = ler('supabase/functions/drive-watch/index.ts');
  const funcao = src.slice(src.indexOf('async function uploaderDoArquivo'), src.indexOf('// --- Monitor do dropzone'));
  assert.match(funcao, /idDoUploader\(properties\)/);
  assert.match(funcao, /from\('app_users'\)\.select\('id'\)\.eq\('id', id\)/);
  assert.match(funcao, /catch \(_\) \{ return null \}/);
  // Falhou com o id (coluna sem migration, cadastro apagado): insere sem ele.
  assert.match(src, /if \(error && uploaderId && [^\n]*\) \{\s*\(\{ data: criada, error \} = await db\.from\('video_versions'\)\.insert\(\[linha\]\)/);
  // O texto mostrado na tela continua vindo de app_uploader.
  assert.match(src, /uploaded_by: file\.properties\?\.app_uploader \?\?/);
  // Backfill: preenche quando a coluna está vazia, e não quebra em banco sem a coluna.
  assert.match(src, /if \(temUploaderId && !r\.uploaded_by_user_id\)/);
  assert.match(src, /if \(erroColunas\) \(\{ data: rows \} = await pendentes\(COLUNAS\)\)/);
});

// ── pergunta da tarefa depois do upload ─────────────────────────────────────────────────────────────
const INICIO = Date.parse('2027-01-04T12:00:00Z');
const video = (extra) => ({
  id: 'v1', group_id: 'g1', versao: 1, file_name: 'a.mp4', task_id: null, created_at: '2027-01-04T12:01:00Z', ...extra,
});
const envio = (extra) => ({ nomes: ['a.mp4', 'b.mp4'], idsAntes: new Set(['velho']), desde: INICIO, ...extra });

test('pergunta só dos vídeos deste envio que ficaram sem tarefa', () => {
  const linhas = [
    video({ id: 'novo' }),
    video({ id: 'com-tarefa', group_id: 'g2', file_name: 'b.mp4', task_id: TAREFA }),
    video({ id: 'velho', group_id: 'g3' }),                                           // já existia antes
    video({ id: 'outro-nome', group_id: 'g4', file_name: 'c.mp4' }),                  // não foi este envio
    video({ id: 'antigo', group_id: 'g5', created_at: '2027-01-01T12:00:00Z' }),      // de outro dia
    video({ id: 'sem-data', group_id: 'g6', created_at: '' }),
  ];
  assert.deepEqual(videosSemTarefaDoEnvio(linhas, envio()).map(v => v.id), ['novo']);
});

test('relógio do aparelho adiantado não esconde o vídeo', () => {
  const linhas = [video({ created_at: new Date(INICIO - FOLGA_DO_RELOGIO_MS + 1000).toISOString() })];
  assert.equal(videosSemTarefaDoEnvio(linhas, envio()).length, 1);
});

test('duas versões do mesmo vídeo viram uma pergunta, na versão mais nova', () => {
  const linhas = [video({ id: 'x2', versao: 2 }), video({ id: 'x1', versao: 1 }), video({ id: 'y', group_id: null, file_name: 'b.mp4' })];
  assert.deepEqual(videosSemTarefaDoEnvio(linhas, envio()).map(v => v.id).sort(), ['x2', 'y']);
});

test('segundo envio com a pergunta aberta junta sem repetir', () => {
  const juntos = juntarPerguntas([video({ id: 'x1' }), video({ id: 'z', group_id: 'g9' })], [video({ id: 'x2', versao: 2 })]);
  assert.deepEqual(juntos.map(v => v.id), ['z', 'x2']);
});

test('a tela de upload do projeto pergunta depois do scan; o portal do freela não', () => {
  const painel = ler('src/components/producao/VideoReviewPanel.tsx');
  assert.ok(painel.indexOf("invoke('review-scan', { body: { project_id: projectId } });\n      await fetchVersions();")
    < painel.indexOf('void perguntarTarefa(envio)'));
  const dialogo = ler('src/components/producao/EscolherTarefaDosVideos.tsx');
  assert.match(dialogo, /label: 'Sem tarefa'/);
  assert.match(dialogo, /\.eq\(v\.group_id \? 'group_id' : 'id'/);
  // Vincular não empurra o vídeo recém-enviado para a etapa da tarefa (pularia a revisão interna).
  assert.doesNotMatch(dialogo, /taskStatusToVideo|atualizacaoDeEtapa/);
  assert.doesNotMatch(ler('src/hooks/useEnvioDeVideoDaTarefa.ts'), /EscolherTarefa|tarefaDoUpload/);
});

// ── migrations ──────────────────────────────────────────────────────────────────────────────────────
test('atendimento_com_cliente no repositório = a de 2026093340 com os dois textos novos', () => {
  const funcao = sql => sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.atendimento_com_cliente()'),
    sql.indexOf('END; $$;', sql.indexOf('CREATE OR REPLACE FUNCTION public.atendimento_com_cliente()')) + 8);
  const nova = ler('supabase/migrations/2027010402_atendimento_com_cliente_repo.sql');
  const esperada = funcao(ler('supabase/migrations/2026093340_automacoes.sql'))
    .replace("'Vídeo foi para o cliente 🎬'", "'Vídeo liberado, falta enviar 🎬'")
    .replace("' está com o cliente.'", "' foi liberado na revisão. Falta enviar o link ao cliente.'");
  assert.equal(funcao(nova), esperada);
  assert.doesNotMatch(nova, /CREATE TRIGGER|DROP TRIGGER/);
});

test('o aviso do gatilho está no catálogo de notificações', async () => {
  const { NOTIFICATION_EVENTS } = await import('../../src/lib/notifications/events.ts');
  assert.equal(NOTIFICATION_EVENTS.VIDEO_FREELA_SEM_ACESSO.key, 'video_freela_sem_acesso');
  assert.equal(NOTIFICATION_EVENTS.VIDEO_FREELA_SEM_ACESSO.category, 'producao');
  const sql = ler('supabase/migrations/2027010401_revisor_fixo_ciclo_por_uploader_id.sql');
  assert.match(sql, /'video_freela_sem_acesso', 'producao', 'high'/);
  assert.match(sql, /automacao_ativa\('recusado_volta_pro_editor'\)/);
  assert.match(sql, /EXCEPTION WHEN OTHERS THEN\s*RAISE WARNING/);
  assert.doesNotMatch(sql, /ILIKE|INSERT INTO freela_acessos|UPDATE freela_acessos/i);
});

test('segredo do transcode: vem do Vault, sem valor nenhum e sem ler o código da função', () => {
  const sql = ler('supabase/migrations/2027010403_transcode_secret_vault.sql');
  assert.match(sql, /CREATE OR REPLACE FUNCTION private\.transcode_worker_secret\(\)[\s\S]*SECURITY DEFINER\s*SET search_path = ''/);
  assert.match(sql, /REVOKE ALL ON FUNCTION private\.transcode_worker_secret\(\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /name = 'transcode_worker_secret'/);
  assert.equal(sql.match(/'x-transcode-secret', v_segredo\)/g)?.length, 2);
  assert.equal(sql.match(/timeout_milliseconds := 30000/g)?.length, 2);
  assert.equal(sql.match(/v_segredo := private\.transcode_worker_secret\(\)/g)?.length, 2);
  assert.doesNotMatch(sql, /x-transcode-secret'\s*,\s*'/);
  assert.doesNotMatch(sql, /prosrc|create_secret|update_secret|<SEGREDO>/);
  assert.doesNotMatch(sql, /drive_webhook_secret\(\)/);
});
