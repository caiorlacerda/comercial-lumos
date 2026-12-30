-- supabase/tests/test_financeiro_categorias.sql
-- Teste das migrations 2026123000 a 2026123003 (categoria de despesa, regras, fechamento mensal):
--   (A) colunas e CHECKs;
--   (B) RLS ligada, policies de financeiro, anon sem acesso e sem EXECUTE;
--   (C) quem não é do financeiro não vê nem grava; admin e financeiro_admin veem;
--   (D) regras: casamento, sentido, faixa de valor, prioridade, só preenche vazio, não sobrescreve manual,
--       projeto só quando vazio, prévia = aplicação, repetir não muda nada;
--   (E) regra cujo projeto é apagado; CHECKs de regra e de fechamento.
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum.
-- Dados fictícios (e-mails em teste.invalid). Pré-requisito: as quatro migrations aplicadas.
-- As movimentações de teste usam datas de 2099 para a aplicação por período não alcançar linhas reais.
-- Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_financeiro_categorias.sql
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

-- O comando tem de ser recusado com o SQLSTATE dado.
CREATE FUNCTION pg_temp.deve_falhar(p_sql text, p_sqlstate text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = p_sqlstate THEN RETURN; END IF;
    RAISE EXCEPTION 'FALHOU: % (erro inesperado % %)', p_rotulo, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FALHOU: % (deveria falhar e passou)', p_rotulo;
END $$;

-- "categoria de despesa|origem|projeto" de uma movimentação (nulo vira "-").
CREATE FUNCTION pg_temp.mov(p_n int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(categoria_despesa, '-') || '|' || coalesce(categoria_despesa_origem, '-') || '|' || coalesce(right(project_id::text, 2), '-')
    FROM public.bank_transactions WHERE id = ('00000000-0000-4000-b100-' || lpad(p_n::text, 12, '0'))::uuid;
$$;

CREATE FUNCTION pg_temp.como(p_auth uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_auth IS NULL THEN json_build_object('role', 'anon')
                     ELSE json_build_object('role', 'authenticated', 'sub', p_auth) END::text, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_auth::text, ''), true);
END $$;

-- ============================================================================
-- DADOS DE TESTE
-- ============================================================================
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-a100-000000000001', 'admin.cat@teste.invalid'),
  ('00000000-0000-4000-a100-000000000002', 'financeiro.cat@teste.invalid'),
  ('00000000-0000-4000-a100-000000000003', 'producao.cat@teste.invalid'),
  ('00000000-0000-4000-a100-000000000004', 'freela.cat@teste.invalid');

INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status, custom_permissions) VALUES
  ('00000000-0000-4000-c100-000000000001', '00000000-0000-4000-a100-000000000001', 'TESTE Admin', 'admin.cat@teste.invalid', 'admin', 'ativo', '{}'),
  ('00000000-0000-4000-c100-000000000002', '00000000-0000-4000-a100-000000000002', 'TESTE Financeiro', 'financeiro.cat@teste.invalid', 'producao', 'ativo', '{"financeiro_admin": true}'),
  ('00000000-0000-4000-c100-000000000003', '00000000-0000-4000-a100-000000000003', 'TESTE Producao', 'producao.cat@teste.invalid', 'producao', 'ativo', '{}'),
  ('00000000-0000-4000-c100-000000000004', '00000000-0000-4000-a100-000000000004', 'TESTE Freela', 'freela.cat@teste.invalid', 'freela', 'ativo', '{"financeiro_admin": true}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.projects (id, name) VALUES
  ('00000000-0000-4000-d100-0000000000a1', 'TESTE Projeto Um'),
  ('00000000-0000-4000-d100-0000000000a2', 'TESTE Projeto Dois'),
  ('00000000-0000-4000-d100-0000000000a3', 'TESTE Projeto Apagado');

INSERT INTO public.bank_imports (id, filename, formato, novas, duplicadas) VALUES
  ('00000000-0000-4000-e100-0000000000f1', 'teste.csv', 'csv', 1, 0);

CREATE FUNCTION pg_temp.nova(p_n int, p_data date, p_quem text, p_valor numeric, p_extra_descricao text DEFAULT 'Boleto pago') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.bank_transactions (id, data, descricao, tipo, identificacao, valor, origem, hash_dedup)
  VALUES (('00000000-0000-4000-b100-' || lpad(p_n::text, 12, '0'))::uuid, p_data, p_extra_descricao,
          CASE WHEN p_valor >= 0 THEN 'credito' ELSE 'debito' END, p_quem, p_valor, 'extrato', 'teste-cat-' || p_n);
$$;

SELECT pg_temp.nova(1, '2099-01-05', 'INTERMEDIÁRIO TESTE', -1000);
SELECT pg_temp.nova(2, '2099-01-06', 'Intermediario Teste', -300);
SELECT pg_temp.nova(3, '2099-01-07', 'intermediario teste', -500);
SELECT pg_temp.nova(4, '2099-01-08', 'FORNECEDOR TESTE A', -200);
SELECT pg_temp.nova(5, '2099-01-09', 'FORNECEDOR TESTE A', 200);
SELECT pg_temp.nova(6, '2099-01-10', 'FORNECEDOR TESTE A', -201);
SELECT pg_temp.nova(7, '2099-01-11', 'FORNECEDOR TESTE A', -202);
SELECT pg_temp.nova(8, '2099-02-01', 'FORNECEDOR TESTE A', -203);
SELECT pg_temp.nova(9, '2099-01-12', 'FREELA TESTE', -50, 'Transf Pix enviada');
SELECT pg_temp.nova(10, '2099-01-13', 'FREELA TESTE', -60, 'Transf Pix enviada');

UPDATE public.bank_transactions SET categoria_despesa = 'Impostos', categoria_despesa_origem = 'manual' WHERE id = '00000000-0000-4000-b100-000000000006';
UPDATE public.bank_transactions SET categoria_despesa = NULL, categoria_despesa_origem = 'manual' WHERE id = '00000000-0000-4000-b100-000000000007';
UPDATE public.bank_transactions SET project_id = '00000000-0000-4000-d100-0000000000a2' WHERE id = '00000000-0000-4000-b100-000000000010';
UPDATE public.bank_transactions SET import_id = '00000000-0000-4000-e100-0000000000f1' WHERE id = '00000000-0000-4000-b100-000000000008';

-- ============================================================================
-- (A) colunas e CHECKs
-- ============================================================================
SELECT pg_temp.confere((SELECT count(*) = 2 FROM information_schema.columns WHERE table_schema = 'public'
  AND table_name = 'bank_transactions' AND column_name IN ('categoria_despesa', 'categoria_despesa_origem')), 'colunas novas');
SELECT pg_temp.deve_falhar($q$UPDATE public.bank_transactions SET categoria_despesa = 'Qualquer' WHERE hash_dedup = 'teste-cat-1'$q$, '23514', 'categoria fora da lista');
SELECT pg_temp.deve_falhar($q$UPDATE public.bank_transactions SET categoria_despesa_origem = 'robo' WHERE hash_dedup = 'teste-cat-1'$q$, '23514', 'origem fora da lista');
SELECT pg_temp.confere((SELECT count(*) = 2 FROM pg_indexes WHERE schemaname = 'public'
  AND indexname IN ('idx_bank_tx_sem_categoria_despesa', 'idx_bank_tx_categoria_despesa')), 'índices');

-- ============================================================================
-- (B) RLS, policies e grants
-- ============================================================================
SELECT pg_temp.confere((SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN
  ('public.regras_categorizacao'::regclass, 'public.fechamentos_mensais'::regclass)), 'RLS ligada');
SELECT pg_temp.confere((SELECT count(*) = 2 FROM pg_policies WHERE schemaname = 'public'
  AND tablename IN ('regras_categorizacao', 'fechamentos_mensais')
  AND qual LIKE '%pode_ver_financeiro%' AND with_check LIKE '%pode_ver_financeiro%'), 'uma policy de financeiro em cada tabela');

SELECT pg_temp.confere(NOT has_table_privilege('anon', t, p), 'anon sem ' || p || ' em ' || t)
  FROM unnest(ARRAY['public.regras_categorizacao', 'public.fechamentos_mensais']) t,
       unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p;
SELECT pg_temp.confere(NOT has_function_privilege('anon', f, 'EXECUTE'), 'anon sem EXECUTE em ' || f)
  FROM unnest(ARRAY[
    'public.aplicar_regras_categorizacao(uuid, date, date)',
    'public.previa_regras_categorizacao(uuid, date, date)',
    'public.regras_categorizacao_casadas(uuid, date, date)',
    'public.fn_texto_para_regra(text)',
    'public.fn_regra_categorizacao_sem_acao()']) f;
SELECT pg_temp.confere((SELECT bool_and(NOT prosecdef) FROM pg_proc WHERE oid IN (
  'public.aplicar_regras_categorizacao(uuid, date, date)'::regprocedure,
  'public.previa_regras_categorizacao(uuid, date, date)'::regprocedure,
  'public.regras_categorizacao_casadas(uuid, date, date)'::regprocedure)), 'funções SECURITY INVOKER');

-- ============================================================================
-- (C) quem vê e quem não vê
-- ============================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.como('00000000-0000-4000-a100-000000000001');
INSERT INTO public.regras_categorizacao (id, contraparte, sentido, valor_min, valor_max, categoria_despesa, prioridade) VALUES
  ('00000000-0000-4000-f100-000000000001', 'intermediário teste', 'saida', 1000, 1000, 'Aluguel/estrutura', 10),
  ('00000000-0000-4000-f100-000000000002', 'INTERMEDIARIO  TESTE', 'saida', 300, 300, 'Contabilidade', 10),
  -- mesma prioridade: a com faixa de valor vence a sem faixa
  ('00000000-0000-4000-f100-000000000003', 'fornecedor teste', 'saida', NULL, NULL, 'Outros', 50),
  ('00000000-0000-4000-f100-000000000004', 'fornecedor teste', 'saida', 200, 200, 'Telefonia/internet', 50),
  ('00000000-0000-4000-f100-000000000005', 'fornecedor teste', 'entrada', NULL, NULL, 'Receita', 50);
INSERT INTO public.regras_categorizacao (id, padrao_descricao, contraparte, project_id, categoria_despesa, prioridade) VALUES
  ('00000000-0000-4000-f100-000000000006', 'pix enviada', NULL, '00000000-0000-4000-d100-0000000000a1', NULL, 1),
  ('00000000-0000-4000-f100-000000000007', NULL, 'freela teste', NULL, 'Freelancers', 2);
INSERT INTO public.regras_categorizacao (id, contraparte, categoria_despesa, prioridade, ativa) VALUES
  ('00000000-0000-4000-f100-000000000008', 'teste', 'Tarifas bancárias', 0, false);
INSERT INTO public.fechamentos_mensais (mes, saldo_inicial, saldo_final, entradas, saidas, status) VALUES ('2099-01-01', 1, 1, 0, 0, 'fechado');

SELECT pg_temp.como('00000000-0000-4000-a100-000000000002');
SELECT pg_temp.confere((SELECT count(*) >= 8 FROM public.regras_categorizacao), 'financeiro_admin vê as regras');
SELECT pg_temp.confere((SELECT count(*) = 1 FROM public.fechamentos_mensais WHERE mes = '2099-01-01'), 'financeiro_admin vê o fechamento');
UPDATE public.fechamentos_mensais SET status = 'aberto' WHERE mes = '2099-01-01';
SELECT pg_temp.confere((SELECT status = 'aberto' FROM public.fechamentos_mensais WHERE mes = '2099-01-01'), 'financeiro_admin reabre');

-- produção sem a permissão e freela (mesmo com a chave): nada
DO $$
DECLARE
  quem uuid;
  linhas int;
BEGIN
  FOREACH quem IN ARRAY ARRAY['00000000-0000-4000-a100-000000000003', '00000000-0000-4000-a100-000000000004']::uuid[] LOOP
    PERFORM pg_temp.como(quem);
    PERFORM pg_temp.confere((SELECT count(*) = 0 FROM public.regras_categorizacao), 'não vê regras ' || quem);
    PERFORM pg_temp.confere((SELECT count(*) = 0 FROM public.fechamentos_mensais), 'não vê fechamentos ' || quem);
    PERFORM pg_temp.deve_falhar($q$INSERT INTO public.regras_categorizacao (contraparte, categoria_despesa) VALUES ('x', 'Outros')$q$, '42501', 'não cria regra ' || quem);
    PERFORM pg_temp.deve_falhar($q$INSERT INTO public.fechamentos_mensais (mes) VALUES ('2099-03-01')$q$, '42501', 'não cria fechamento ' || quem);
    UPDATE public.regras_categorizacao SET ativa = false WHERE true;
    GET DIAGNOSTICS linhas = ROW_COUNT;
    PERFORM pg_temp.confere(linhas = 0, 'não altera regras ' || quem);
    PERFORM pg_temp.confere(public.previa_regras_categorizacao(NULL, '2099-01-01', '2099-12-31') = 0, 'prévia vazia ' || quem);
    PERFORM pg_temp.confere(public.aplicar_regras_categorizacao(NULL, '2099-01-01', '2099-12-31') = 0, 'aplicar não muda nada ' || quem);
  END LOOP;
END $$;

SELECT pg_temp.como(NULL);
SET LOCAL ROLE anon;
SELECT pg_temp.deve_falhar('SELECT count(*) FROM public.regras_categorizacao', '42501', 'anon não lê regras');
SELECT pg_temp.deve_falhar('SELECT count(*) FROM public.fechamentos_mensais', '42501', 'anon não lê fechamentos');
SELECT pg_temp.deve_falhar('SELECT public.aplicar_regras_categorizacao()', '42501', 'anon não aplica regras');

-- ============================================================================
-- (D) aplicação das regras
-- ============================================================================
SET LOCAL ROLE authenticated;
SELECT pg_temp.como('00000000-0000-4000-a100-000000000002');

-- só as linhas de uma importação
SELECT pg_temp.igual(public.previa_regras_categorizacao('00000000-0000-4000-e100-0000000000f1')::text, '1', 'prévia da importação');
SELECT pg_temp.igual(public.aplicar_regras_categorizacao('00000000-0000-4000-e100-0000000000f1')::text, '1', 'aplica na importação');
SELECT pg_temp.igual(pg_temp.mov(8), 'Outros|regra|-', 'linha da importação');
SELECT pg_temp.igual(pg_temp.mov(4), '-|-|-', 'fora da importação continua vazia');

-- por período (1, 2, 4, 5, 9, 10; a 3 não casa a faixa, 6 e 7 são manuais, 8 já está preenchida)
SELECT pg_temp.igual(public.previa_regras_categorizacao(NULL, '2099-01-01', '2099-12-31')::text, '6', 'prévia do período');
SELECT pg_temp.igual(public.aplicar_regras_categorizacao(NULL, '2099-01-01', '2099-12-31')::text, '6', 'aplica o mesmo número da prévia');
SELECT pg_temp.igual(pg_temp.mov(1), 'Aluguel/estrutura|regra|-', 'faixa de valor: um destino');
SELECT pg_temp.igual(pg_temp.mov(2), 'Contabilidade|regra|-', 'faixa de valor: outro destino, sem acento e sem caixa');
SELECT pg_temp.igual(pg_temp.mov(3), '-|-|-', 'valor fora das faixas fica vazio');
SELECT pg_temp.igual(pg_temp.mov(4), 'Telefonia/internet|regra|-', 'empate de prioridade: com faixa vence');
SELECT pg_temp.igual(pg_temp.mov(5), 'Receita|regra|-', 'sentido: entrada não cai na regra de saída');
SELECT pg_temp.igual(pg_temp.mov(6), 'Impostos|manual|-', 'não sobrescreve manual');
SELECT pg_temp.igual(pg_temp.mov(7), '-|manual|-', 'limpo pela tela continua limpo');
SELECT pg_temp.igual(pg_temp.mov(9), 'Freelancers|regra|a1', 'projeto de uma regra, categoria de outra');
SELECT pg_temp.igual(pg_temp.mov(10), 'Freelancers|regra|a2', 'projeto já preenchido não muda');

SELECT pg_temp.igual(public.aplicar_regras_categorizacao(NULL, '2099-01-01', '2099-12-31')::text, '0', 'repetir não muda nada');

-- ============================================================================
-- (E) travas das regras e do fechamento
-- ============================================================================
SELECT pg_temp.deve_falhar($q$INSERT INTO public.regras_categorizacao (categoria_despesa) VALUES ('Outros')$q$, '23514', 'sem critério');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.regras_categorizacao (contraparte, categoria_despesa) VALUES ('  ', 'Outros')$q$, '23514', 'contraparte em branco');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.regras_categorizacao (contraparte) VALUES ('x')$q$, '23514', 'sem ação');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.regras_categorizacao (contraparte, categoria_despesa, valor_min, valor_max) VALUES ('x', 'Outros', 10, 5)$q$, '23514', 'faixa invertida');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.regras_categorizacao (contraparte, categoria_despesa, valor_min) VALUES ('x', 'Outros', -1)$q$, '23514', 'valor negativo');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.regras_categorizacao (contraparte, categoria_despesa, sentido) VALUES ('x', 'Outros', 'debito')$q$, '23514', 'sentido inválido');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.fechamentos_mensais (mes) VALUES ('2099-02-02')$q$, '23514', 'mês fora do dia 1');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.fechamentos_mensais (mes) VALUES ('2099-01-01')$q$, '23505', 'mês repetido');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.fechamentos_mensais (mes, status) VALUES ('2099-04-01', 'pago')$q$, '23514', 'status inválido');

-- apagar o projeto de uma regra que só preenchia projeto não pode travar: a regra é desativada
RESET ROLE;
INSERT INTO public.regras_categorizacao (id, contraparte, project_id) VALUES
  ('00000000-0000-4000-f100-000000000009', 'so projeto', '00000000-0000-4000-d100-0000000000a3');
DELETE FROM public.projects WHERE id = '00000000-0000-4000-d100-0000000000a3';
SELECT pg_temp.confere((SELECT project_id IS NULL AND NOT ativa FROM public.regras_categorizacao
  WHERE id = '00000000-0000-4000-f100-000000000009'), 'regra sem ação é desativada');

DO $$ BEGIN RAISE NOTICE 'TODOS OS TESTES PASSARAM'; END $$;

ROLLBACK;
