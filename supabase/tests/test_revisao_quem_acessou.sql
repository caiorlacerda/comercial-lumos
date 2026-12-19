-- supabase/tests/test_revisao_quem_acessou.sql
-- Teste do "quem acessou o link de revisão do cliente" (só administração).
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum.
-- Pré-requisito: 2026121001_freela_rls_fundacao.sql, 2026092000_pipeline_etapas.sql (aviso "cliente abriu o link")
-- e 2026121901_revisao_quem_acessou_so_admin.sql aplicadas. Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_revisao_quem_acessou.sql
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

-- Quantas linhas de review_viewers a pessoa enxerga (permissão negada conta como 0).
CREATE FUNCTION pg_temp.viewers_visiveis() RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    SELECT count(*) INTO n FROM public.review_viewers;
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
-- a1 = admin, d1 = produção, e1 = time, f1 = freela, c1 = cliente do portal (logado, sem cadastro em app_users)
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-a000-0000000000a1', 'admin@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000d1', 'producao@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000e1', 'time@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000f1', 'freela@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000c1', 'cliente@teste.invalid');
INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status) VALUES
  ('00000000-0000-4000-b000-0000000000a1', '00000000-0000-4000-a000-0000000000a1', 'Pessoa Admin', 'admin@teste.invalid', 'admin', 'ativo'),
  ('00000000-0000-4000-b000-0000000000d1', '00000000-0000-4000-a000-0000000000d1', 'Pessoa Producao', 'producao@teste.invalid', 'producao', 'ativo'),
  ('00000000-0000-4000-b000-0000000000e1', '00000000-0000-4000-a000-0000000000e1', 'Pessoa Time', 'time@teste.invalid', 'time', 'ativo'),
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-a000-0000000000f1', 'Freela Um', 'freela@teste.invalid', 'freela', 'ativo');

INSERT INTO public.clients (id, name) VALUES ('00000000-0000-4000-c000-00000000000a', 'Cliente Teste A');
INSERT INTO public.budgets (id, code, project_name, category, client_id) VALUES
  ('00000000-0000-4000-9000-00000000000a', 'TESTE-ACESSOS-A', 'Orçamento A', 'filme', '00000000-0000-4000-c000-00000000000a'),
  ('00000000-0000-4000-9000-00000000000b', 'TESTE-ACESSOS-B', 'Orçamento B', 'filme', '00000000-0000-4000-c000-00000000000a');
INSERT INTO public.projects (id, name, client_id, budget_id, production_value, status) VALUES
  ('00000000-0000-4000-d000-00000000000a', 'Projeto Teste A', '00000000-0000-4000-c000-00000000000a', '00000000-0000-4000-9000-00000000000a', 1, 'ativo'),
  ('00000000-0000-4000-d000-00000000000b', 'Projeto Teste B', '00000000-0000-4000-c000-00000000000a', '00000000-0000-4000-9000-00000000000b', 1, 'ativo');

-- Projeto A: o vídeo G (versões v1 e v2, mesmo grupo) e o vídeo H (outro grupo). Projeto B: o vídeo X.
INSERT INTO public.video_versions (id, project_id, group_id, versao, file_name, drive_file_id, status) VALUES
  ('00000000-0000-4000-f000-0000000000a1', '00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-f000-0000000000a1', 1, 'g-v1.mp4', 'drive-acessos-g1', 'EM_REVISAO_CLIENTE'),
  ('00000000-0000-4000-f000-0000000000a2', '00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-f000-0000000000a1', 2, 'g-v2.mp4', 'drive-acessos-g2', 'EM_REVISAO_CLIENTE'),
  ('00000000-0000-4000-f000-0000000000a3', '00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-f000-0000000000a3', 1, 'h-v1.mp4', 'drive-acessos-h1', 'EM_REVISAO_CLIENTE'),
  ('00000000-0000-4000-f000-0000000000b1', '00000000-0000-4000-d000-00000000000b', '00000000-0000-4000-f000-0000000000b1', 1, 'x-v1.mp4', 'drive-acessos-x1', 'EM_REVISAO_CLIENTE');

-- Links: o do grupo G (ativo, na v2), um antigo e revogado do mesmo vídeo (na v1, sem group_id, como os legados),
-- um do vídeo H e um do vídeo X (outro projeto).
INSERT INTO public.review_links (id, video_version_id, group_id, token, active) VALUES
  ('00000000-0000-4000-1000-0000000000a1', '00000000-0000-4000-f000-0000000000a2', '00000000-0000-4000-f000-0000000000a1', 'teste-acessos-g-atual', true),
  ('00000000-0000-4000-1000-0000000000a2', '00000000-0000-4000-f000-0000000000a1', NULL, 'teste-acessos-g-antigo', false),
  ('00000000-0000-4000-1000-0000000000a3', '00000000-0000-4000-f000-0000000000a3', '00000000-0000-4000-f000-0000000000a3', 'teste-acessos-h', true),
  ('00000000-0000-4000-1000-0000000000b1', '00000000-0000-4000-f000-0000000000b1', '00000000-0000-4000-f000-0000000000b1', 'teste-acessos-x', true);

-- Histórico já gravado (como postgres): 2 acessos no link atual de G (um nome repetido), 1 no link antigo de G, 1 em H, 1 em X.
INSERT INTO public.review_viewers (review_link_id, name, first_seen, last_seen) VALUES
  ('00000000-0000-4000-1000-0000000000a1', 'Ana Cliente', '2026-12-10 13:00:00+00', '2026-12-10 13:00:00+00'),
  ('00000000-0000-4000-1000-0000000000a1', 'ana cliente', '2026-12-11 13:00:00+00', '2026-12-11 13:00:00+00'),
  ('00000000-0000-4000-1000-0000000000a2', 'Bruno Cliente', '2026-12-01 13:00:00+00', '2026-12-01 13:00:00+00'),
  ('00000000-0000-4000-1000-0000000000a3', 'Carla Cliente', '2026-12-12 13:00:00+00', '2026-12-12 13:00:00+00'),
  ('00000000-0000-4000-1000-0000000000b1', 'Pessoa De Outro Projeto', '2026-12-12 13:00:00+00', '2026-12-12 13:00:00+00');

-- ============================================================================
-- 1) O visitante público continua se identificando (fluxo atual) e o aviso "cliente abriu o link" continua saindo
-- ============================================================================
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE v uuid;
BEGIN
  v := public.review_identify('teste-acessos-g-atual', 'Visitante Novo');
  PERFORM pg_temp.confere(v IS NOT NULL, 'visitante público deve conseguir se identificar (review_identify)');
  PERFORM pg_temp.confere(pg_temp.viewers_visiveis() = 0, 'visitante público não lê review_viewers');
  RAISE NOTICE 'ok: visitante público se identifica e não lê a tabela';
END $$;
RESET ROLE;

DO $$
BEGIN
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.notifications n
     WHERE n.event_type = 'cliente_abriu_link' AND n.user_id = '00000000-0000-4000-b000-0000000000a1'
       AND n.body LIKE 'Visitante Novo abriu o link%') = 1,
    'o aviso "Cliente abriu a revisão" deve continuar saindo para o admin');
  RAISE NOTICE 'ok: aviso "cliente abriu o link" continua';
END $$;

-- ============================================================================
-- 2) Admin: lê tudo do projeto A (links atuais, antigos e revogados), nada do projeto B
-- ============================================================================
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000a1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE n bigint; nomes text[]; grupos uuid[];
BEGIN
  PERFORM pg_temp.confere(pg_temp.viewers_visiveis() = 6, 'admin lê review_viewers direto (5 de antes + 1 do visitante)');

  n := pg_temp.acessos_do_projeto('00000000-0000-4000-d000-00000000000a');
  PERFORM pg_temp.confere(n = 5, 'admin: projeto A tem 5 registros (G atual 3, G antigo 1, H 1) — veio ' || n);

  SELECT array_agg(nome ORDER BY nome), array_agg(DISTINCT grupo_id)
    INTO nomes, grupos
  FROM public.revisao_acessos_do_projeto('00000000-0000-4000-d000-00000000000a');
  PERFORM pg_temp.confere('Pessoa De Outro Projeto' <> ALL (nomes), 'o projeto A não mostra acesso do projeto B');
  PERFORM pg_temp.confere('Bruno Cliente' = ANY (nomes), 'o link antigo/revogado do mesmo vídeo entra (histórico)');
  PERFORM pg_temp.confere(cardinality(grupos) = 2, 'dois vídeos (grupos) no projeto A');
  -- o link antigo (sem group_id) cai no mesmo grupo G dos links novos
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.revisao_acessos_do_projeto('00000000-0000-4000-d000-00000000000a')
     WHERE grupo_id = '00000000-0000-4000-f000-0000000000a1') = 4,
    'grupo G reúne link atual (3) e link antigo (1)');
  PERFORM pg_temp.confere(
    (SELECT count(DISTINCT lower(btrim(nome))) FROM public.revisao_acessos_do_projeto('00000000-0000-4000-d000-00000000000a')
     WHERE grupo_id = '00000000-0000-4000-f000-0000000000a1') = 3,
    'Ana Cliente e ana cliente contam como o mesmo nome (3 nomes distintos em 4 registros)');

  n := pg_temp.acessos_do_projeto('00000000-0000-4000-d000-00000000000b');
  PERFORM pg_temp.confere(n = 1, 'admin: projeto B tem 1 registro');
  RAISE NOTICE 'ok: admin lê os acessos por projeto';
END $$;
RESET ROLE;

-- ============================================================================
-- 3) Os demais: nada, nem direto nem pela função
-- ============================================================================
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('produção', '00000000-0000-4000-a000-0000000000d1'::uuid),
    ('time', '00000000-0000-4000-a000-0000000000e1'::uuid),
    ('freela', '00000000-0000-4000-a000-0000000000f1'::uuid),
    ('cliente do portal (logado sem cadastro)', '00000000-0000-4000-a000-0000000000c1'::uuid),
    ('visitante', NULL::uuid)) AS t(quem, auth_id)
  LOOP
    PERFORM pg_temp.logar(r.auth_id);
    EXECUTE CASE WHEN r.auth_id IS NULL THEN 'SET LOCAL ROLE anon' ELSE 'SET LOCAL ROLE authenticated' END;
    PERFORM pg_temp.confere(pg_temp.viewers_visiveis() = 0, r.quem || ' não lê review_viewers direto');
    PERFORM pg_temp.confere(pg_temp.acessos_do_projeto('00000000-0000-4000-d000-00000000000a') = -1,
      r.quem || ' não executa revisao_acessos_do_projeto');
    RESET ROLE;
  END LOOP;
  RAISE NOTICE 'ok: produção, time, freela, cliente do portal e visitante ficam de fora';
END $$;

-- Admin INATIVO também não lê.
UPDATE public.app_users SET status = 'inativo' WHERE id = '00000000-0000-4000-b000-0000000000a1';
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000a1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.viewers_visiveis() = 0, 'admin inativo não lê review_viewers');
  PERFORM pg_temp.confere(pg_temp.acessos_do_projeto('00000000-0000-4000-d000-00000000000a') = -1, 'admin inativo não executa a função');
  RAISE NOTICE 'ok: admin inativo fica de fora';
END $$;
RESET ROLE;

-- Ninguém escreve em review_viewers direto (só por review_identify).
DO $$
DECLARE r record; n bigint;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('admin', '00000000-0000-4000-a000-0000000000a1'::uuid), ('visitante', NULL::uuid)) AS t(quem, auth_id) LOOP
    PERFORM pg_temp.logar(r.auth_id);
    EXECUTE CASE WHEN r.auth_id IS NULL THEN 'SET LOCAL ROLE anon' ELSE 'SET LOCAL ROLE authenticated' END;
    BEGIN
      INSERT INTO public.review_viewers (review_link_id, name) VALUES ('00000000-0000-4000-1000-0000000000a1', 'Intruso');
      RESET ROLE;
      RAISE EXCEPTION 'FALHOU: % conseguiu inserir direto em review_viewers', r.quem;
    EXCEPTION WHEN insufficient_privilege THEN RESET ROLE;
    END;
  END LOOP;
  RAISE NOTICE 'ok: ninguém insere direto em review_viewers';
END $$;

SELECT 'TODOS OS TESTES PASSARAM' AS resultado;

ROLLBACK;
