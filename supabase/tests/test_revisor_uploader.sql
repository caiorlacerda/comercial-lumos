-- supabase/tests/test_revisor_uploader.sql
-- Teste das migrations 2027010400 a 2027010403:
--   (A) a tarefa volta para quem enviou (pelo id e, sem id, pelo nome sem " (freela)"), nunca por trecho do nome;
--   (B) nome repetido não reatribui; freela sem acesso não recebe a tarefa e quem cuida do projeto é avisado;
--   (C) interruptor desligado não mexe; erro dentro da função não impede o UPDATE do vídeo;
--   (D) backfill de uploaded_by_user_id;
--   (E) aviso "Vídeo liberado, falta enviar";
--   (F) segredo do transcode lido do Vault (sem segredo: o upload passa e o worker não é chamado).
--
-- SÓ EM BANCO DESCARTÁVEL. Roda inteiro numa transação e desfaz tudo no fim (ROLLBACK).
-- Dados fictícios. Pré-requisito: as quatro migrations aplicadas. Rodar com psql (usa \ir), como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_revisor_uploader.sql
-- Qualquer problema interrompe com "FALHOU: ...". O fim com sucesso mostra "TODOS OS TESTES PASSARAM".

BEGIN;

CREATE FUNCTION pg_temp.confere(p_ok boolean, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_rotulo; END IF;
END $$;

CREATE FUNCTION pg_temp.igual(p_real text, p_esperado text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_real IS DISTINCT FROM p_esperado THEN
    RAISE EXCEPTION 'FALHOU: % (esperado %, veio %)', p_rotulo, quote_nullable(p_esperado), quote_nullable(p_real);
  END IF;
END $$;

-- Sem pg_net neste banco: um dublê que só registra a chamada.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    CREATE SCHEMA IF NOT EXISTS net;
    CREATE TABLE net.http_request_queue (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb);
    CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}',
                                  headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
    RETURNS bigint LANGUAGE sql AS
      'INSERT INTO net.http_request_queue (url, headers, body) VALUES ($1, $4, $2) RETURNING id';
  END IF;
END $$;

-- ============================================================================
-- DADOS DE TESTE
-- ============================================================================
CREATE FUNCTION pg_temp.u(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-4000-8000-' || lpad(p, 12, '0'))::uuid $$;

INSERT INTO public.app_users (id, full_name, email, role, status) VALUES
  (pg_temp.u('1'), 'TESTE Admin',        'admin.rev@teste.invalid',   'admin', 'ativo'),
  (pg_temp.u('2'), 'TESTE Atendimento',  'atende.rev@teste.invalid',  'time',  'ativo'),
  (pg_temp.u('3'), 'Zeca Modelo Prado',  'zeca.rev@teste.invalid',    'freela','ativo'),
  (pg_temp.u('4'), 'Bruno',              'bruno.rev@teste.invalid',   'freela','ativo'),
  (pg_temp.u('5'), 'Carlos Bruno',       'carlos.rev@teste.invalid',  'time',  'ativo'),
  (pg_temp.u('6'), 'Dora Repetida',      'dora1.rev@teste.invalid',   'time',  'ativo'),
  (pg_temp.u('7'), 'Dora Repetida',      'dora2.rev@teste.invalid',   'time',  'ativo'),
  (pg_temp.u('8'), 'Elias Antigo',       'elias.rev@teste.invalid',   'time',  'inativo'),
  (pg_temp.u('9'), 'Fabio Sem Acesso',   'fabio.rev@teste.invalid',   'freela','ativo');

INSERT INTO public.projects (id, name) VALUES
  (pg_temp.u('100'), 'TESTE Projeto Sem Atendimento'),
  (pg_temp.u('200'), 'TESTE Projeto Com Atendimento');

INSERT INTO public.project_members (project_id, user_id, e_atendimento) VALUES
  (pg_temp.u('200'), pg_temp.u('2'), true);

-- Zeca e Bruno enxergam o projeto 100 inteiro; Fabio não enxerga nada (ainda).
INSERT INTO public.freela_acessos (app_user_id, project_id, task_id, ver_videos, ver_tarefas) VALUES
  (pg_temp.u('3'), pg_temp.u('100'), NULL, true, true),
  (pg_temp.u('4'), pg_temp.u('100'), NULL, true, true);

-- Uma tarefa com um vídeo em revisão interna.
CREATE FUNCTION pg_temp.cenario(p_n int, p_projeto text, p_nome text, p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.project_tasks (id, project_id, titulo) VALUES (pg_temp.u((1000 + p_n)::text), pg_temp.u(p_projeto), 'Tarefa ' || p_n);
  INSERT INTO public.video_versions (id, project_id, task_id, versao, file_name, drive_file_id, status, uploaded_by, uploaded_by_user_id)
  VALUES (pg_temp.u((2000 + p_n)::text), pg_temp.u(p_projeto), pg_temp.u((1000 + p_n)::text), 1,
          'cenario-' || p_n || '.mp4', 'drive-teste-' || p_n, 'EM_REVISAO_INTERNA', p_nome, p_id);
END $$;

CREATE FUNCTION pg_temp.mover(p_n int, p_status text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.video_versions SET status = p_status WHERE id = pg_temp.u((2000 + p_n)::text);
  PERFORM pg_temp.igual((SELECT status FROM public.video_versions WHERE id = pg_temp.u((2000 + p_n)::text)), p_status,
                        'o status do vídeo do cenário ' || p_n || ' mudou');
END $$;

-- Responsável da tarefa (nome), ou '-'.
CREATE FUNCTION pg_temp.resp(p_n int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((SELECT a.email FROM public.app_users a WHERE a.id = t.responsavel_id), '-')
  FROM public.project_tasks t WHERE t.id = pg_temp.u((1000 + p_n)::text) $$;

CREATE FUNCTION pg_temp.avisos(p_n int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(a.email, ',' ORDER BY a.email), '-')
  FROM public.notifications n JOIN public.app_users a ON a.id = n.user_id
  WHERE n.event_type = 'video_freela_sem_acesso' AND n.data->>'video_version_id' = pg_temp.u((2000 + p_n)::text)::text
    AND a.email LIKE '%.rev@teste.invalid' $$;

-- ============================================================================
-- (A) volta para quem enviou
-- ============================================================================
SELECT pg_temp.cenario(1, '100', 'Zeca Modelo Prado (freela)', pg_temp.u('3'));
SELECT pg_temp.mover(1, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(1), 'zeca.rev@teste.invalid', 'freela pelo id');

SELECT pg_temp.cenario(2, '100', 'Zeca Modelo Prado (freela)', NULL);
SELECT pg_temp.mover(2, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(2), 'zeca.rev@teste.invalid', 'freela pelo nome sem o sufixo');

SELECT pg_temp.cenario(3, '100', '  ZECA MODELO PRADO (Freela) ', NULL);
SELECT pg_temp.mover(3, 'ALTERACOES_CLIENTE');
SELECT pg_temp.igual(pg_temp.resp(3), 'zeca.rev@teste.invalid', 'maiúsculas e espaços, volta do cliente');

SELECT pg_temp.cenario(4, '100', 'Bruno (freela)', NULL);
SELECT pg_temp.mover(4, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(4), 'bruno.rev@teste.invalid', 'Bruno não vira Carlos Bruno');

SELECT pg_temp.cenario(5, '100', 'Carlos', NULL);
SELECT pg_temp.mover(5, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(5), '-', 'trecho do nome não casa');

SELECT pg_temp.cenario(6, '100', 'Bruno (freela)', pg_temp.u('5'));
SELECT pg_temp.mover(6, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(6), 'carlos.rev@teste.invalid', 'o id vale mais que o nome');

SELECT pg_temp.cenario(7, '100', 'Carlos Bruno', pg_temp.u('8'));
SELECT pg_temp.mover(7, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(7), 'carlos.rev@teste.invalid', 'id de cadastro inativo: cai no nome');

-- ============================================================================
-- (B) nome repetido e freela sem acesso
-- ============================================================================
SELECT pg_temp.cenario(8, '100', 'Dora Repetida', NULL);
SELECT pg_temp.mover(8, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(8), '-', 'dois cadastros ativos com o mesmo nome não reatribuem');

SELECT pg_temp.cenario(9, '100', 'Fabio Sem Acesso (freela)', pg_temp.u('9'));
SELECT pg_temp.mover(9, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(9), '-', 'freela sem acesso não recebe a tarefa');
SELECT pg_temp.confere(pg_temp.avisos(9) LIKE '%admin.rev@teste.invalid%' AND pg_temp.avisos(9) NOT LIKE '%atende%'
                       AND pg_temp.avisos(9) NOT LIKE '%fabio%', 'sem atendimento no projeto, avisa os admins');
SELECT pg_temp.confere(EXISTS (
  SELECT 1 FROM public.notifications
  WHERE event_type = 'video_freela_sem_acesso' AND user_id = pg_temp.u('1') AND priority = 'high' AND category = 'producao'
    AND title = 'Vídeo voltou para ajuste, freela sem acesso à tarefa'
    AND body LIKE 'cenario-9.mp4 (v1) · Tarefa 9: Fabio Sem Acesso %'
    AND link = '/producao/projetos?projectId=' || pg_temp.u('100') || '&taskId=' || pg_temp.u('1009')),
  'texto e link do aviso');
SELECT pg_temp.confere((SELECT count(*) FROM public.freela_acessos WHERE app_user_id = pg_temp.u('9')) = 0, 'nenhum acesso criado');

SELECT pg_temp.mover(9, 'EM_REVISAO_INTERNA');
SELECT pg_temp.mover(9, 'ALTERACOES_INTERNAS');
SELECT pg_temp.confere((SELECT count(*) FROM public.notifications WHERE event_type = 'video_freela_sem_acesso'
                        AND user_id = pg_temp.u('1') AND data->>'video_version_id' = pg_temp.u('2009')::text) = 1,
                       'não repete o aviso da mesma versão');

-- Projeto com atendimento: só o atendimento é avisado.
SELECT pg_temp.cenario(10, '200', 'Zeca Modelo Prado (freela)', pg_temp.u('3'));
SELECT pg_temp.mover(10, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(10), '-', 'acesso a outro projeto não vale');
SELECT pg_temp.igual(pg_temp.avisos(10), 'atende.rev@teste.invalid', 'avisa o atendimento do projeto');

-- Acesso só pela tarefa; depois sem ver tarefas, vencido e desligado.
SELECT pg_temp.cenario(11, '100', NULL, pg_temp.u('9'));
INSERT INTO public.freela_acessos (app_user_id, project_id, task_id, ver_videos, ver_tarefas)
  VALUES (pg_temp.u('9'), pg_temp.u('100'), pg_temp.u('1011'), true, true);
SELECT pg_temp.mover(11, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(11), 'fabio.rev@teste.invalid', 'acesso só à tarefa basta (mesmo sem nome no vídeo)');

SELECT pg_temp.cenario(12, '100', 'Fabio Sem Acesso (freela)', NULL);
SELECT pg_temp.mover(12, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(12), '-', 'acesso a outra tarefa não vale');
INSERT INTO public.freela_acessos (app_user_id, project_id, task_id, ver_videos, ver_tarefas)
  VALUES (pg_temp.u('9'), pg_temp.u('100'), pg_temp.u('1012'), true, false);
SELECT pg_temp.mover(12, 'EM_REVISAO_INTERNA');
SELECT pg_temp.mover(12, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(12), '-', 'sem ver_tarefas não vale');
UPDATE public.freela_acessos SET ver_tarefas = true, valido_ate = now() - interval '1 day' WHERE task_id = pg_temp.u('1012');
SELECT pg_temp.mover(12, 'EM_REVISAO_INTERNA');
SELECT pg_temp.mover(12, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(12), '-', 'acesso vencido não vale');
UPDATE public.freela_acessos SET valido_ate = NULL, ativo = false WHERE task_id = pg_temp.u('1012');
SELECT pg_temp.mover(12, 'EM_REVISAO_INTERNA');
SELECT pg_temp.mover(12, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(12), '-', 'acesso desligado não vale');

-- ============================================================================
-- (C) interruptor e erros
-- ============================================================================
INSERT INTO public.automacoes (chave, ativa) VALUES ('recusado_volta_pro_editor', false)
  ON CONFLICT (chave) DO UPDATE SET ativa = false;
SELECT pg_temp.cenario(13, '100', 'Zeca Modelo Prado (freela)', pg_temp.u('3'));
SELECT pg_temp.cenario(14, '100', 'Fabio Sem Acesso (freela)', pg_temp.u('9'));
SELECT pg_temp.mover(13, 'ALTERACOES_INTERNAS');
SELECT pg_temp.mover(14, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(13) || pg_temp.avisos(14), '--', 'interruptor desligado: não reatribui nem avisa');
UPDATE public.automacoes SET ativa = true WHERE chave = 'recusado_volta_pro_editor';

CREATE FUNCTION pg_temp.explode() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'falha de teste'; END $$;
CREATE TRIGGER zz_teste_explode BEFORE UPDATE OF responsavel_id ON public.project_tasks
  FOR EACH ROW EXECUTE FUNCTION pg_temp.explode();
SELECT pg_temp.cenario(15, '100', 'Zeca Modelo Prado (freela)', pg_temp.u('3'));
SELECT pg_temp.mover(15, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.resp(15), '-', 'erro ao reatribuir: vídeo muda, tarefa fica');
DROP TRIGGER zz_teste_explode ON public.project_tasks;

ALTER TABLE public.notifications ADD CONSTRAINT zz_teste_falha CHECK (event_type <> 'video_freela_sem_acesso') NOT VALID;
SELECT pg_temp.cenario(16, '100', 'Fabio Sem Acesso (freela)', pg_temp.u('9'));
SELECT pg_temp.mover(16, 'ALTERACOES_INTERNAS');
SELECT pg_temp.igual(pg_temp.avisos(16), '-', 'erro no aviso: o UPDATE do vídeo passa mesmo assim');
ALTER TABLE public.notifications DROP CONSTRAINT zz_teste_falha;

-- ============================================================================
-- (D) backfill (roda a própria migration sobre linhas de teste)
-- ============================================================================
SELECT pg_temp.cenario(20, '100', 'Zeca Modelo Prado (freela)', NULL);
SELECT pg_temp.cenario(21, '100', 'Carlos Bruno', NULL);
SELECT pg_temp.cenario(22, '100', 'carlos.rev@teste.invalid', NULL);
SELECT pg_temp.cenario(23, '100', 'Dora Repetida', NULL);
SELECT pg_temp.cenario(24, '100', 'Carlos', NULL);
SELECT pg_temp.cenario(25, '100', 'carlos bruno', NULL);
SELECT pg_temp.cenario(26, '100', 'Elias Antigo', NULL);
SELECT pg_temp.cenario(27, '100', 'Carlos Bruno', pg_temp.u('1'));

\ir ../migrations/2027010400_video_uploaded_by_user_id.sql

CREATE FUNCTION pg_temp.quem(p_n int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(a.email, '-') FROM public.video_versions v LEFT JOIN public.app_users a ON a.id = v.uploaded_by_user_id
  WHERE v.id = pg_temp.u((2000 + p_n)::text) $$;
SELECT pg_temp.igual(pg_temp.quem(20), 'zeca.rev@teste.invalid', 'backfill: nome com (freela)');
SELECT pg_temp.igual(pg_temp.quem(21), 'carlos.rev@teste.invalid', 'backfill: nome');
SELECT pg_temp.igual(pg_temp.quem(22), 'carlos.rev@teste.invalid', 'backfill: e-mail');
SELECT pg_temp.igual(pg_temp.quem(23), '-', 'backfill: nome repetido fica vazio');
SELECT pg_temp.igual(pg_temp.quem(24), '-', 'backfill: trecho do nome não casa');
SELECT pg_temp.igual(pg_temp.quem(25), '-', 'backfill: comparação exata');
SELECT pg_temp.igual(pg_temp.quem(26), '-', 'backfill: cadastro inativo não conta');
SELECT pg_temp.igual(pg_temp.quem(27), 'admin.rev@teste.invalid', 'backfill: não sobrescreve');
SELECT pg_temp.igual((SELECT uploaded_by FROM public.video_versions WHERE id = pg_temp.u('2020')),
                     'Zeca Modelo Prado (freela)', 'o texto de uploaded_by não muda');

-- ============================================================================
-- (E) aviso ao atendimento
-- ============================================================================
SELECT pg_temp.cenario(30, '200', 'Carlos Bruno', NULL);
SELECT pg_temp.mover(30, 'EM_REVISAO_CLIENTE');
SELECT pg_temp.confere(EXISTS (
  SELECT 1 FROM public.notifications
  WHERE user_id = pg_temp.u('2') AND event_type = 'video_com_cliente' AND title = 'Vídeo liberado, falta enviar 🎬'
    AND body = 'cenario-30.mp4 de TESTE Projeto Com Atendimento · Tarefa 30 foi liberado na revisão. Falta enviar o link ao cliente.'),
  'texto novo do aviso de vídeo liberado');

-- ============================================================================
-- (F) segredo do transcode
-- ============================================================================
CREATE FUNCTION pg_temp.mov(p_n int) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.video_versions (id, project_id, versao, file_name, drive_file_id, status)
  VALUES (pg_temp.u((3000 + p_n)::text), pg_temp.u('100'), 1, 'transcode-' || p_n || '.mov', 'drive-mov-' || p_n, 'EM_REVISAO_INTERNA') $$;
CREATE FUNCTION pg_temp.chamadas() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM net.http_request_queue WHERE url LIKE '%/transcode' $$;

DELETE FROM vault.secrets WHERE name = 'transcode_worker_secret';
SELECT pg_temp.mov(1);
SELECT pg_temp.igual((SELECT transcode_status FROM public.video_versions WHERE id = pg_temp.u('3001')), 'pending',
                     'sem segredo: o vídeo entra e fica pendente');
SELECT pg_temp.confere(pg_temp.chamadas() = 0, 'sem segredo: o worker não é chamado');
SELECT public.retry_pending_transcode();
SELECT pg_temp.confere(pg_temp.chamadas() = 0, 'sem segredo: o reenvio também não chama');

SELECT vault.create_secret('valor-ficticio-so-do-teste', 'transcode_worker_secret');
SELECT pg_temp.mov(2);
SELECT pg_temp.confere(pg_temp.chamadas() = 1, 'com segredo: uma chamada por vídeo');
SELECT pg_temp.confere((SELECT headers->>'x-transcode-secret' FROM net.http_request_queue WHERE url LIKE '%/transcode'
                        ORDER BY id DESC LIMIT 1) = 'valor-ficticio-so-do-teste', 'o header leva o valor do Vault');
SELECT public.retry_pending_transcode();
SELECT pg_temp.confere(pg_temp.chamadas() >= 3, 'o reenvio chama os pendentes');

SELECT pg_temp.confere(NOT EXISTS (
  SELECT 1 FROM (VALUES ('anon'), ('authenticated')) r(papel)
  WHERE has_function_privilege(r.papel, 'private.transcode_worker_secret()', 'EXECUTE')
     OR has_function_privilege(r.papel, 'public.retry_pending_transcode()', 'EXECUTE')
     OR has_schema_privilege(r.papel, 'private', 'USAGE')),
  'anon e authenticated não alcançam o segredo nem o reenvio');

SELECT 'TODOS OS TESTES PASSARAM' AS resultado;

ROLLBACK;
