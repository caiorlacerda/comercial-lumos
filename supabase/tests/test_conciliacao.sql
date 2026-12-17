-- supabase/tests/test_conciliacao.sql
-- Teste da migration 2026121800_conciliacao_projetos_movimentacoes.sql (conciliação Projetos x Movimentações):
--   (A) aceita entrada -> parcela e saída -> custo;
--   (B) recusa entrada -> custo, saída -> parcela, valor <= 0, os dois alvos ou nenhum, e duplicata;
--   (C) recusa soma acima da movimentação, da parcela e do custo (tolerância R$ 0,01);
--   (D) recusa movimentação de um projeto ligada a item de OUTRO projeto; aceita item sem projeto;
--   (E) 1 PIX quita 2 parcelas e 1 parcela é paga em 2 PIX;
--   (F) ON DELETE CASCADE: apagar a movimentação (ou a parcela) leva as ligações junto;
--   (G) RLS ligada, policy de financeiro, anon sem acesso e authenticated com acesso;
--   (H) a vw_conciliacao_projeto devolve os números esperados para um projeto fictício;
--   (I) as tabelas existentes não mudaram: sem colunas novas e com a mesma contagem de linhas.
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): NÃO persiste nenhum dado.
-- Dados fictícios, com UUIDs fixos (prefixo 00000000-0000-4000-e100-). Pré-requisito: migration 2026121800 aplicada.
-- ATENÇÃO: os dados de teste entram em tabelas que têm triggers próprios (projects, receivables, project_costs...).
-- Eles rodam dentro da transação e são desfeitos junto, mas o ideal é rodar este teste numa branch/banco de teste.
-- Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_conciliacao.sql
-- (ou colar no SQL Editor). Qualquer problema interrompe com "FALHOU: ...".
-- No psql, o fim com sucesso mostra "TODOS OS TESTES PASSARAM"; no SQL Editor, terminar sem erro é passar.

BEGIN;

CREATE FUNCTION pg_temp.confere(p_ok boolean, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_rotulo; END IF;
END $$;

-- O comando tem de falhar com exatamente o SQLSTATE esperado (23514 = CHECK/validação, 23505 = UNIQUE).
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

-- Foto das tabelas existentes ANTES de qualquer dado do teste (contagens e colunas).
CREATE TEMP TABLE foto_antes AS
SELECT 'bank_transactions' AS tabela, (SELECT count(*) FROM public.bank_transactions) AS linhas,
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bank_transactions') AS colunas
UNION ALL SELECT 'receivables', (SELECT count(*) FROM public.receivables),
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'receivables')
UNION ALL SELECT 'project_costs', (SELECT count(*) FROM public.project_costs),
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'project_costs');

-- ============================================================================
-- Dados fictícios (UUIDs fixos)
-- ============================================================================
-- projetos: P1 e P2 (de teste), PV (do teste da view)
INSERT INTO public.projects (id, name) VALUES
  ('00000000-0000-4000-e100-0000000000a1', 'TESTE Projeto Um'),
  ('00000000-0000-4000-e100-0000000000a2', 'TESTE Projeto Dois'),
  ('00000000-0000-4000-e100-0000000000a3', 'TESTE Projeto da View');

-- movimentações: créditos (+) e débitos (−), uns sem projeto e outros ligados a um
INSERT INTO public.bank_transactions (id, data, descricao, tipo, identificacao, valor, project_id, origem, hash_dedup) VALUES
  ('00000000-0000-4000-e100-0000000000b1', '2026-06-10', 'TESTE credito 10000 sem projeto', 'credito', 'CLIENTE TESTE UM', 10000, NULL, 'extrato', 'teste-conc-b1'),
  ('00000000-0000-4000-e100-0000000000b2', '2026-06-11', 'TESTE credito 5000 projeto 1',     'credito', 'CLIENTE TESTE UM',  5000, '00000000-0000-4000-e100-0000000000a1', 'extrato', 'teste-conc-b2'),
  ('00000000-0000-4000-e100-0000000000b3', '2026-06-12', 'TESTE debito 800 sem projeto',     'debito',  'FORNECEDOR TESTE', -800, NULL, 'extrato', 'teste-conc-b3'),
  ('00000000-0000-4000-e100-0000000000b4', '2026-06-13', 'TESTE debito 300 projeto 2',      'debito',  'FORNECEDOR TESTE', -300, '00000000-0000-4000-e100-0000000000a2', 'extrato', 'teste-conc-b4'),
  ('00000000-0000-4000-e100-0000000000b5', '2026-06-14', 'TESTE credito 6000 sem projeto',   'credito', 'CLIENTE TESTE DOIS', 6000, NULL, 'extrato', 'teste-conc-b5'),
  ('00000000-0000-4000-e100-0000000000b6', '2026-06-15', 'TESTE debito 1000 sem projeto',    'debito',  'FORNECEDOR TESTE', -1000, NULL, 'extrato', 'teste-conc-b6'),
  ('00000000-0000-4000-e100-0000000000b7', '2026-06-16', 'TESTE credito 4000 sem projeto',   'credito', 'CLIENTE TESTE UM', 4000, NULL, 'extrato', 'teste-conc-b7'),
  -- o extrato "vai até" aqui (usado pela view para saber o que ainda aguarda extrato)
  ('00000000-0000-4000-e100-0000000000bf', '2026-11-30', 'TESTE ultimo extrato', 'credito', 'TESTE', 1, NULL, 'extrato', 'teste-conc-bf');

-- parcelas a receber
INSERT INTO public.receivables (id, description, total_amount, received_amount, status, due_date, received_at, project_id, parcela_numero, parcela_total) VALUES
  ('00000000-0000-4000-e100-0000000000c1', 'TESTE parcela 1 de projeto 1',  6000, 6000, 'recebido',   '2026-06-05', '2026-06-10 12:00-03', '00000000-0000-4000-e100-0000000000a1', 1, 2),
  ('00000000-0000-4000-e100-0000000000c2', 'TESTE parcela 2 de projeto 1',  4000,    0, 'nf_emitida', '2026-07-05', NULL,                  '00000000-0000-4000-e100-0000000000a1', 2, 2),
  ('00000000-0000-4000-e100-0000000000c3', 'TESTE parcela sem projeto',     1000,    0, 'aguardando', '2026-07-10', NULL,                  NULL, 1, 1),
  ('00000000-0000-4000-e100-0000000000c4', 'TESTE parcela do projeto 2',    2000,    0, 'aguardando', '2026-07-10', NULL,                  '00000000-0000-4000-e100-0000000000a2', 1, 1);

-- custos de projeto
INSERT INTO public.project_costs (id, description, amount, cost_date, category, status, paid_at, project_id) VALUES
  ('00000000-0000-4000-e100-0000000000d1', 'TESTE custo 800 do projeto 1',  800, '2026-06-01', 'equipe', 'pago', '2026-06-12 12:00-03', '00000000-0000-4000-e100-0000000000a1'),
  ('00000000-0000-4000-e100-0000000000d2', 'TESTE custo 300 do projeto 2',  300, '2026-06-01', 'equipe', 'pago', '2026-06-13 12:00-03', '00000000-0000-4000-e100-0000000000a2'),
  ('00000000-0000-4000-e100-0000000000d3', 'TESTE custo 1000 sem projeto', 1000, '2026-06-01', 'equipe', 'pago', '2026-06-15 12:00-03', NULL);

-- ============================================================================
-- (A) aceita entrada -> parcela e saída -> custo
-- ============================================================================
INSERT INTO public.conciliacoes (id, bank_transaction_id, receivable_id, valor, origem) VALUES
  ('00000000-0000-4000-e100-0000000001a1', '00000000-0000-4000-e100-0000000000b2', '00000000-0000-4000-e100-0000000000c1', 1000, 'sugestao');
INSERT INTO public.conciliacoes (id, bank_transaction_id, project_cost_id, valor) VALUES
  ('00000000-0000-4000-e100-0000000001a2', '00000000-0000-4000-e100-0000000000b3', '00000000-0000-4000-e100-0000000000d1', 800);
SELECT pg_temp.confere((SELECT count(*) FROM public.conciliacoes) = 2, 'aceita crédito->parcela e débito->custo');
SELECT pg_temp.confere((SELECT origem FROM public.conciliacoes WHERE id = '00000000-0000-4000-e100-0000000001a2') = 'manual', 'origem padrão é manual');
DELETE FROM public.conciliacoes; -- (volta ao zero para os próximos testes)

-- ============================================================================
-- (B) sinal, valor, alvo e duplicata
-- ============================================================================
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, project_cost_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000d1', 100)$q$,
  '23514', 'recusa crédito -> custo');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b3', '00000000-0000-4000-e100-0000000000c1', 100)$q$,
  '23514', 'recusa débito -> parcela');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c1', 0)$q$,
  '23514', 'recusa valor zero');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c1', -5)$q$,
  '23514', 'recusa valor negativo');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, project_cost_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c1', '00000000-0000-4000-e100-0000000000d1', 100)$q$,
  '23514', 'recusa os dois alvos');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', 100)$q$,
  '23514', 'recusa nenhum alvo');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor, origem) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c1', 100, 'automatica')$q$,
  '23514', 'recusa origem inválida');

INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c1', 100);
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c1', 50)$q$,
  '23505', 'recusa duplicata movimentação+parcela');
INSERT INTO public.conciliacoes (bank_transaction_id, project_cost_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b3', '00000000-0000-4000-e100-0000000000d1', 100);
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, project_cost_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b3', '00000000-0000-4000-e100-0000000000d1', 50)$q$,
  '23505', 'recusa duplicata movimentação+custo');
DELETE FROM public.conciliacoes;

-- ============================================================================
-- (C) soma acima da movimentação, da parcela e do custo
-- ============================================================================
-- movimentação b2 vale 5000: 3000 + 2000 cabe; mais R$ 0,01 passa; a tolerância de R$ 0,01 vale no limite
INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b2', '00000000-0000-4000-e100-0000000000c1', 3000);
INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b2', '00000000-0000-4000-e100-0000000000c2', 2000);
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b2', '00000000-0000-4000-e100-0000000000c3', 0.02)$q$,
  '23514', 'recusa soma acima da movimentação');
INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b2', '00000000-0000-4000-e100-0000000000c3', 0.01);
SELECT pg_temp.confere((SELECT sum(valor) FROM public.conciliacoes WHERE bank_transaction_id = '00000000-0000-4000-e100-0000000000b2') = 5000.01, 'tolerância de R$ 0,01 na movimentação');
DELETE FROM public.conciliacoes;

-- parcela c1 vale 6000 (recebida): 5000 da b5... a b1 (10000) pode dar 6000, e 0,02 a mais na parcela não
INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c1', 6000);
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b5', '00000000-0000-4000-e100-0000000000c1', 0.02)$q$,
  '23514', 'recusa soma acima da parcela');
-- custo d1 vale 800: b3 vale 800, b6 vale 1000; 800 em b3 já fecha o custo; b6 não pode somar acima do custo
INSERT INTO public.conciliacoes (bank_transaction_id, project_cost_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b3', '00000000-0000-4000-e100-0000000000d1', 800);
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, project_cost_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b6', '00000000-0000-4000-e100-0000000000d1', 0.02)$q$,
  '23514', 'recusa soma acima do custo');
-- UPDATE também é validado: subir o valor para além da parcela é recusado
SELECT pg_temp.deve_falhar($q$UPDATE public.conciliacoes SET valor = 6000.50 WHERE receivable_id = '00000000-0000-4000-e100-0000000000c1'$q$,
  '23514', 'recusa UPDATE que estoura a parcela');
DELETE FROM public.conciliacoes;

-- ============================================================================
-- (D) projeto: movimentação de um projeto não liga a item de outro; item sem projeto passa
-- ============================================================================
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b2', '00000000-0000-4000-e100-0000000000c4', 100)$q$,
  '23514', 'recusa movimentação do projeto 1 com parcela do projeto 2');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, project_cost_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b4', '00000000-0000-4000-e100-0000000000d1', 100)$q$,
  '23514', 'recusa movimentação do projeto 2 com custo do projeto 1');
INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b2', '00000000-0000-4000-e100-0000000000c3', 100); -- parcela sem projeto: passa
INSERT INTO public.conciliacoes (bank_transaction_id, project_cost_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b4', '00000000-0000-4000-e100-0000000000d3', 100); -- custo sem projeto: passa
INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c4', 100); -- movimentação sem projeto: passa
SELECT pg_temp.confere((SELECT count(*) FROM public.conciliacoes) = 3, 'item ou movimentação sem projeto passam');
DELETE FROM public.conciliacoes;

-- ============================================================================
-- (E) 1 PIX -> 2 parcelas (num INSERT só) e 1 parcela -> 2 PIX
-- ============================================================================
-- b1 (10000) quita c1 (6000) e c2 (4000) juntas; a soma de 10000 fecha exatamente a movimentação
INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES
  ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c1', 6000),
  ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c2', 4000);
SELECT pg_temp.confere((SELECT count(*) FROM public.conciliacoes WHERE bank_transaction_id = '00000000-0000-4000-e100-0000000000b1') = 2, '1 PIX quita 2 parcelas');
SELECT pg_temp.deve_falhar($q$INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b1', '00000000-0000-4000-e100-0000000000c3', 1)$q$,
  '23514', 'a movimentação de 10000 já está toda atribuída');
DELETE FROM public.conciliacoes;
-- c1 (6000) paga em 2 PIX: b2 (5000) + b5 (6000, só 1000 dela)
INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES
  ('00000000-0000-4000-e100-0000000000b2', '00000000-0000-4000-e100-0000000000c1', 5000),
  ('00000000-0000-4000-e100-0000000000b5', '00000000-0000-4000-e100-0000000000c1', 1000);
SELECT pg_temp.confere((SELECT sum(valor) FROM public.conciliacoes WHERE receivable_id = '00000000-0000-4000-e100-0000000000c1') = 6000, '1 parcela paga em 2 PIX');

-- ============================================================================
-- (F) ON DELETE CASCADE
-- ============================================================================
DELETE FROM public.bank_transactions WHERE id = '00000000-0000-4000-e100-0000000000b5';
SELECT pg_temp.confere((SELECT count(*) FROM public.conciliacoes WHERE bank_transaction_id = '00000000-0000-4000-e100-0000000000b5') = 0, 'apagar a movimentação leva a ligação junto');
SELECT pg_temp.confere((SELECT count(*) FROM public.conciliacoes) = 1, 'a outra ligação da parcela continua');
DELETE FROM public.receivables WHERE id = '00000000-0000-4000-e100-0000000000c1';
SELECT pg_temp.confere((SELECT count(*) FROM public.conciliacoes) = 0, 'apagar a parcela leva as ligações junto');
INSERT INTO public.conciliacoes (bank_transaction_id, project_cost_id, valor) VALUES ('00000000-0000-4000-e100-0000000000b3', '00000000-0000-4000-e100-0000000000d1', 800);
DELETE FROM public.project_costs WHERE id = '00000000-0000-4000-e100-0000000000d1';
SELECT pg_temp.confere((SELECT count(*) FROM public.conciliacoes) = 0, 'apagar o custo leva a ligação junto');

-- ============================================================================
-- (G) RLS e permissões
-- ============================================================================
SELECT pg_temp.confere((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.conciliacoes'::regclass), 'RLS ligada');
SELECT pg_temp.confere(EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'conciliacoes'
                                AND policyname = 'conciliacoes_financeiro' AND cmd = 'ALL' AND roles = '{authenticated}'
                                AND qual ILIKE '%pode_ver_financeiro%' AND with_check ILIKE '%pode_ver_financeiro%'), 'policy usa pode_ver_financeiro()');
SELECT pg_temp.confere((SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'conciliacoes') = 1, 'uma policy só');
SELECT pg_temp.confere(NOT has_table_privilege('anon', 'public.conciliacoes', 'SELECT'), 'anon não lê');
SELECT pg_temp.confere(NOT has_table_privilege('anon', 'public.conciliacoes', 'INSERT'), 'anon não grava');
SELECT pg_temp.confere(NOT has_table_privilege('anon', 'public.vw_conciliacao_projeto', 'SELECT'), 'anon não lê a view');
SELECT pg_temp.confere(has_table_privilege('authenticated', 'public.conciliacoes', 'SELECT')
                   AND has_table_privilege('authenticated', 'public.conciliacoes', 'INSERT')
                   AND has_table_privilege('authenticated', 'public.conciliacoes', 'UPDATE')
                   AND has_table_privilege('authenticated', 'public.conciliacoes', 'DELETE'), 'authenticated tem CRUD (a RLS decide quem)');
SELECT pg_temp.confere(has_table_privilege('authenticated', 'public.vw_conciliacao_projeto', 'SELECT'), 'authenticated lê a view');
SELECT pg_temp.confere((SELECT reloptions::text FROM pg_class WHERE oid = 'public.vw_conciliacao_projeto'::regclass) LIKE '%security_invoker=true%', 'view com security_invoker');

-- ============================================================================
-- (H) vw_conciliacao_projeto para o projeto fictício PV
-- ============================================================================
INSERT INTO public.bank_transactions (id, data, descricao, tipo, identificacao, valor, project_id, origem, hash_dedup) VALUES
  ('00000000-0000-4000-e100-000000000e01', '2026-06-10', 'TESTE view entrada 1000 do projeto', 'credito', 'CLIENTE VIEW', 1000, '00000000-0000-4000-e100-0000000000a3', 'extrato', 'teste-conc-e01'),
  ('00000000-0000-4000-e100-000000000e02', '2026-06-11', 'TESTE view saída 300 do projeto',    'debito',  'FORNECEDOR VIEW', -300, '00000000-0000-4000-e100-0000000000a3', 'extrato', 'teste-conc-e02'),
  ('00000000-0000-4000-e100-000000000e03', '2026-06-11', 'TESTE view saída 120 sem projeto',   'debito',  'FORNECEDOR VIEW', -120, NULL, 'extrato', 'teste-conc-e03'),
  ('00000000-0000-4000-e100-000000000e04', '2026-06-11', 'TESTE view saída 50 sem projeto',    'debito',  'FORNECEDOR VIEW', -50, NULL, 'extrato', 'teste-conc-e04');

INSERT INTO public.receivables (id, description, total_amount, received_amount, status, due_date, received_at, project_id, parcela_numero, parcela_total) VALUES
  ('00000000-0000-4000-e100-000000000f01', 'TESTE view parcela conciliada',   1000, 1000, 'recebido',   '2026-06-05', '2026-06-10 12:00-03', '00000000-0000-4000-e100-0000000000a3', 1, 4),
  ('00000000-0000-4000-e100-000000000f02', 'TESTE view parcela sem extrato',   500,  500, 'recebido',   '2026-06-05', '2026-06-12 12:00-03', '00000000-0000-4000-e100-0000000000a3', 2, 4),
  ('00000000-0000-4000-e100-000000000f03', 'TESTE view parcela data futura',   700,  700, 'recebido',   '2026-06-05', now() + interval '30 days', '00000000-0000-4000-e100-0000000000a3', 3, 4),
  ('00000000-0000-4000-e100-000000000f04', 'TESTE view parcela em aberto',     900,    0, 'nf_emitida', '2026-08-05', NULL, '00000000-0000-4000-e100-0000000000a3', 4, 4);
INSERT INTO public.project_costs (id, description, amount, cost_date, category, status, paid_at, project_id) VALUES
  ('00000000-0000-4000-e100-000000000a01', 'TESTE view custo conciliado',  300, '2026-06-01', 'equipe', 'pago',     '2026-06-11 12:00-03', '00000000-0000-4000-e100-0000000000a3'),
  ('00000000-0000-4000-e100-000000000a02', 'TESTE view custo parcial',     200, '2026-06-01', 'equipe', 'pago',     '2026-06-11 12:00-03', '00000000-0000-4000-e100-0000000000a3'),
  ('00000000-0000-4000-e100-000000000a03', 'TESTE view custo pendente',     50, '2026-06-01', 'equipe', 'pendente', NULL,                  '00000000-0000-4000-e100-0000000000a3');

INSERT INTO public.conciliacoes (bank_transaction_id, receivable_id, valor) VALUES
  ('00000000-0000-4000-e100-000000000e01', '00000000-0000-4000-e100-000000000f01', 1000);
INSERT INTO public.conciliacoes (bank_transaction_id, project_cost_id, valor) VALUES
  ('00000000-0000-4000-e100-000000000e02', '00000000-0000-4000-e100-000000000a01', 300),
  ('00000000-0000-4000-e100-000000000e03', '00000000-0000-4000-e100-000000000a02', 120),
  ('00000000-0000-4000-e100-000000000e04', '00000000-0000-4000-e100-000000000a03', 50);

SELECT pg_temp.confere((SELECT count(*) FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1, 'a view tem uma linha por projeto');
SELECT pg_temp.confere((SELECT count(*) FROM public.vw_conciliacao_projeto) = (SELECT count(*) FROM public.projects), 'a view tem uma linha para cada projeto');
SELECT pg_temp.confere((SELECT recebido_projeto FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 2200, 'view: recebido_projeto = 1000+500+700');
SELECT pg_temp.confere((SELECT recebido_conciliado FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1000, 'view: recebido_conciliado');
SELECT pg_temp.confere((SELECT entradas_vinculadas FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1000, 'view: entradas_vinculadas');
SELECT pg_temp.confere((SELECT recebido_comparavel FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1500, 'view: recebido_comparavel exclui a data futura');
SELECT pg_temp.confere((SELECT parcelas_recebidas_sem_extrato FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1, 'view: 1 parcela recebida sem extrato');
SELECT pg_temp.confere((SELECT parcelas_data_futura FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1, 'view: 1 parcela com data futura');
SELECT pg_temp.confere((SELECT parcelas_parciais FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 0, 'view: nenhuma parcela parcial');
SELECT pg_temp.confere((SELECT pago_projeto FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 500, 'view: pago_projeto só conta os pagos (300+200)');
SELECT pg_temp.confere((SELECT pago_conciliado FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 420, 'view: pago_conciliado só nos pagos (300+120)');
SELECT pg_temp.confere((SELECT saidas_vinculadas FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 300, 'view: saidas_vinculadas em módulo');
SELECT pg_temp.confere((SELECT pago_comparavel FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 500, 'view: pago_comparavel');
SELECT pg_temp.confere((SELECT custos_pagos_sem_extrato FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 0, 'view: nenhum custo pago sem extrato');
SELECT pg_temp.confere((SELECT custos_parciais FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1, 'view: 1 custo conciliado só em parte');
SELECT pg_temp.confere((SELECT conciliacoes_em_custos_abertos FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1, 'view: 1 ligação em custo ainda pendente (extrato sem item)');
-- projeto sem nada: tudo zero (o PA1 não tem ligação nenhuma neste ponto)
SELECT pg_temp.confere((SELECT recebido_conciliado + pago_conciliado + parcelas_recebidas_sem_extrato FROM public.vw_conciliacao_projeto
                         WHERE project_id = '00000000-0000-4000-e100-0000000000a2') = 0, 'view: projeto sem ligação vem zerado');

-- A data depois do último extrato aguarda; só dá para afirmar se o extrato termina antes de hoje.
DO $$
DECLARE v_ultimo date := (SELECT max(data) FROM public.bank_transactions WHERE origem = 'extrato');
        v_hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF v_ultimo + 1 <= v_hoje - 1 THEN
    INSERT INTO public.receivables (id, description, total_amount, received_amount, status, due_date, received_at, project_id)
    VALUES ('00000000-0000-4000-e100-000000000f05', 'TESTE view parcela aguardando extrato', 100, 100, 'recebido', v_ultimo + 1, (v_ultimo + 1)::timestamptz + interval '12 hours',
            '00000000-0000-4000-e100-0000000000a3');
    PERFORM pg_temp.confere((SELECT parcelas_aguardando_extrato FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1,
      'view: parcela depois do último extrato aguarda o extrato (não vira sem extrato nem data futura)');
    PERFORM pg_temp.confere((SELECT recebido_comparavel FROM public.vw_conciliacao_projeto WHERE project_id = '00000000-0000-4000-e100-0000000000a3') = 1500,
      'view: a parcela que aguarda extrato fica fora do comparável');
  ELSE
    RAISE NOTICE 'extrato importado até hoje: pulei a checagem de "aguardando extrato"';
  END IF;
END $$;

-- ============================================================================
-- (I) as tabelas existentes não mudaram
-- ============================================================================
DELETE FROM public.conciliacoes;
DELETE FROM public.bank_transactions WHERE id::text LIKE '00000000-0000-4000-e100-%';
DELETE FROM public.receivables WHERE id::text LIKE '00000000-0000-4000-e100-%';
DELETE FROM public.project_costs WHERE id::text LIKE '00000000-0000-4000-e100-%';
DELETE FROM public.projects WHERE id::text LIKE '00000000-0000-4000-e100-%';
SELECT pg_temp.confere((SELECT count(*) FROM public.bank_transactions) = (SELECT linhas FROM foto_antes WHERE tabela = 'bank_transactions'), 'bank_transactions com a mesma contagem');
SELECT pg_temp.confere((SELECT count(*) FROM public.receivables) = (SELECT linhas FROM foto_antes WHERE tabela = 'receivables'), 'receivables com a mesma contagem');
SELECT pg_temp.confere((SELECT count(*) FROM public.project_costs) = (SELECT linhas FROM foto_antes WHERE tabela = 'project_costs'), 'project_costs com a mesma contagem');
SELECT pg_temp.confere((SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bank_transactions') = (SELECT colunas FROM foto_antes WHERE tabela = 'bank_transactions'), 'bank_transactions sem colunas novas');
SELECT pg_temp.confere((SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'receivables') = (SELECT colunas FROM foto_antes WHERE tabela = 'receivables'), 'receivables sem colunas novas');
SELECT pg_temp.confere((SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'project_costs') = (SELECT colunas FROM foto_antes WHERE tabela = 'project_costs'), 'project_costs sem colunas novas');
SELECT pg_temp.confere(NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                                    AND table_name IN ('bank_transactions', 'receivables', 'project_costs', 'projetos_financeiro', 'payables')
                                    AND (column_name ILIKE '%conciliac%' OR column_name ILIKE '%conciliado%' OR column_name = 'bank_transaction_id')),
                       'nenhuma coluna de conciliação nas tabelas existentes');

DO $$ BEGIN RAISE NOTICE 'TODOS OS TESTES PASSARAM'; END $$;
ROLLBACK;
