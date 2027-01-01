-- supabase/tests/test_revisor_fila.sql
-- Fila de revisão, aviso ao bot, cron de reserva, alerta e acesso do papel 'revisor'.
--
-- SÓ EM BANCO LOCAL DESCARTÁVEL, NUNCA EM PRODUÇÃO. Pré-requisito: 2027010410, 2027010411 e 2027010412 aplicadas e
-- o Vault sem os segredos revisor_webhook_url/revisor_webhook_key (o teste cria valores falsos e desfaz).
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): nenhum dado fica e nenhum pedido do pg_net
-- chega a sair. Nenhum valor de segredo é impresso.
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_revisor_fila.sql
-- Qualquer problema interrompe com "FALHOU: ...". Com sucesso mostra "TODOS OS TESTES PASSARAM".

BEGIN;

-- ============================================================================
-- FERRAMENTAS
-- ============================================================================
CREATE FUNCTION pg_temp.confere(p_ok boolean, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_rotulo; END IF;
END $$;

-- O comando tem de ser negado (42501: RLS, falta de permissão ou 'sem_permissao').
CREATE FUNCTION pg_temp.deve_negar(p_sql text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION
    WHEN insufficient_privilege THEN RETURN;
    WHEN OTHERS THEN RAISE EXCEPTION 'FALHOU: % (erro inesperado % %)', p_rotulo, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FALHOU: % (deveria ser negado e passou)', p_rotulo;
END $$;

-- UPDATE/DELETE barrado por RLS não dá erro: simplesmente não alcança linha nenhuma.
CREATE FUNCTION pg_temp.linhas(p_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Simula quem está logado (NULL = visitante).
CREATE FUNCTION pg_temp.logar(p_auth uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_auth IS NULL THEN json_build_object('role', 'anon')
         ELSE json_build_object('sub', p_auth, 'role', 'authenticated') END::text, true);
END $$;

-- Insere uma versão e devolve o id. O nome-base define o grupo (trg_autolink_video_to_task).
CREATE FUNCTION pg_temp.video(p_nome text, p_status text DEFAULT 'EM_REVISAO_INTERNA') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.video_versions (project_id, versao, file_name, drive_file_id, status)
  VALUES ('00000000-0000-4000-a000-000000000101', 1, p_nome, 'drive-' || gen_random_uuid(), p_status)
  RETURNING id INTO v;
  RETURN v;
END $$;

CREATE FUNCTION pg_temp.fila(p_video uuid) RETURNS public.video_revisoes LANGUAGE sql AS $$
  SELECT * FROM public.video_revisoes WHERE video_version_id = p_video;
$$;

CREATE FUNCTION pg_temp.avisos_enfileirados() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM net.http_request_queue WHERE url = 'https://bot.teste.invalid/webhook';
$$;

CREATE FUNCTION pg_temp.alertas() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.notifications WHERE event_type = 'revisor_bot_sem_resposta';
$$;

-- ============================================================================
-- DADOS DE TESTE (todos fictícios)
-- ============================================================================
SELECT pg_temp.confere(
  (SELECT count(*) FROM vault.secrets WHERE name IN ('revisor_webhook_url', 'revisor_webhook_key')) = 0,
  'o banco de teste não pode ter os segredos do revisor no Vault');

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-a000-0000000000a1', 'admin@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000b1', 'bot@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000c1', 'time@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000d1', 'gestao@teste.invalid');

INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status, custom_permissions) VALUES
  ('00000000-0000-4000-a000-0000000000a2', '00000000-0000-4000-a000-0000000000a1', 'Admin Teste', 'admin@teste.invalid', 'admin', 'ativo', NULL),
  -- custom_permissions de propósito: nem assim o bot pode ganhar acesso.
  ('00000000-0000-4000-a000-0000000000b2', '00000000-0000-4000-a000-0000000000b1', 'Bot Teste', 'bot@teste.invalid', 'revisor', 'ativo',
   '{"financeiro_admin": true, "portfolio": true, "fechar_agenda": true, "cronograma_editar": true}'),
  ('00000000-0000-4000-a000-0000000000c2', '00000000-0000-4000-a000-0000000000c1', 'Time Teste', 'time@teste.invalid', 'time', 'ativo', NULL),
  ('00000000-0000-4000-a000-0000000000d2', '00000000-0000-4000-a000-0000000000d1', 'Gestao Teste', 'gestao@teste.invalid', 'producao', 'ativo', NULL);

-- Os dois destinatários fixos do alerta.
INSERT INTO public.app_users (id, full_name, email, role, status) VALUES
  ('2e3f0aee-8922-4086-b343-ad5ff09fd6f6', 'Destinatario Um', 'destino1@teste.invalid', 'admin', 'ativo'),
  ('da0e22e8-d70a-4346-95f7-79a51cd7472f', 'Destinatario Dois', 'destino2@teste.invalid', 'admin', 'ativo')
ON CONFLICT (id) DO UPDATE SET status = 'ativo';

INSERT INTO public.clients (id, name) VALUES ('00000000-0000-4000-a000-000000000100', 'Cliente Teste');
INSERT INTO public.budgets (client_id, code, project_name, category) VALUES
  ('00000000-0000-4000-a000-000000000100', 'TESTE-REV-1', 'Orcamento Teste', (SELECT (enum_range(NULL::public.budget_category))[1]));
INSERT INTO public.projects (id, name) VALUES ('00000000-0000-4000-a000-000000000101', 'Projeto Teste');

CREATE TEMP TABLE v (nome text PRIMARY KEY, id uuid);
GRANT ALL ON v TO anon, authenticated, service_role;

-- ============================================================================
-- 1) FILA E CANCELAMENTO (sem segredos no Vault)
-- ============================================================================
INSERT INTO v VALUES ('a1', pg_temp.video('alfa_v01.mp4'));
SELECT pg_temp.confere(
  (SELECT (pg_temp.fila(id)).situacao = 'pendente' AND (pg_temp.fila(id)).tentativas = 0
      AND (pg_temp.fila(id)).avisado_em IS NULL FROM v WHERE nome = 'a1'),
  'upload em revisão interna cria linha pendente; sem segredo não soma tentativa');
SELECT pg_temp.confere(pg_temp.avisos_enfileirados() = 0, 'sem segredo, nada é enviado');

INSERT INTO v VALUES ('fora', pg_temp.video('beta_v01.mp4', 'EM_REVISAO_CLIENTE'));
SELECT pg_temp.confere(
  NOT EXISTS (SELECT 1 FROM public.video_revisoes r JOIN v ON v.id = r.video_version_id WHERE v.nome = 'fora'),
  'upload em outro status não cria linha');

INSERT INTO v VALUES ('a2', pg_temp.video('alfa_v02.mp4'));
SELECT pg_temp.confere(
  (SELECT a.group_id = b.group_id AND b.versao = 2 FROM public.video_versions a, public.video_versions b
    WHERE a.id = (SELECT id FROM v WHERE nome = 'a1') AND b.id = (SELECT id FROM v WHERE nome = 'a2')),
  'a V2 entrou no grupo da V1');
SELECT pg_temp.confere(
  (SELECT (pg_temp.fila(id)).situacao = 'cancelado' AND (pg_temp.fila(id)).concluido_em IS NOT NULL FROM v WHERE nome = 'a1'),
  'V2 cancela a revisão pendente da V1');

UPDATE public.video_revisoes SET situacao = 'em_analise' WHERE video_version_id = (SELECT id FROM v WHERE nome = 'a2');
INSERT INTO v VALUES ('a3', pg_temp.video('alfa_v03.mp4'));
SELECT pg_temp.confere((SELECT (pg_temp.fila(id)).situacao = 'cancelado' FROM v WHERE nome = 'a2'), 'V3 cancela a revisão em análise da V2');

UPDATE public.video_revisoes SET situacao = 'com_duvida' WHERE video_version_id = (SELECT id FROM v WHERE nome = 'a3');
INSERT INTO v VALUES ('a4', pg_temp.video('alfa_v04.mp4'));
SELECT pg_temp.confere((SELECT (pg_temp.fila(id)).situacao = 'cancelado' FROM v WHERE nome = 'a3'), 'V4 cancela a revisão com dúvida da V3');

UPDATE public.video_revisoes SET situacao = 'liberado' WHERE video_version_id = (SELECT id FROM v WHERE nome = 'a4');
INSERT INTO v VALUES ('a5', pg_temp.video('alfa_v05.mp4'));
SELECT pg_temp.confere((SELECT (pg_temp.fila(id)).situacao = 'liberado' FROM v WHERE nome = 'a4'), 'V5 não mexe na revisão liberada da V4');

UPDATE public.video_revisoes SET situacao = 'com_ajuste' WHERE video_version_id = (SELECT id FROM v WHERE nome = 'a5');
INSERT INTO v VALUES ('a6', pg_temp.video('alfa_v06.mp4', 'APROVADO'));
SELECT pg_temp.confere((SELECT (pg_temp.fila(id)).situacao = 'com_ajuste' FROM v WHERE nome = 'a5'), 'V6 não mexe na revisão com ajuste da V5');

INSERT INTO v VALUES ('g1', pg_temp.video('gama_v01.mp4'));
INSERT INTO v VALUES ('g2', pg_temp.video('gama_v02.mp4', 'APROVADO'));
SELECT pg_temp.confere((SELECT (pg_temp.fila(id)).situacao = 'cancelado' FROM v WHERE nome = 'g1'),
  'versão nova cancela a anterior mesmo sem entrar em revisão interna');

-- ============================================================================
-- 2) AVISO, CRON E ALERTA (com segredos falsos no Vault)
-- ============================================================================
UPDATE public.video_revisoes SET situacao = 'cancelado';
SELECT vault.create_secret('https://bot.teste.invalid/webhook' || E'\n', 'revisor_webhook_url') IS NOT NULL;
SELECT vault.create_secret('chave-falsa-de-teste', 'revisor_webhook_key') IS NOT NULL;

INSERT INTO v VALUES ('y', pg_temp.video('delta_v01.mp4'));
SELECT pg_temp.confere(
  (SELECT (pg_temp.fila(id)).tentativas = 1 AND (pg_temp.fila(id)).avisado_em IS NOT NULL FROM v WHERE nome = 'y'),
  'com segredos, o upload soma a primeira tentativa');
SELECT pg_temp.confere(pg_temp.avisos_enfileirados() = 1, 'um aviso enfileirado');
SELECT pg_temp.confere(
  (SELECT q.headers ->> 'Authorization' = 'Bearer chave-falsa-de-teste'
      AND q.timeout_milliseconds = 8000
      AND b.corpo ->> 'video_version_id' = v.id::text
      AND b.corpo ->> 'revisao_id' = (pg_temp.fila(v.id)).id::text
      AND b.corpo ->> 'project_id' = '00000000-0000-4000-a000-000000000101'
      AND (b.corpo ->> 'versao')::int = 1
      AND (SELECT count(*) FROM jsonb_object_keys(b.corpo)) = 4
     FROM net.http_request_queue q
     CROSS JOIN LATERAL (SELECT convert_from(q.body, 'utf8')::jsonb AS corpo) b
     JOIN v ON v.nome = 'y'
    WHERE q.url = 'https://bot.teste.invalid/webhook'),
  'o aviso leva a chave no cabeçalho e só os quatro campos combinados');

INSERT INTO v VALUES ('e', pg_temp.video('epsilon_v01.mp4'));
UPDATE public.video_revisoes SET situacao = 'em_analise', iniciado_em = now() WHERE video_version_id = (SELECT id FROM v WHERE nome = 'e');
INSERT INTO v VALUES ('c', pg_temp.video('zeta_v01.mp4'));
UPDATE public.video_revisoes SET situacao = 'cancelado' WHERE video_version_id = (SELECT id FROM v WHERE nome = 'c');
INSERT INTO v VALUES ('p', pg_temp.video('eta_v01.mp4'));
UPDATE public.video_revisoes SET iniciado_em = now() WHERE video_version_id = (SELECT id FROM v WHERE nome = 'p');
-- y, e, c, p: um aviso do upload cada.
SELECT pg_temp.confere(pg_temp.avisos_enfileirados() = 4, 'quatro avisos de upload antes do cron');

SELECT public.revisor_reenviar_avisos();
SELECT pg_temp.confere((SELECT (pg_temp.fila(id)).tentativas = 2 FROM v WHERE nome = 'y'), 'cron reenvia a pendente não iniciada');
SELECT pg_temp.confere(pg_temp.avisos_enfileirados() = 5, 'cron não reenvia em_analise, cancelado nem iniciada');

SELECT public.revisor_reenviar_avisos();
SELECT pg_temp.confere((SELECT (pg_temp.fila(id)).tentativas = 3 FROM v WHERE nome = 'y'), 'terceira tentativa');
SELECT pg_temp.confere(pg_temp.alertas() = 0, 'o alerta não sai na rodada da terceira tentativa');

SELECT public.revisor_reenviar_avisos();
SELECT pg_temp.confere(pg_temp.alertas() = 2, 'na rodada seguinte, um aviso para cada destinatário');
SELECT pg_temp.confere(
  (SELECT count(DISTINCT n.user_id) = 2
      AND bool_and(n.link = '/producao/revisoes-do-bot' AND n.category = 'producao' AND n.priority = 'high')
      AND bool_and(n.data ->> 'revisao_id' = (pg_temp.fila((SELECT id FROM v WHERE nome = 'y'))).id::text)
      AND bool_and(n.body LIKE 'delta_v01.mp4 (v1) · Projeto Teste · 3 avisos%')
     FROM public.notifications n WHERE n.event_type = 'revisor_bot_sem_resposta'),
  'conteúdo do alerta');
SELECT pg_temp.confere(
  (SELECT (pg_temp.fila(id)).alerta_enviado_em IS NOT NULL AND (pg_temp.fila(id)).tentativas = 3 FROM v WHERE nome = 'y'),
  'alerta registrado e sem quarta tentativa');

SELECT public.revisor_reenviar_avisos();
SELECT pg_temp.confere(pg_temp.alertas() = 2 AND pg_temp.avisos_enfileirados() = 6, 'o alerta não se repete');

-- Destinatário inativo não recebe.
UPDATE public.app_users SET status = 'inativo' WHERE id = 'da0e22e8-d70a-4346-95f7-79a51cd7472f';
INSERT INTO v VALUES ('z', pg_temp.video('teta_v01.mp4'));
UPDATE public.video_revisoes SET tentativas = 3 WHERE video_version_id = (SELECT id FROM v WHERE nome = 'z');
SELECT public.revisor_reenviar_avisos();
SELECT pg_temp.confere(pg_temp.alertas() = 3, 'destinatário inativo fica de fora');
UPDATE public.app_users SET status = 'ativo' WHERE id = 'da0e22e8-d70a-4346-95f7-79a51cd7472f';

-- ============================================================================
-- 3) ERRO NÃO DERRUBA O UPLOAD
-- ============================================================================
SAVEPOINT erros;
CREATE OR REPLACE FUNCTION private.revisor_webhook_url() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN RAISE EXCEPTION 'falha simulada'; END $f$;
INSERT INTO v VALUES ('f1', pg_temp.video('iota_v01.mp4'));
SELECT pg_temp.confere(
  (SELECT (pg_temp.fila(id)).situacao = 'pendente' AND (pg_temp.fila(id)).tentativas = 0 FROM v WHERE nome = 'f1'),
  'falha no envio: o vídeo entra e a linha continua na fila');
SELECT public.revisor_reenviar_avisos();
SELECT pg_temp.confere(true, 'falha no reenvio não derruba o cron');
ROLLBACK TO SAVEPOINT erros;

SAVEPOINT erros2;
ALTER TABLE public.video_revisoes ADD CONSTRAINT falha_simulada CHECK (false) NOT VALID;
INSERT INTO v VALUES ('f2', pg_temp.video('kapa_v01.mp4'));
SELECT pg_temp.confere(EXISTS (SELECT 1 FROM public.video_versions WHERE id = (SELECT id FROM v WHERE nome = 'f2')),
  'erro na fila não impede o INSERT do vídeo');
ROLLBACK TO SAVEPOINT erros2;

-- ============================================================================
-- 4) QUEM PODE O QUÊ
-- ============================================================================
SELECT pg_temp.confere(
  NOT has_function_privilege(papel, funcao, 'EXECUTE'), papel || ' não executa ' || funcao)
FROM (VALUES ('anon'), ('authenticated')) p(papel),
     (VALUES ('private.revisor_webhook_url()'), ('private.revisor_webhook_key()'), ('private.revisor_avisar_bot(uuid)'),
             ('public.revisor_reenviar_avisos()'), ('public.revisor_fila_novo_video()')) f(funcao);
SELECT pg_temp.confere(NOT has_table_privilege('anon', 'public.video_revisoes', 'SELECT, INSERT, UPDATE, DELETE'), 'anon sem acesso à fila');

SET LOCAL ROLE anon;
SELECT pg_temp.logar(NULL);
SELECT pg_temp.deve_negar('SELECT 1 FROM public.video_revisoes', 'anon não lê a fila');
RESET ROLE;

-- Equipe (time): lê, não escreve.
SET LOCAL ROLE authenticated;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000c1');
SELECT pg_temp.confere((SELECT count(*) FROM public.video_revisoes) > 0, 'time lê a fila');
SELECT pg_temp.confere(pg_temp.linhas('UPDATE public.video_revisoes SET observacao = ''x''') = 0, 'time não altera a fila');
SELECT pg_temp.deve_negar(
  format('INSERT INTO public.video_revisoes (video_version_id) VALUES (%L)', (SELECT id FROM v WHERE nome = 'fora')),
  'time não insere na fila');
SELECT pg_temp.deve_negar('DELETE FROM public.video_revisoes', 'time não apaga da fila');
SELECT pg_temp.confere(NOT EXISTS (SELECT 1 FROM public.app_users WHERE role::text = 'revisor'), 'o bot não aparece para a equipe');
RESET ROLE;

-- Admin: escreve, mas não apaga.
SET LOCAL ROLE authenticated;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000a1');
SELECT pg_temp.confere(
  pg_temp.linhas(format('UPDATE public.video_revisoes SET observacao = ''nota'' WHERE video_version_id = %L',
    (SELECT id FROM v WHERE nome = 'y'))) = 1, 'admin altera a fila');
SELECT pg_temp.confere(
  pg_temp.linhas(format('INSERT INTO public.video_revisoes (video_version_id) VALUES (%L)',
    (SELECT id FROM v WHERE nome = 'fora'))) = 1, 'admin insere na fila');
SELECT pg_temp.deve_negar('DELETE FROM public.video_revisoes', 'nem admin apaga pela API');
SELECT pg_temp.confere((SELECT count(*) FROM public.app_users WHERE role::text = 'revisor') = 1, 'o admin vê o cadastro do bot');
RESET ROLE;

-- Gestão (não admin) também não vê o bot nem escreve na fila.
SET LOCAL ROLE authenticated;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000d1');
SELECT pg_temp.confere(NOT EXISTS (SELECT 1 FROM public.app_users WHERE role::text = 'revisor'), 'o bot não aparece para a gestão');
SELECT pg_temp.confere(pg_temp.linhas('UPDATE public.video_revisoes SET observacao = ''x''') = 0, 'gestão não altera a fila');
RESET ROLE;

-- O admin desativa o bot sem SQL (é o botão da tela Equipe) e o acesso dele cai.
SET LOCAL ROLE authenticated;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000a1');
SELECT pg_temp.confere(
  pg_temp.linhas('UPDATE public.app_users SET status = ''inativo'' WHERE id = ''00000000-0000-4000-a000-0000000000b2''') = 1,
  'admin desativa o bot');
RESET ROLE;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000b1');
SELECT pg_temp.confere(NOT public.eh_bot_revisor() AND NOT public.is_equipe_interna(), 'bot desativado não é reconhecido');
SET LOCAL ROLE authenticated;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000a1');
SELECT pg_temp.confere(
  pg_temp.linhas('UPDATE public.app_users SET status = ''ativo'' WHERE id = ''00000000-0000-4000-a000-0000000000b2''') = 1,
  'admin reativa o bot');
RESET ROLE;

-- Bot: nada de equipe.
SET LOCAL ROLE authenticated;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000b1');
SELECT pg_temp.confere(public.eh_bot_revisor(), 'eh_bot_revisor reconhece o bot');
SELECT pg_temp.confere(NOT public.is_equipe_interna() AND NOT public.is_team(), 'o bot não é equipe interna');
SELECT pg_temp.confere(public.is_cadastro_sem_acesso(), 'o bot cai na barreira de cadastro sem acesso');
SELECT pg_temp.confere(
  NOT public.pode_ver_financeiro() AND NOT public.pode_portfolio() AND NOT public.pode_fechar_agenda()
  AND NOT public.pode_editar_cronograma() AND NOT public.tem_acesso_socios_todo(),
  'custom_permissions não abre nada ao bot');
SELECT pg_temp.confere((SELECT count(*) FROM public.budgets) = 0, 'o bot não lê budgets');
SELECT pg_temp.confere((SELECT count(*) FROM public.clients) = 0, 'o bot não lê clients');
SELECT pg_temp.confere((SELECT count(*) FROM public.video_versions) = 0, 'o bot não lê video_versions direto');
SELECT pg_temp.confere((SELECT count(*) FROM public.review_links) = 0, 'o bot não lê review_links');
SELECT pg_temp.confere(pg_temp.linhas('UPDATE public.video_versions SET status = ''APROVADO''') = 0, 'o bot não altera video_versions direto');
SELECT pg_temp.confere((SELECT count(*) FROM public.app_users) = 1, 'o bot só lê o próprio cadastro');
SELECT pg_temp.deve_negar(
  'UPDATE public.app_users SET role = ''admin'' WHERE auth_user_id = auth.uid()', 'o bot não muda o próprio papel');
SELECT pg_temp.deve_negar(
  'UPDATE public.app_users SET revisor_fixo = true WHERE auth_user_id = auth.uid()', 'o bot não vira revisor fixo');
SELECT pg_temp.deve_negar(
  format('INSERT INTO public.review_comments (video_version_id, author_name, is_team, body) VALUES (%L, ''x'', true, ''x'')',
    (SELECT id FROM v WHERE nome = 'y')), 'o bot não comenta direto');
SELECT pg_temp.deve_negar('SELECT public.sincronizar_status_tarefa(gen_random_uuid())', 'o bot não chama funções de equipe');
-- A fila não tem política para o bot: ele não lê, não insere, não altera (nem com UPDATE sem WHERE) e não apaga.
-- Quem escreve em nome dele é a revisor-api, com a service_role.
SELECT pg_temp.confere((SELECT count(*) FROM public.video_revisoes) = 0, 'o bot não lê a fila direto');
SELECT pg_temp.confere(pg_temp.linhas('UPDATE public.video_revisoes SET situacao = ''liberado''') = 0, 'o bot não altera a situação direto');
SELECT pg_temp.confere(pg_temp.linhas('UPDATE public.video_revisoes SET observacao = ''x''') = 0, 'o bot não altera a fila direto');
SELECT pg_temp.deve_negar(
  format('INSERT INTO public.video_revisoes (video_version_id) VALUES (%L)', (SELECT id FROM v WHERE nome = 'a6')),
  'o bot não insere na fila');
SELECT pg_temp.deve_negar('DELETE FROM public.video_revisoes', 'o bot não apaga da fila');
RESET ROLE;

-- A revisor-api escreve com a service_role.
SET LOCAL ROLE service_role;
SELECT pg_temp.confere(
  pg_temp.linhas(format('UPDATE public.video_revisoes SET observacao = ''pela api'' WHERE video_version_id = %L',
    (SELECT id FROM v WHERE nome = 'y'))) = 1, 'a service_role altera a fila');
RESET ROLE;

-- A equipe continua como antes.
SET LOCAL ROLE authenticated;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000c1');
SELECT pg_temp.confere(public.is_equipe_interna() AND public.is_team(), 'time continua equipe interna');
SELECT pg_temp.confere((SELECT count(*) FROM public.budgets) > 0, 'time continua lendo budgets');
SELECT pg_temp.confere((SELECT count(*) FROM public.video_versions) > 0, 'time continua lendo video_versions');
RESET ROLE;

-- Plugin: o bot não autoriza código.
SELECT pg_temp.confere(
  public.plugin_auth_autorizar('qualquer', '00000000-0000-4000-a000-0000000000b1') ->> 'error' = 'sem_permissao',
  'o bot não autoriza o plugin');

SELECT 'TODOS OS TESTES PASSARAM' AS resultado;

ROLLBACK;
