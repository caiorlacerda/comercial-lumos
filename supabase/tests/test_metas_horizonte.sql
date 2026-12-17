-- supabase/tests/test_metas_horizonte.sql
-- Teste da migration 2026121700_metas_horizonte.sql:
--   (A) aceita os horizontes 3, 6 e 12 e os três indicadores (projetos, faturamento, lucro);
--   (B) recusa horizonte fora de 3/6/12, indicador inválido, valor negativo e referência que não é dia 1;
--   (C) recusa duplicata de (referencia, horizonte, indicador) e o upsert atualiza em vez de duplicar;
--   (D) a referência padrão é o dia 1 do mês atual;
--   (E) RLS ligada, policy de financeiro, anon sem acesso e authenticated com acesso;
--   (F) a tabela antiga metas_financeiras continua existindo.
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum.
-- Dados fictícios, em 2030 (longe do mês atual, que o teste (D) usa como referência padrão). Pré-requisito: migration 2026121700 aplicada.
-- Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_metas_horizonte.sql
-- (ou colar no SQL Editor). Qualquer problema interrompe com "FALHOU: ...".
-- No psql, o fim com sucesso mostra "TODOS OS TESTES PASSARAM"; no SQL Editor, terminar sem erro é passar.

BEGIN;

CREATE FUNCTION pg_temp.confere(p_ok boolean, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_rotulo; END IF;
END $$;

-- O comando tem de falhar com exatamente o SQLSTATE esperado (23514 = CHECK, 23505 = UNIQUE).
CREATE FUNCTION pg_temp.deve_falhar(p_sql text, p_sqlstate text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLSTATE = p_sqlstate THEN RETURN; END IF;
      RAISE EXCEPTION 'FALHOU: % (erro inesperado % %)', p_rotulo, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FALHOU: % (deveria falhar e passou)', p_rotulo;
END $$;

-- ============================================================================
-- (A) aceita os 3 horizontes x 3 indicadores
-- ============================================================================
INSERT INTO public.metas_horizonte (referencia, horizonte_meses, indicador, valor)
SELECT '2030-03-01', h, i, 10
  FROM unnest(ARRAY[3, 6, 12]) h, unnest(ARRAY['projetos', 'faturamento', 'lucro']) i;
SELECT pg_temp.confere((SELECT count(*) FROM public.metas_horizonte WHERE referencia = '2030-03-01') = 9, 'aceita 3/6/12 x 3 indicadores');

-- ============================================================================
-- (B) CHECKs
-- ============================================================================
SELECT pg_temp.deve_falhar($q$INSERT INTO public.metas_horizonte (referencia, horizonte_meses, indicador, valor) VALUES ('2030-04-01', 4, 'lucro', 1)$q$,
  '23514', 'recusa horizonte 4');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.metas_horizonte (referencia, horizonte_meses, indicador, valor) VALUES ('2030-04-01', 3, 'ebitda', 1)$q$,
  '23514', 'recusa indicador inválido');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.metas_horizonte (referencia, horizonte_meses, indicador, valor) VALUES ('2030-04-01', 3, 'lucro', -1)$q$,
  '23514', 'recusa valor negativo');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.metas_horizonte (referencia, horizonte_meses, indicador, valor) VALUES ('2030-04-15', 3, 'lucro', 1)$q$,
  '23514', 'recusa referência fora do dia 1');

-- valor zero é válido (meta ainda não definida)
INSERT INTO public.metas_horizonte (referencia, horizonte_meses, indicador, valor) VALUES ('2030-04-01', 3, 'lucro', 0);

-- ============================================================================
-- (C) unicidade e upsert
-- ============================================================================
SELECT pg_temp.deve_falhar($q$INSERT INTO public.metas_horizonte (referencia, horizonte_meses, indicador, valor) VALUES ('2030-03-01', 3, 'lucro', 99)$q$,
  '23505', 'recusa duplicata');

INSERT INTO public.metas_horizonte (referencia, horizonte_meses, indicador, valor)
VALUES ('2030-03-01', 3, 'lucro', 250000.5)
ON CONFLICT (referencia, horizonte_meses, indicador) DO UPDATE SET valor = EXCLUDED.valor;
SELECT pg_temp.confere((SELECT count(*) FROM public.metas_horizonte
                         WHERE referencia = '2030-03-01' AND horizonte_meses = 3 AND indicador = 'lucro') = 1, 'upsert não duplica');
SELECT pg_temp.confere((SELECT valor FROM public.metas_horizonte
                         WHERE referencia = '2030-03-01' AND horizonte_meses = 3 AND indicador = 'lucro') = 250000.5, 'upsert atualiza o valor');

-- ============================================================================
-- (D) referência padrão
-- ============================================================================
INSERT INTO public.metas_horizonte (id, horizonte_meses, indicador, valor)
VALUES ('00000000-0000-4000-e000-000000000001', 12, 'projetos', 5);
SELECT pg_temp.confere((SELECT referencia FROM public.metas_horizonte WHERE id = '00000000-0000-4000-e000-000000000001')
                       = (date_trunc('month', now()))::date, 'referência padrão é o dia 1 do mês atual');

-- ============================================================================
-- (E) RLS e permissões
-- ============================================================================
SELECT pg_temp.confere((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.metas_horizonte'::regclass), 'RLS ligada');
SELECT pg_temp.confere(EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'metas_horizonte'
                                AND policyname = 'metas_horizonte_financeiro' AND cmd = 'ALL'), 'policy de financeiro existe');
SELECT pg_temp.confere(NOT has_table_privilege('anon', 'public.metas_horizonte', 'SELECT'), 'anon não lê');
SELECT pg_temp.confere(NOT has_table_privilege('anon', 'public.metas_horizonte', 'INSERT'), 'anon não grava');
SELECT pg_temp.confere(has_table_privilege('authenticated', 'public.metas_horizonte', 'SELECT')
                   AND has_table_privilege('authenticated', 'public.metas_horizonte', 'INSERT')
                   AND has_table_privilege('authenticated', 'public.metas_horizonte', 'UPDATE')
                   AND has_table_privilege('authenticated', 'public.metas_horizonte', 'DELETE'), 'authenticated tem CRUD (a RLS decide quem)');

-- ============================================================================
-- (F) a tabela antiga não foi tocada
-- ============================================================================
SELECT pg_temp.confere(to_regclass('public.metas_financeiras') IS NOT NULL, 'metas_financeiras continua existindo');

DO $$ BEGIN RAISE NOTICE 'TODOS OS TESTES PASSARAM'; END $$;
ROLLBACK;
