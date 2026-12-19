-- supabase/tests/test_revisao_email_visitante.sql
-- Teste do e-mail do visitante na revisão pública (review_identify) e da coluna nova em "quem acessou" (só admin).
-- Espelha scripts/testes/validarEmailVisitante.test.mjs.
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum. Todas as conferências
-- filtram pelo link/projeto criados AQUI, nunca assumem banco vazio.
-- Pré-requisito: 2026121001_freela_rls_fundacao.sql, 2026092000_pipeline_etapas.sql, 2026121901_revisao_quem_acessou_so_admin.sql,
-- 2026121903_revisao_validar_nome_visitante.sql e 2026121904_revisao_email_visitante.sql aplicadas. Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_revisao_email_visitante.sql
-- (ou colar no SQL Editor). Qualquer problema interrompe com "FALHOU: ...".

BEGIN;

CREATE FUNCTION pg_temp.confere(p_ok boolean, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_rotulo; END IF;
END $$;

-- Simula quem está logado (NULL = visitante).
CREATE FUNCTION pg_temp.logar(p_auth uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_auth IS NULL THEN json_build_object('role', 'anon')
         ELSE json_build_object('sub', p_auth, 'role', 'authenticated') END::text, true);
END $$;

-- Chama review_identify (2 ou 3 argumentos) e devolve 'ok' ou a mensagem de erro (sem derrubar o teste).
CREATE FUNCTION pg_temp.identifica2(p_token text, p_nome text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.review_identify(p_token, p_nome);
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;

CREATE FUNCTION pg_temp.identifica3(p_token text, p_nome text, p_email text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.review_identify(p_token, p_nome, p_email);
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;

-- Quantas linhas a pessoa enxerga em review_viewers DESTE link (permissão negada conta como 0).
CREATE FUNCTION pg_temp.viewers_visiveis() RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    SELECT count(*) INTO n FROM public.review_viewers WHERE review_link_id = '00000000-0000-4000-1000-0000000000ee';
  EXCEPTION WHEN insufficient_privilege THEN RETURN 0;
  END;
  RETURN n;
END $$;

-- Chama a função do projeto: devolve quantas linhas vieram, ou -1 se foi negado (42501).
CREATE FUNCTION pg_temp.acessos_do_projeto(p_projeto uuid) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    SELECT count(*) INTO n FROM public.revisao_acessos_do_projeto(p_projeto);
  EXCEPTION WHEN insufficient_privilege THEN RETURN -1;
  END;
  RETURN n;
END $$;

-- ============================================================================
-- DADOS DE TESTE (como postgres)
-- ============================================================================
-- a1 = admin, e1 = time, f1 = freela
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-a000-0000000000a1', 'admin@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000e1', 'time@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000f1', 'freela@teste.invalid');
INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status) VALUES
  ('00000000-0000-4000-b000-0000000000a1', '00000000-0000-4000-a000-0000000000a1', 'Pessoa Admin', 'admin@teste.invalid', 'admin', 'ativo'),
  ('00000000-0000-4000-b000-0000000000e1', '00000000-0000-4000-a000-0000000000e1', 'Pessoa Time', 'time@teste.invalid', 'time', 'ativo'),
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-a000-0000000000f1', 'Freela Um', 'freela@teste.invalid', 'freela', 'ativo');

INSERT INTO public.clients (id, name) VALUES ('00000000-0000-4000-c000-0000000000ee', 'Cliente Teste Email');
INSERT INTO public.budgets (id, code, project_name, category, client_id) VALUES
  ('00000000-0000-4000-9000-0000000000ee', 'TESTE-EMAIL-A', 'Orçamento Email', 'filme', '00000000-0000-4000-c000-0000000000ee');
INSERT INTO public.projects (id, name, client_id, budget_id, production_value, status) VALUES
  ('00000000-0000-4000-d000-0000000000ee', 'Projeto Teste Email', '00000000-0000-4000-c000-0000000000ee', '00000000-0000-4000-9000-0000000000ee', 1, 'ativo');
INSERT INTO public.video_versions (id, project_id, group_id, versao, file_name, drive_file_id, status) VALUES
  ('00000000-0000-4000-f000-0000000000ee', '00000000-0000-4000-d000-0000000000ee', '00000000-0000-4000-f000-0000000000ee', 1, 'email-v1.mp4', 'drive-email-1', 'EM_REVISAO_CLIENTE');
INSERT INTO public.review_links (id, video_version_id, group_id, token, active) VALUES
  ('00000000-0000-4000-1000-0000000000ee', '00000000-0000-4000-f000-0000000000ee', '00000000-0000-4000-f000-0000000000ee', 'teste-email-visitante', true);

-- Histórico gravado ANTES do campo existir (como postgres, sem e-mail): continua valendo, com e-mail NULL.
INSERT INTO public.review_viewers (review_link_id, name, first_seen, last_seen) VALUES
  ('00000000-0000-4000-1000-0000000000ee', 'Ana Historica', '2026-12-01 13:00:00+00', '2026-12-01 13:00:00+00');

-- ============================================================================
-- 0) Estrutura: coluna, índice, uma única review_identify, permissões
-- ============================================================================
DO $$
BEGIN
  PERFORM pg_temp.confere(
    EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'review_viewers' AND column_name = 'email'
              AND data_type = 'text' AND is_nullable = 'YES'),
    'review_viewers.email existe, é text e aceita NULL');
  PERFORM pg_temp.confere(
    EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_review_viewers_email_lower'
              AND indexdef ILIKE '%lower(email)%' AND indexdef ILIKE '%email IS NOT NULL%'),
    'índice parcial em lower(email) criado');
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'review_identify') = 1,
    'existe UMA review_identify (a de 2 argumentos foi removida: senão a chamada de 2 argumentos seria ambígua)');
  PERFORM pg_temp.confere(
    (SELECT pronargs FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'review_identify') = 3
    AND (SELECT pronargdefaults FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'review_identify') = 1,
    'review_identify tem 3 argumentos, o último com DEFAULT');
  PERFORM pg_temp.confere(
    has_function_privilege('anon', 'public.review_identify(text,text,text)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.review_identify(text,text,text)', 'EXECUTE')
    AND has_function_privilege('service_role', 'public.review_identify(text,text,text)', 'EXECUTE'),
    'anon, authenticated e service_role executam review_identify');
  PERFORM pg_temp.confere(
    NOT has_function_privilege('anon', 'public.email_visitante_valido(text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.email_visitante_valido(text)', 'EXECUTE'),
    'a regra auxiliar não é chamável por visitantes');
  PERFORM pg_temp.confere(
    NOT has_function_privilege('anon', 'public.revisao_acessos_do_projeto(uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.revisao_acessos_do_projeto(uuid)', 'EXECUTE'),
    'revisao_acessos_do_projeto: só authenticated (anon fechado)');
  PERFORM pg_temp.confere(
    EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.review_viewers'::regclass AND tgname = 'trg_notify_client_opened_link'),
    'o trigger do aviso "cliente abriu o link" continua em review_viewers');
  RAISE NOTICE 'ok: estrutura (coluna, índice, assinatura única, permissões, trigger)';
END $$;

-- ============================================================================
-- 1) A regra do e-mail (função pura): mesmas listas do teste do app
-- ============================================================================
DO $$
DECLARE e text;
BEGIN
  FOREACH e IN ARRAY ARRAY['ana@empresa.com','ana@empresa.com.br','ANA@Empresa.COM','  ana@empresa.com  ',E'\tana@empresa.com\n',
                           'ana.souza@empresa.com','ana+revisao@empresa.com','ana_souza@sub.dominio.empresa.com.br','a@b.co',
                           'a-b@mail-1.io','x@x.xx','o''brien@empresa.com','ana@xn--empresa-9ya.com.br','1234@5678.org',
                           repeat('a', 64) || '@empresa.com'] LOOP
    PERFORM pg_temp.confere(public.email_visitante_valido(e), 'deveria aceitar: ' || e);
  END LOOP;

  FOREACH e IN ARRAY ARRAY['','   ','a','ana','ana@','@empresa.com','ana@empresa','teste@teste','a@a.a','a@b.c','ana@empresa.c',
                           'ana@@empresa.com','ana@empresa@com','ana empresa@empresa.com','ana@empre sa.com','ana@empresa..com',
                           'ana@.empresa.com','ana@empresa.com.','.ana@empresa.com','ana.@empresa.com','an..a@empresa.com',
                           'ana@-empresa.com','ana@empresa-.com','ana@empresa.c0m','ana@empresa.123','ana@empresa.c_m',
                           'ana@empresa,com','ana@empresa.com,','ana,sou@empresa.com','<ana@empresa.com>','ana(c)@empresa.com',
                           'João@empresa.com','ana@empresá.com','ana@empresa.com;outra@empresa.com','ana@localhost','ana@127.0.0.1',
                           repeat('a', 65) || '@empresa.com', 'ana@' || repeat('a', 64) || '.com',
                           repeat('a', 64) || '@' || repeat('b', 60) || '.' || repeat('c', 60) || '.' || repeat('d', 60) || '.' || repeat('e', 60) || '.com'] LOOP
    PERFORM pg_temp.confere(NOT public.email_visitante_valido(e), 'deveria recusar: ' || e);
  END LOOP;
  PERFORM pg_temp.confere(NOT public.email_visitante_valido(NULL), 'NULL é inválido na regra pura');
  RAISE NOTICE 'ok: regra do e-mail aceita e recusa as listas esperadas';
END $$;

-- ============================================================================
-- 2) review_identify como visitante público (anon)
-- ============================================================================
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE r text;
BEGIN
  -- com e-mail válido: entra; o e-mail é normalizado (minúsculas, sem espaços nas pontas)
  r := pg_temp.identifica3('teste-email-visitante', 'Bruno Cliente', '  Bruno.Cliente@Empresa.COM ');
  PERFORM pg_temp.confere(r = 'ok', 'nome + e-mail válidos entram — veio: ' || r);
  -- sem e-mail, com 2 argumentos (página antiga / auto-entrada de quem só tinha o nome): entra e grava NULL
  r := pg_temp.identifica2('teste-email-visitante', 'Carla Antiga');
  PERFORM pg_temp.confere(r = 'ok', 'chamada de 2 argumentos continua funcionando — veio: ' || r);
  -- p_email nulo, vazio e só espaços: NULL, não erro
  r := pg_temp.identifica3('teste-email-visitante', 'Diego Nulo', NULL);
  PERFORM pg_temp.confere(r = 'ok', 'p_email NULL entra — veio: ' || r);
  r := pg_temp.identifica3('teste-email-visitante', 'Elisa Vazia', '');
  PERFORM pg_temp.confere(r = 'ok', 'p_email vazio entra — veio: ' || r);
  r := pg_temp.identifica3('teste-email-visitante', 'Fabio Espacos', '    ');
  PERFORM pg_temp.confere(r = 'ok', 'p_email só com espaços entra — veio: ' || r);
  -- por nome de parâmetro (como o PostgREST chama)
  PERFORM public.review_identify(p_token => 'teste-email-visitante', p_name => 'Gabi Nomeada', p_email => 'gabi@empresa.com.br');
  PERFORM public.review_identify(p_token => 'teste-email-visitante', p_name => 'Hugo Nomeado');
  RAISE NOTICE 'ok: visitante público se identifica com e sem e-mail';
END $$;
RESET ROLE;

DO $$
BEGIN
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.review_viewers WHERE review_link_id = '00000000-0000-4000-1000-0000000000ee') = 8,
    '1 do histórico + 7 identificações = 8 registros neste link');
  PERFORM pg_temp.confere(
    (SELECT email FROM public.review_viewers WHERE name = 'Bruno Cliente' AND review_link_id = '00000000-0000-4000-1000-0000000000ee')
      = 'bruno.cliente@empresa.com',
    'e-mail gravado em minúsculas e sem espaços');
  PERFORM pg_temp.confere(
    (SELECT email FROM public.review_viewers WHERE name = 'Gabi Nomeada' AND review_link_id = '00000000-0000-4000-1000-0000000000ee')
      = 'gabi@empresa.com.br',
    'e-mail gravado também na chamada por nome de parâmetro');
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.review_viewers
      WHERE review_link_id = '00000000-0000-4000-1000-0000000000ee' AND email IS NULL
        AND name IN ('Carla Antiga','Diego Nulo','Elisa Vazia','Fabio Espacos','Hugo Nomeado','Ana Historica')) = 6,
    'sem e-mail (nulo, vazio, espaços, 2 argumentos) e o histórico ficam com email NULL, nunca com texto vazio');
  PERFORM pg_temp.confere(
    NOT EXISTS (SELECT 1 FROM public.review_viewers WHERE review_link_id = '00000000-0000-4000-1000-0000000000ee' AND email = ''),
    'nenhum e-mail gravado como texto vazio');
  RAISE NOTICE 'ok: e-mails normalizados e NULL quando ausentes';
END $$;

-- ============================================================================
-- 3) E-mail inválido: erro legível e NADA é inserido
-- ============================================================================
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE e text; r text;
BEGIN
  FOREACH e IN ARRAY ARRAY['a','ana','ana@','@empresa.com','ana@empresa','teste@teste','a@a.a','ana@empresa.c','ana@@empresa.com',
                           'ana empresa@empresa.com','ana@empresa..com','.ana@empresa.com','ana@-empresa.com','ana@localhost',
                           'ana@empresa.com;b@c.com','<ana@empresa.com>',repeat('a', 65) || '@empresa.com'] LOOP
    r := pg_temp.identifica3('teste-email-visitante', 'Ivo Invalido', e);
    PERFORM pg_temp.confere(r LIKE 'e-mail inválido%', 'deveria recusar o e-mail "' || e || '" — veio: ' || r);
  END LOOP;
  PERFORM pg_temp.confere(
    pg_temp.identifica3('teste-email-visitante', 'Ivo Invalido', 'a@a.a') = 'e-mail inválido: informe um e-mail válido',
    'a mensagem é legível, em português');
  RAISE NOTICE 'ok: e-mails inválidos recusados com erro legível';
END $$;
RESET ROLE;

DO $$
BEGIN
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.review_viewers WHERE review_link_id = '00000000-0000-4000-1000-0000000000ee') = 8,
    'e-mail inválido não insere nada: continuam 8 registros');
  RAISE NOTICE 'ok: nenhuma linha inserida pelos e-mails inválidos';
END $$;

-- ============================================================================
-- 4) O resto de review_identify segue igual
-- ============================================================================
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE r text;
BEGIN
  r := pg_temp.identifica3('token-que-nao-existe', 'Ana Souza', 'ana@empresa.com');
  PERFORM pg_temp.confere(r = 'link inválido', 'link inexistente continua dando "link inválido" — veio: ' || r);
  r := pg_temp.identifica3('token-que-nao-existe', 'a', 'a@a.a');
  PERFORM pg_temp.confere(r = 'link inválido', 'o link é checado antes do nome e do e-mail, como antes — veio: ' || r);
  r := pg_temp.identifica3('teste-email-visitante', 'a', 'ana@empresa.com');
  PERFORM pg_temp.confere(r LIKE 'nome inválido%', 'nome inválido continua barrado (antes do e-mail) — veio: ' || r);
  r := pg_temp.identifica3('teste-email-visitante', 'oi', NULL);
  PERFORM pg_temp.confere(r LIKE 'nome inválido%', 'placeholder de nome continua barrado mesmo sem e-mail — veio: ' || r);
  r := pg_temp.identifica3('teste-email-visitante', 'a', 'a@a.a');
  PERFORM pg_temp.confere(r LIKE 'nome inválido%', 'com nome E e-mail inválidos, o erro é o do nome — veio: ' || r);
  RAISE NOTICE 'ok: link e nome seguem validados como antes';
END $$;
RESET ROLE;

-- Freela logado continua barrado (função de link público não vale para freela)
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r text;
BEGIN
  r := pg_temp.identifica3('teste-email-visitante', 'Ana Souza', 'ana@empresa.com');
  PERFORM pg_temp.confere(r = 'sem_permissao', 'freela logado continua barrado em review_identify — veio: ' || r);
  RAISE NOTICE 'ok: freela segue sem acesso';
END $$;
RESET ROLE;

-- Limite de 60 identificações por hora por link continua valendo
DO $$
BEGIN
  INSERT INTO public.review_viewers (review_link_id, name, first_seen)
  SELECT '00000000-0000-4000-1000-0000000000ee', 'Carga ' || g, now() FROM generate_series(1, 53) g;   -- 7 identificações (o histórico é de dezembro, fora da hora) + 53 = 60 na última hora
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.review_viewers WHERE review_link_id = '00000000-0000-4000-1000-0000000000ee'
       AND first_seen > now() - interval '1 hour') >= 60, 'preparo do limite: 60 na última hora');
END $$;
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE r text;
BEGIN
  r := pg_temp.identifica3('teste-email-visitante', 'Julia Limite', 'julia@empresa.com');
  PERFORM pg_temp.confere(r LIKE 'muitas identificações%', 'o 61º no mesmo link na mesma hora é recusado — veio: ' || r);
  RAISE NOTICE 'ok: limite de 60 por hora por link intacto';
END $$;
RESET ROLE;
DELETE FROM public.review_viewers WHERE review_link_id = '00000000-0000-4000-1000-0000000000ee' AND name LIKE 'Carga %';

-- ============================================================================
-- 5) "Quem acessou": o e-mail aparece só para admin
-- ============================================================================
-- Admin: vê as linhas deste projeto com a coluna email (e o histórico com NULL). Também prova que o papel enum não dá 22P02.
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000a1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE n bigint;
BEGIN
  n := pg_temp.acessos_do_projeto('00000000-0000-4000-d000-0000000000ee');
  PERFORM pg_temp.confere(n = 8, 'admin recebe as 8 linhas do projeto — veio: ' || n);
  PERFORM pg_temp.confere(
    (SELECT email FROM public.revisao_acessos_do_projeto('00000000-0000-4000-d000-0000000000ee') WHERE nome = 'Bruno Cliente')
      = 'bruno.cliente@empresa.com', 'admin vê o e-mail de quem informou');
  PERFORM pg_temp.confere(
    (SELECT email FROM public.revisao_acessos_do_projeto('00000000-0000-4000-d000-0000000000ee') WHERE nome = 'Ana Historica') IS NULL,
    'acesso antigo vem com e-mail NULL (nada quebrado)');
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.revisao_acessos_do_projeto('00000000-0000-4000-d000-0000000000ee') WHERE email IS NOT NULL) = 2,
    'só 2 linhas deste link têm e-mail (Bruno e Gabi)');
  PERFORM pg_temp.confere(pg_temp.viewers_visiveis() = 8, 'admin lê a tabela direto (8 linhas do link)');
  RAISE NOTICE 'ok: admin vê os acessos e o e-mail';
END $$;
RESET ROLE;

-- Time (papel não admin): negado sem erro de enum
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000e1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.acessos_do_projeto('00000000-0000-4000-d000-0000000000ee') = -1, 'time não admin: função recusa (42501)');
  PERFORM pg_temp.confere(pg_temp.viewers_visiveis() = 0, 'time não admin: não lê review_viewers (nem o e-mail)');
  RAISE NOTICE 'ok: time sem acesso aos e-mails';
END $$;
RESET ROLE;

-- Freela e cliente logado sem cadastro: negados
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.acessos_do_projeto('00000000-0000-4000-d000-0000000000ee') = -1, 'freela: função recusa');
  PERFORM pg_temp.confere(pg_temp.viewers_visiveis() = 0, 'freela: não lê review_viewers');
END $$;
RESET ROLE;

SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000c1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.acessos_do_projeto('00000000-0000-4000-d000-0000000000ee') = -1, 'logado sem app_users: função recusa');
  PERFORM pg_temp.confere(pg_temp.viewers_visiveis() = 0, 'logado sem app_users: não lê review_viewers');
  RAISE NOTICE 'ok: freela e logado sem cadastro sem acesso';
END $$;
RESET ROLE;

-- Visitante anônimo: nem a função nem a tabela
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE ok boolean := false;
BEGIN
  BEGIN
    PERFORM public.revisao_acessos_do_projeto('00000000-0000-4000-d000-0000000000ee');
  EXCEPTION WHEN insufficient_privilege THEN ok := true;
  END;
  PERFORM pg_temp.confere(ok, 'anon não executa revisao_acessos_do_projeto');
  PERFORM pg_temp.confere(pg_temp.viewers_visiveis() = 0, 'anon não lê review_viewers');
  RAISE NOTICE 'ok: visitante anônimo sem acesso';
END $$;
RESET ROLE;

ROLLBACK;
