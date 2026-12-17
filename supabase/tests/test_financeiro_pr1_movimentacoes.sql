-- supabase/tests/test_financeiro_pr1_movimentacoes.sql
-- Teste da migration 2026121600_financeiro_pr1_movimentacoes_icp.sql:
--   (A) a coluna icp existe e aceita icp_1/icp_2 (e nulo);
--   (B) categoria só aceita Filme | Live | Digital | Lumos ADM (ou nulo);
--   (C) herança do projeto: no INSERT e ao trocar o project_id, copia categoria e ICP de projetos_financeiro;
--   (D) projeto sem categoria/ICP (ou sem linha em projetos_financeiro) não apaga nem sobrescreve o que já estava;
--   (E) depois de herdar, a edição manual de categoria/ICP é livre; desvincular o projeto não mexe em categoria/ICP;
--   (F) a função não é executável por PUBLIC/anon/authenticated e o índice de pendentes existe.
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum.
-- Dados fictícios (e-mails em teste.invalid). Pré-requisito: migration 2026121600 aplicada.
-- Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_financeiro_pr1_movimentacoes.sql
-- (ou colar no SQL Editor). Qualquer problema interrompe com "FALHOU: ...".
-- No psql, o fim com sucesso mostra "TODOS OS TESTES PASSARAM"; no SQL Editor, terminar sem erro é passar.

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

-- Categoria e ICP de uma movimentação, como texto "categoria|icp" (nulo vira "-").
CREATE FUNCTION pg_temp.mov(p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(categoria, '-') || '|' || coalesce(icp::text, '-') FROM public.bank_transactions WHERE id = p_id;
$$;

-- O comando tem de ser recusado pelo CHECK (erro 23514).
CREATE FUNCTION pg_temp.deve_violar_check(p_sql text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION
    WHEN check_violation THEN RETURN;
    WHEN OTHERS THEN RAISE EXCEPTION 'FALHOU: % (erro inesperado % %)', p_rotulo, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FALHOU: % (deveria violar o CHECK e passou)', p_rotulo;
END $$;

-- ============================================================================
-- DADOS DE TESTE (projetos e categorias fictícios; categorias reais são reaproveitadas pelo nome)
-- ============================================================================
INSERT INTO public.categorias (nome) SELECT n FROM (VALUES ('Filme'), ('Live'), ('Digital')) v(n)
 WHERE NOT EXISTS (SELECT 1 FROM public.categorias c WHERE c.nome = v.n);

INSERT INTO public.projects (id, name) VALUES
  ('00000000-0000-4000-d000-00000000000a', 'TESTE Projeto A (Filme, Parceiro)'),
  ('00000000-0000-4000-d000-00000000000b', 'TESTE Projeto B (Live, 360)'),
  ('00000000-0000-4000-d000-00000000000c', 'TESTE Projeto C (sem linha financeira)'),
  ('00000000-0000-4000-d000-00000000000d', 'TESTE Projeto D (so Digital)'),
  ('00000000-0000-4000-d000-00000000000e', 'TESTE Projeto E (so ICP)');

INSERT INTO public.clients (id, name) VALUES ('00000000-0000-4000-c000-00000000000a', 'TESTE Cliente');

INSERT INTO public.projetos_financeiro (project_id, cliente_id, categoria_id, icp, nf_percent) VALUES
  ('00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-c000-00000000000a', (SELECT id FROM public.categorias WHERE nome = 'Filme'),   'icp_1', 0.1),
  ('00000000-0000-4000-d000-00000000000b', '00000000-0000-4000-c000-00000000000a', (SELECT id FROM public.categorias WHERE nome = 'Live'),    'icp_2', 0.1),
  ('00000000-0000-4000-d000-00000000000d', '00000000-0000-4000-c000-00000000000a', (SELECT id FROM public.categorias WHERE nome = 'Digital'), NULL,    0.1),
  ('00000000-0000-4000-d000-00000000000e', '00000000-0000-4000-c000-00000000000a', NULL,                                                      'icp_1', 0.1);

-- ============================================================================
-- (A) coluna icp
-- ============================================================================
INSERT INTO public.bank_transactions (id, data, descricao, tipo, valor, icp) VALUES
  ('00000000-0000-4000-b000-000000000001', '2026-12-01', 'TESTE solta com ICP', 'debito', -10, 'icp_2'),
  ('00000000-0000-4000-b000-000000000002', '2026-12-01', 'TESTE solta sem nada', 'debito', -10, NULL);
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000001'), '-|icp_2', 'insert sem projeto aceita ICP e não inventa categoria');
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000002'), '-|-', 'insert sem projeto fica sem categoria e sem ICP');

-- ============================================================================
-- (B) CHECK de categoria
-- ============================================================================
UPDATE public.bank_transactions SET categoria = 'Lumos ADM' WHERE id = '00000000-0000-4000-b000-000000000002';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000002'), 'Lumos ADM|-', 'Lumos ADM é aceita');
SELECT pg_temp.deve_violar_check($q$UPDATE public.bank_transactions SET categoria = 'Outros' WHERE id = '00000000-0000-4000-b000-000000000002'$q$, 'categoria antiga/livre');
SELECT pg_temp.deve_violar_check($q$UPDATE public.bank_transactions SET categoria = 'filme' WHERE id = '00000000-0000-4000-b000-000000000002'$q$, 'categoria com caixa diferente');
UPDATE public.bank_transactions SET categoria = NULL WHERE id = '00000000-0000-4000-b000-000000000002';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000002'), '-|-', 'categoria volta a nulo');

-- ============================================================================
-- (C) herança: INSERT com project_id e troca de project_id
-- ============================================================================
INSERT INTO public.bank_transactions (id, data, descricao, tipo, valor, project_id) VALUES
  ('00000000-0000-4000-b000-000000000011', '2026-12-02', 'TESTE insert no projeto A', 'debito', -20, '00000000-0000-4000-d000-00000000000a');
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000011'), 'Filme|icp_1', 'INSERT com projeto A herda Filme + icp_1');

UPDATE public.bank_transactions SET project_id = '00000000-0000-4000-d000-00000000000b' WHERE id = '00000000-0000-4000-b000-000000000002';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000002'), 'Live|icp_2', 'UPDATE para projeto B herda Live + icp_2');

-- Trocar de projeto herda de novo (o novo projeto manda).
UPDATE public.bank_transactions SET project_id = '00000000-0000-4000-d000-00000000000a' WHERE id = '00000000-0000-4000-b000-000000000002';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000002'), 'Filme|icp_1', 'trocar B por A herda de A');

-- ============================================================================
-- (D) projeto sem dados: não apaga nem sobrescreve
-- ============================================================================
INSERT INTO public.bank_transactions (id, data, descricao, tipo, valor, categoria, icp) VALUES
  ('00000000-0000-4000-b000-000000000021', '2026-12-03', 'TESTE ja classificada', 'debito', -30, 'Live', 'icp_2');
UPDATE public.bank_transactions SET project_id = '00000000-0000-4000-d000-00000000000c' WHERE id = '00000000-0000-4000-b000-000000000021';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000021'), 'Live|icp_2', 'projeto sem linha financeira não mexe em categoria/ICP');

UPDATE public.bank_transactions SET project_id = '00000000-0000-4000-d000-00000000000d' WHERE id = '00000000-0000-4000-b000-000000000021';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000021'), 'Digital|icp_2', 'projeto só com categoria troca a categoria e mantém o ICP');

UPDATE public.bank_transactions SET project_id = '00000000-0000-4000-d000-00000000000e' WHERE id = '00000000-0000-4000-b000-000000000021';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000021'), 'Digital|icp_1', 'projeto só com ICP troca o ICP e mantém a categoria');

-- ============================================================================
-- (E) edição manual livre; desvincular não mexe; reaplicar o mesmo projeto não sobrescreve
-- ============================================================================
UPDATE public.bank_transactions SET categoria = 'Lumos ADM', icp = 'icp_2' WHERE id = '00000000-0000-4000-b000-000000000011';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000011'), 'Lumos ADM|icp_2', 'edição manual depois de herdar é livre (o trigger só olha project_id)');

-- project_id no SET, mas sem mudar: nada de herança.
UPDATE public.bank_transactions SET project_id = '00000000-0000-4000-d000-00000000000a' WHERE id = '00000000-0000-4000-b000-000000000011';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000011'), 'Lumos ADM|icp_2', 'mesmo project_id regravado não refaz a herança');

UPDATE public.bank_transactions SET project_id = NULL WHERE id = '00000000-0000-4000-b000-000000000011';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000011'), 'Lumos ADM|icp_2', 'desvincular não mexe em categoria/ICP');

-- Atualizar outra coluna de linha com projeto não dispara herança.
UPDATE public.bank_transactions SET categoria = 'Digital' WHERE id = '00000000-0000-4000-b000-000000000002';
SELECT pg_temp.igual(pg_temp.mov('00000000-0000-4000-b000-000000000002'), 'Digital|icp_1', 'mudar só a categoria não refaz a herança do projeto');

-- ============================================================================
-- (F) permissões e índice
-- ============================================================================
DO $$
BEGIN
  PERFORM pg_temp.confere(NOT has_function_privilege('anon', 'public.fn_bank_tx_herda_do_projeto()', 'EXECUTE'), 'anon não executa a função');
  PERFORM pg_temp.confere(NOT has_function_privilege('authenticated', 'public.fn_bank_tx_herda_do_projeto()', 'EXECUTE'), 'authenticated não executa a função');
  PERFORM pg_temp.confere(NOT has_function_privilege('public', 'public.fn_bank_tx_herda_do_projeto()', 'EXECUTE'), 'PUBLIC não executa a função');
  PERFORM pg_temp.confere((SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_bank_tx_herda_do_projeto()'::regprocedure), 'função é SECURITY DEFINER');
  PERFORM pg_temp.confere(EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.bank_transactions'::regclass
                                   AND tgname = 'trg_bank_tx_herda_do_projeto' AND tgenabled = 'O'), 'trigger existe e está ligado');
  PERFORM pg_temp.confere(EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_bank_tx_pendentes'
                                   AND indexdef LIKE '%WHERE (categoria IS NULL)%'), 'índice parcial de pendentes existe');
END $$;

DO $$ BEGIN RAISE NOTICE 'TODOS OS TESTES PASSARAM'; END $$;
ROLLBACK;
