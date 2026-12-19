-- supabase/tests/test_revisao_validar_nome_visitante.sql
-- Teste da validação do nome do visitante (review_identify) — espelha scripts/testes/validarNomeVisitante.test.mjs.
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum.
-- Pré-requisito: 2026121001_freela_rls_fundacao.sql e 2026121903_revisao_validar_nome_visitante.sql aplicadas.
-- Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_revisao_validar_nome_visitante.sql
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

-- Chama review_identify e devolve 'ok' ou a mensagem de erro (sem derrubar o teste).
CREATE FUNCTION pg_temp.identifica(p_token text, p_nome text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.review_identify(p_token, p_nome);
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;

-- ============================================================================
-- DADOS DE TESTE (como postgres)
-- ============================================================================
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-a000-0000000000f1', 'freela@teste.invalid');
INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-a000-0000000000f1', 'Freela Um', 'freela@teste.invalid', 'freela', 'ativo');

INSERT INTO public.clients (id, name) VALUES ('00000000-0000-4000-c000-0000000000aa', 'Cliente Teste Nome');
INSERT INTO public.budgets (id, code, project_name, category, client_id) VALUES
  ('00000000-0000-4000-9000-0000000000aa', 'TESTE-NOME-A', 'Orçamento Nome', 'filme', '00000000-0000-4000-c000-0000000000aa');
INSERT INTO public.projects (id, name, client_id, budget_id, production_value, status) VALUES
  ('00000000-0000-4000-d000-0000000000aa', 'Projeto Teste Nome', '00000000-0000-4000-c000-0000000000aa', '00000000-0000-4000-9000-0000000000aa', 1, 'ativo');
INSERT INTO public.video_versions (id, project_id, group_id, versao, file_name, drive_file_id, status) VALUES
  ('00000000-0000-4000-f000-0000000000aa', '00000000-0000-4000-d000-0000000000aa', '00000000-0000-4000-f000-0000000000aa', 1, 'nome-v1.mp4', 'drive-nome-1', 'EM_REVISAO_CLIENTE');
INSERT INTO public.review_links (id, video_version_id, group_id, token, active) VALUES
  ('00000000-0000-4000-1000-0000000000aa', '00000000-0000-4000-f000-0000000000aa', '00000000-0000-4000-f000-0000000000aa', 'teste-nome-visitante', true);

-- Histórico já gravado antes da regra (como postgres): o "A" de sempre e um nome qualquer.
INSERT INTO public.review_viewers (review_link_id, name, first_seen, last_seen) VALUES
  ('00000000-0000-4000-1000-0000000000aa', 'A', '2026-12-01 13:00:00+00', '2026-12-01 13:00:00+00'),
  ('00000000-0000-4000-1000-0000000000aa', 'oi', '2026-12-02 13:00:00+00', '2026-12-02 13:00:00+00');

-- ============================================================================
-- 1) A regra em si (função pura): mesmas listas do teste do app
-- ============================================================================
DO $$
DECLARE n text;
BEGIN
  FOREACH n IN ARRAY ARRAY['Ju','Ana','Ari','Lua','Laís','Carol','Bruno','Aline Amaral','João','Zoë','Łukasz','J. Silva',
                           'Maria  da   Silva','Caio Teste','Robô de Testes','Teste Caio','Test User','Aaron','Lee','aaa Silva',
                           repeat('a', 79) || 'b'] LOOP
    PERFORM pg_temp.confere(public.nome_visitante_valido(n), 'deveria aceitar: ' || n);
  END LOOP;

  FOREACH n IN ARRAY ARRAY['a','A',' a ','\','123','...','-','12 34','!!','A B','1 a','😀','','   ',
                           'aa','AA','aaa','xxx','zzzzzz','Áá','aaa bbb','ccc.',
                           'oi','ola','olá','ok','sim','nao','não','asdf','qwer','zxcv','abc','abcd','cliente','anonimo','anônimo',
                           'nome','usuario','usuário','ninguem','ninguém','teste','test','OI','Olá!','Não.','  TESTE  ','Cliente','Usuário...',
                           'Ana' || repeat(' b', 40)] LOOP
    PERFORM pg_temp.confere(NOT public.nome_visitante_valido(n), 'deveria recusar: ' || n);
  END LOOP;
  PERFORM pg_temp.confere(NOT public.nome_visitante_valido(NULL), 'NULL é inválido');
  PERFORM pg_temp.confere(public.nome_visitante_valido('Ana' || repeat(' ', 100) || 'Souza'), 'espaços do meio colapsam antes de medir os 80');
  RAISE NOTICE 'ok: regra aceita e recusa as listas esperadas';
END $$;

-- ============================================================================
-- 2) review_identify como visitante público (anon): nomes de verdade entram
-- ============================================================================
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE n text; r text;
BEGIN
  FOREACH n IN ARRAY ARRAY['Ju','Ana','Laís','Aline  Amaral','Caio Teste','Robô de Testes'] LOOP
    r := pg_temp.identifica('teste-nome-visitante', n);
    PERFORM pg_temp.confere(r = 'ok', 'visitante público entra como "' || n || '" — veio: ' || r);
  END LOOP;
  RAISE NOTICE 'ok: visitante público se identifica com nomes válidos';
END $$;
RESET ROLE;

DO $$
BEGIN
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.review_viewers WHERE review_link_id = '00000000-0000-4000-1000-0000000000aa') = 8,
    '2 do histórico + 6 nomes válidos = 8 registros');
  PERFORM pg_temp.confere(
    EXISTS (SELECT 1 FROM public.review_viewers WHERE name = 'Aline Amaral'), 'o servidor grava o nome com os espaços normalizados');
  PERFORM pg_temp.confere(
    NOT EXISTS (SELECT 1 FROM public.review_viewers WHERE name = 'Aline  Amaral'), 'não sobra a versão com espaço duplo');
  RAISE NOTICE 'ok: nomes válidos gravados e normalizados';
END $$;

-- ============================================================================
-- 3) Nome inválido: erro legível e NADA é inserido
-- ============================================================================
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE n text; r text;
BEGIN
  FOREACH n IN ARRAY ARRAY['a','A','\','123','...','aa','aaa','xxx','AAAA','A B','oi','Olá','ok','sim','não','asdf','qwer','zxcv',
                           'abc','abcd','cliente','anônimo','nome','usuário','ninguém','teste','TESTE','test','Teste.','',
                           '   ', repeat('Ana ', 21)] LOOP
    r := pg_temp.identifica('teste-nome-visitante', n);
    PERFORM pg_temp.confere(r LIKE 'nome inválido%', 'deveria recusar "' || n || '" com "nome inválido" — veio: ' || r);
  END LOOP;
  r := pg_temp.identifica('teste-nome-visitante', NULL);
  PERFORM pg_temp.confere(r LIKE 'nome inválido%', 'NULL também é recusado — veio: ' || r);
  PERFORM pg_temp.confere(pg_temp.identifica('teste-nome-visitante', 'a') = 'nome inválido: informe seu nome (pelo menos 2 letras)',
                          'a mensagem é legível, em português');
  RAISE NOTICE 'ok: nomes inválidos recusados com erro legível';
END $$;
RESET ROLE;

DO $$
BEGIN
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.review_viewers WHERE review_link_id = '00000000-0000-4000-1000-0000000000aa') = 8,
    'nome inválido não insere nada: continuam 8 registros');
  RAISE NOTICE 'ok: nenhuma linha inserida pelos nomes inválidos';
END $$;

-- ============================================================================
-- 4) O histórico não é tocado (os "A" antigos continuam lá) e o resto de review_identify segue igual
-- ============================================================================
DO $$
BEGIN
  PERFORM pg_temp.confere(EXISTS (SELECT 1 FROM public.review_viewers WHERE name = 'A'), 'o "A" antigo continua no histórico');
  PERFORM pg_temp.confere(EXISTS (SELECT 1 FROM public.review_viewers WHERE name = 'oi'), 'o "oi" antigo continua no histórico');
  PERFORM pg_temp.confere(
    (SELECT count(*) FROM public.review_viewers WHERE name IN ('A','oi') AND first_seen < '2026-12-03') = 2,
    'os registros antigos ficaram com as mesmas datas');
  RAISE NOTICE 'ok: histórico intacto';
END $$;

SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE r text;
BEGIN
  r := pg_temp.identifica('token-que-nao-existe', 'Ana Souza');
  PERFORM pg_temp.confere(r = 'link inválido', 'link inexistente continua dando "link inválido" — veio: ' || r);
  r := pg_temp.identifica('token-que-nao-existe', 'a');
  PERFORM pg_temp.confere(r = 'link inválido', 'a checagem do link vem antes da do nome, como antes — veio: ' || r);
  -- a função auxiliar não é chamável por visitantes (só review_identify, que é SECURITY DEFINER, usa)
  BEGIN
    PERFORM public.nome_visitante_valido('Ana');
    PERFORM pg_temp.confere(false, 'anon não deveria executar nome_visitante_valido');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'ok: link inválido igual a antes; função auxiliar fechada';
END $$;
RESET ROLE;

-- Freela logado continua barrado (função de link público não vale para freela)
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r text;
BEGIN
  r := pg_temp.identifica('teste-nome-visitante', 'Ana Souza');
  PERFORM pg_temp.confere(r = 'sem_permissao', 'freela logado continua barrado em review_identify — veio: ' || r);
  RAISE NOTICE 'ok: freela segue sem acesso';
END $$;
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'TODOS OS TESTES PASSARAM'; END $$;

ROLLBACK;
