-- 2026121800_conciliacao_projetos_movimentacoes.sql
--
-- Financeiro, PR 3 da reforma (Conciliação assistida Projetos x Movimentações).
--
-- POR QUE
--   O Financeiro tem duas fontes de verdade: Projetos (o que a Lumos diz que recebeu/pagou) e Movimentações
--   (o extrato Cora, o que realmente entrou/saiu). Hoje não há nenhum elo entre as duas. Esta migration cria o elo:
--   cada movimentação do extrato pode ser ligada à parcela a receber (entrada) ou ao custo de projeto (saída) que ela quitou.
--   Quem liga é a pessoa, com um clique; nada é criado, alterado ou apagado sozinho.
--
-- O QUE FAZ (só cria objetos NOVOS)
--   1. public.conciliacoes: tabela N:N entre bank_transactions e (receivables | project_costs).
--      Permite 1 PIX quitar várias parcelas e 1 parcela paga em 2 PIX. `valor` é a parte da movimentação (em módulo)
--      atribuída àquele item.
--   2. public.fn_conciliacao_valida() + trigger conciliacoes_valida (BEFORE INSERT OR UPDATE): só valida, não escreve em
--      outras tabelas. Recusa, com mensagem em português:
--        a) entrada ligada a custo ou saída ligada a parcela (o sinal vem de bank_transactions.tipo);
--        b) soma conciliada de uma movimentação acima do valor dela (tolerância de R$ 0,01);
--        c) soma conciliada de uma parcela acima do valor dela, ou de um custo acima do valor dele (tolerância de R$ 0,01);
--        d) movimentação já ligada a um projeto e item de OUTRO projeto (item sem projeto passa).
--   3. RLS ligada, uma policy (pode_ver_financeiro(), a mesma de bank_transactions); anon sem acesso.
--   4. public.vw_conciliacao_projeto (security_invoker): uma linha por projeto com o que o projeto diz que recebeu/pagou
--      contra o que o extrato mostra, e as contagens de itens sem extrato. Usada pela coluna "Conciliação" de Projetos.
--
-- O QUE NÃO FAZ
--   - Nenhum ALTER, UPDATE, DELETE ou DROP em tabela existente. bank_transactions, receivables, project_costs,
--     projetos_financeiro e payables ficam exatamente como estão.
--   - Não mexe em reconciliar_recebimento() nem em reconciliacao_recebimento_log (outra coisa: acerto interno
--     projetos_financeiro x receivables). Tudo daqui leva "conciliacao" (com c) no nome para não confundir.
--   - Não marca parcela como recebida nem custo como pago; não cria movimentação; não preenche ligação antiga.
--
-- O app funciona SEM esta migration: sem a tabela, a tela de Movimentações, Projetos e o detalhe abrem normalmente,
-- escondem a conciliação e mostram um aviso discreto.
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
--
-- ROLLBACK (perde só as ligações feitas; nenhum dado de Projetos ou de Movimentações é tocado):
--     DROP VIEW IF EXISTS public.vw_conciliacao_projeto;
--     DROP TRIGGER IF EXISTS conciliacoes_valida ON public.conciliacoes;
--     DROP FUNCTION IF EXISTS public.fn_conciliacao_valida();
--     DROP TABLE IF EXISTS public.conciliacoes;

BEGIN;

-- ── 1. Tabela ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.conciliacoes (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_transaction_id uuid NOT NULL REFERENCES public.bank_transactions(id) ON DELETE CASCADE,
  receivable_id       uuid REFERENCES public.receivables(id) ON DELETE CASCADE,
  project_cost_id     uuid REFERENCES public.project_costs(id) ON DELETE CASCADE,
  valor               numeric(14,2) NOT NULL CONSTRAINT conciliacoes_valor_positivo CHECK (valor > 0),
  origem              text NOT NULL DEFAULT 'manual' CONSTRAINT conciliacoes_origem_valida CHECK (origem IN ('manual', 'sugestao')),
  observacao          text,
  created_by          uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conciliacoes_um_alvo CHECK ((receivable_id IS NOT NULL)::int + (project_cost_id IS NOT NULL)::int = 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS conciliacoes_mov_parcela_unica
  ON public.conciliacoes (bank_transaction_id, receivable_id) WHERE receivable_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS conciliacoes_mov_custo_unica
  ON public.conciliacoes (bank_transaction_id, project_cost_id) WHERE project_cost_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS conciliacoes_receivable_idx ON public.conciliacoes (receivable_id) WHERE receivable_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS conciliacoes_project_cost_idx ON public.conciliacoes (project_cost_id) WHERE project_cost_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS conciliacoes_bank_transaction_idx ON public.conciliacoes (bank_transaction_id);

-- ── 2. Validação (só lê; não escreve em nenhuma outra tabela) ───────────────
CREATE OR REPLACE FUNCTION public.fn_conciliacao_valida()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_tipo        text;
  v_valor_mov   numeric;
  v_proj_mov    uuid;
  v_proj_item   uuid;
  v_teto_item   numeric;
  v_rotulo_item text;
  v_outros_mov  numeric;
  v_outros_item numeric;
  v_achou       boolean;
BEGIN
  IF (NEW.receivable_id IS NOT NULL)::int + (NEW.project_cost_id IS NOT NULL)::int <> 1 THEN
    RAISE EXCEPTION 'Informe exatamente um item: uma parcela a receber OU um custo de projeto.' USING ERRCODE = '23514';
  END IF;

  -- Duas pessoas conciliando a mesma movimentação (ou o mesmo item) ao mesmo tempo passariam na soma sem se ver:
  -- trava de aviso por transação, sempre na mesma ordem (movimentação, depois item) para não travar uma na outra.
  PERFORM pg_advisory_xact_lock(hashtextextended('conciliacao:mov:' || NEW.bank_transaction_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('conciliacao:item:' || COALESCE(NEW.receivable_id, NEW.project_cost_id)::text, 0));

  SELECT bt.tipo, abs(bt.valor), bt.project_id, true
    INTO v_tipo, v_valor_mov, v_proj_mov, v_achou
    FROM public.bank_transactions bt WHERE bt.id = NEW.bank_transaction_id;
  IF v_achou IS NOT TRUE THEN
    RAISE EXCEPTION 'Movimentação não encontrada (ou sem permissão para ela).' USING ERRCODE = '23514';
  END IF;

  IF NEW.receivable_id IS NOT NULL THEN
    -- (a) entrada só com parcela a receber
    IF v_tipo <> 'credito' THEN
      RAISE EXCEPTION 'Uma saída só pode ser conciliada com um custo de projeto, não com uma parcela a receber.' USING ERRCODE = '23514';
    END IF;
    v_achou := false;
    -- Teto da parcela: o maior entre o total e o que já foi recebido (proposta em dólar grava o valor real em received_amount).
    SELECT r.project_id, GREATEST(r.total_amount, COALESCE(r.received_amount, 0)), true
      INTO v_proj_item, v_teto_item, v_achou
      FROM public.receivables r WHERE r.id = NEW.receivable_id;
    IF v_achou IS NOT TRUE THEN
      RAISE EXCEPTION 'Parcela não encontrada (ou sem permissão para ela).' USING ERRCODE = '23514';
    END IF;
    v_rotulo_item := 'da parcela';
    SELECT COALESCE(sum(c.valor), 0) INTO v_outros_item
      FROM public.conciliacoes c
     WHERE c.receivable_id = NEW.receivable_id AND c.id IS DISTINCT FROM NEW.id;
  ELSE
    IF v_tipo <> 'debito' THEN
      RAISE EXCEPTION 'Uma entrada só pode ser conciliada com uma parcela a receber, não com um custo de projeto.' USING ERRCODE = '23514';
    END IF;
    v_achou := false;
    SELECT pc.project_id, pc.amount, true
      INTO v_proj_item, v_teto_item, v_achou
      FROM public.project_costs pc WHERE pc.id = NEW.project_cost_id;
    IF v_achou IS NOT TRUE THEN
      RAISE EXCEPTION 'Custo não encontrado (ou sem permissão para ele).' USING ERRCODE = '23514';
    END IF;
    v_rotulo_item := 'do custo';
    SELECT COALESCE(sum(c.valor), 0) INTO v_outros_item
      FROM public.conciliacoes c
     WHERE c.project_cost_id = NEW.project_cost_id AND c.id IS DISTINCT FROM NEW.id;
  END IF;

  -- (d) projeto: movimentação já ligada a um projeto não concilia com item de outro (item sem projeto passa)
  IF v_proj_mov IS NOT NULL AND v_proj_item IS NOT NULL AND v_proj_mov <> v_proj_item THEN
    RAISE EXCEPTION 'Esta movimentação está ligada a outro projeto. Escolha um item do mesmo projeto ou troque o projeto da movimentação.' USING ERRCODE = '23514';
  END IF;

  -- (b) soma por movimentação (tolerância de R$ 0,01)
  SELECT COALESCE(sum(c.valor), 0) INTO v_outros_mov
    FROM public.conciliacoes c
   WHERE c.bank_transaction_id = NEW.bank_transaction_id AND c.id IS DISTINCT FROM NEW.id;
  IF v_outros_mov + NEW.valor > v_valor_mov + 0.01 THEN
    RAISE EXCEPTION 'A soma conciliada passa do valor da movimentação (já conciliado: R$ %, valor: R$ %).',
      replace(to_char(round(v_outros_mov, 2), 'FM999999990.00'), '.', ','),
      replace(to_char(round(v_valor_mov, 2), 'FM999999990.00'), '.', ',') USING ERRCODE = '23514';
  END IF;

  -- (c) soma por item (tolerância de R$ 0,01)
  IF v_outros_item + NEW.valor > v_teto_item + 0.01 THEN
    RAISE EXCEPTION 'A soma conciliada passa do valor % (já conciliado: R$ %, valor: R$ %).',
      v_rotulo_item,
      replace(to_char(round(v_outros_item, 2), 'FM999999990.00'), '.', ','),
      replace(to_char(round(v_teto_item, 2), 'FM999999990.00'), '.', ',') USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS conciliacoes_valida ON public.conciliacoes;
CREATE TRIGGER conciliacoes_valida BEFORE INSERT OR UPDATE ON public.conciliacoes
  FOR EACH ROW EXECUTE FUNCTION public.fn_conciliacao_valida();

-- ── 3. RLS: a mesma regra de bank_transactions ───────────────────────────────
ALTER TABLE public.conciliacoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS conciliacoes_financeiro ON public.conciliacoes;
CREATE POLICY conciliacoes_financeiro ON public.conciliacoes
  FOR ALL TO authenticated
  USING (public.pode_ver_financeiro()) WITH CHECK (public.pode_ver_financeiro());

REVOKE ALL ON public.conciliacoes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conciliacoes TO authenticated;

-- ── 4. View: o que o projeto diz x o que o extrato mostra ───────────────────
-- security_invoker: quem consulta só vê o que a RLS das tabelas de baixo deixa (receivables é só admin; para os demais vem zerada).
-- Situação de cada item quitado (parcela recebida / custo pago), na mesma ordem de situacaoDoItem() no app:
--   com conciliação  -> 'conciliado' (soma >= valor, tolerância R$ 0,01) ou 'parcial'
--   sem conciliação  -> 'data_futura' (data depois de hoje), 'aguardando_extrato' (data depois do último extrato importado)
--                       ou 'sem_extrato'
--   item não quitado -> 'extrato_sem_item' (tem conciliação) ou 'em_aberto'
-- "Último extrato" = maior data entre as movimentações vindas do extrato (origem = 'extrato'). Datas no fuso de São Paulo.
DROP VIEW IF EXISTS public.vw_conciliacao_projeto;
CREATE VIEW public.vw_conciliacao_projeto WITH (security_invoker = true) AS
WITH ref AS (
  SELECT (SELECT max(bt.data) FROM public.bank_transactions bt WHERE bt.origem = 'extrato') AS ultimo_extrato,
         (now() AT TIME ZONE 'America/Sao_Paulo')::date AS hoje
),
rec AS (
  SELECT r.project_id,
         (r.status::text = 'recebido') AS quitado,
         COALESCE(NULLIF(r.received_amount, 0), r.total_amount) AS alvo,
         COALESCE(cc.conc, 0) AS conc,
         COALESCE((r.received_at AT TIME ZONE 'America/Sao_Paulo')::date, r.due_date) AS data_item
    FROM public.receivables r
    LEFT JOIN (SELECT c.receivable_id, sum(c.valor) AS conc
                 FROM public.conciliacoes c WHERE c.receivable_id IS NOT NULL GROUP BY c.receivable_id) cc ON cc.receivable_id = r.id
   WHERE r.project_id IS NOT NULL
),
rec_sit AS (
  SELECT rec.project_id, rec.quitado, rec.alvo, rec.conc,
         CASE
           WHEN NOT rec.quitado AND rec.conc > 0 THEN 'extrato_sem_item'
           WHEN NOT rec.quitado THEN 'em_aberto'
           WHEN rec.conc > 0 AND rec.conc >= rec.alvo - 0.01 THEN 'conciliado'
           WHEN rec.conc > 0 THEN 'parcial'
           WHEN rec.data_item > ref.hoje THEN 'data_futura'
           WHEN rec.data_item > COALESCE(ref.ultimo_extrato, '-infinity'::date) THEN 'aguardando_extrato'
           ELSE 'sem_extrato'
         END AS sit
    FROM rec CROSS JOIN ref
),
rec_agg AS (
  SELECT s.project_id,
         COALESCE(sum(s.alvo) FILTER (WHERE s.quitado), 0)::numeric AS recebido_projeto,
         COALESCE(sum(s.conc) FILTER (WHERE s.quitado), 0)::numeric AS recebido_conciliado,
         COALESCE(sum(s.alvo) FILTER (WHERE s.quitado AND s.sit NOT IN ('aguardando_extrato', 'data_futura')), 0)::numeric AS recebido_comparavel,
         (count(*) FILTER (WHERE s.sit = 'sem_extrato'))::int AS parcelas_recebidas_sem_extrato,
         (count(*) FILTER (WHERE s.sit = 'aguardando_extrato'))::int AS parcelas_aguardando_extrato,
         (count(*) FILTER (WHERE s.sit = 'data_futura'))::int AS parcelas_data_futura,
         (count(*) FILTER (WHERE s.sit = 'parcial'))::int AS parcelas_parciais,
         (count(*) FILTER (WHERE s.sit = 'extrato_sem_item'))::int AS conciliacoes_em_parcelas_abertas
    FROM rec_sit s GROUP BY s.project_id
),
custo AS (
  SELECT pc.project_id,
         (pc.status = 'pago') AS quitado,
         pc.amount AS alvo,
         COALESCE(cc.conc, 0) AS conc,
         COALESCE((pc.paid_at AT TIME ZONE 'America/Sao_Paulo')::date, pc.cost_date) AS data_item
    FROM public.project_costs pc
    LEFT JOIN (SELECT c.project_cost_id, sum(c.valor) AS conc
                 FROM public.conciliacoes c WHERE c.project_cost_id IS NOT NULL GROUP BY c.project_cost_id) cc ON cc.project_cost_id = pc.id
   WHERE pc.project_id IS NOT NULL
),
custo_sit AS (
  SELECT custo.project_id, custo.quitado, custo.alvo, custo.conc,
         CASE
           WHEN NOT custo.quitado AND custo.conc > 0 THEN 'extrato_sem_item'
           WHEN NOT custo.quitado THEN 'em_aberto'
           WHEN custo.conc > 0 AND custo.conc >= custo.alvo - 0.01 THEN 'conciliado'
           WHEN custo.conc > 0 THEN 'parcial'
           WHEN custo.data_item > ref.hoje THEN 'data_futura'
           WHEN custo.data_item > COALESCE(ref.ultimo_extrato, '-infinity'::date) THEN 'aguardando_extrato'
           ELSE 'sem_extrato'
         END AS sit
    FROM custo CROSS JOIN ref
),
custo_agg AS (
  SELECT s.project_id,
         COALESCE(sum(s.alvo) FILTER (WHERE s.quitado), 0)::numeric AS pago_projeto,
         COALESCE(sum(s.conc) FILTER (WHERE s.quitado), 0)::numeric AS pago_conciliado,
         COALESCE(sum(s.alvo) FILTER (WHERE s.quitado AND s.sit NOT IN ('aguardando_extrato', 'data_futura')), 0)::numeric AS pago_comparavel,
         (count(*) FILTER (WHERE s.sit = 'sem_extrato'))::int AS custos_pagos_sem_extrato,
         (count(*) FILTER (WHERE s.sit = 'aguardando_extrato'))::int AS custos_aguardando_extrato,
         (count(*) FILTER (WHERE s.sit = 'data_futura'))::int AS custos_data_futura,
         (count(*) FILTER (WHERE s.sit = 'parcial'))::int AS custos_parciais,
         (count(*) FILTER (WHERE s.sit = 'extrato_sem_item'))::int AS conciliacoes_em_custos_abertos
    FROM custo_sit s GROUP BY s.project_id
),
mov AS (
  SELECT bt.project_id,
         COALESCE(sum(bt.valor) FILTER (WHERE bt.tipo = 'credito'), 0)::numeric AS entradas_vinculadas,
         COALESCE(sum(abs(bt.valor)) FILTER (WHERE bt.tipo = 'debito'), 0)::numeric AS saidas_vinculadas
    FROM public.bank_transactions bt
   WHERE bt.project_id IS NOT NULL
   GROUP BY bt.project_id
)
SELECT p.id AS project_id,
       COALESCE(ra.recebido_projeto, 0)::numeric AS recebido_projeto,
       COALESCE(ra.recebido_conciliado, 0)::numeric AS recebido_conciliado,
       COALESCE(m.entradas_vinculadas, 0)::numeric AS entradas_vinculadas,
       COALESCE(ca.pago_projeto, 0)::numeric AS pago_projeto,
       COALESCE(ca.pago_conciliado, 0)::numeric AS pago_conciliado,
       COALESCE(m.saidas_vinculadas, 0)::numeric AS saidas_vinculadas,
       COALESCE(ra.parcelas_recebidas_sem_extrato, 0) AS parcelas_recebidas_sem_extrato,
       COALESCE(ca.custos_pagos_sem_extrato, 0) AS custos_pagos_sem_extrato,
       -- Apoio ao indicador (mesmas regras de estadoDoLado() no app)
       COALESCE(ra.recebido_comparavel, 0)::numeric AS recebido_comparavel,
       COALESCE(ra.parcelas_aguardando_extrato, 0) AS parcelas_aguardando_extrato,
       COALESCE(ra.parcelas_data_futura, 0) AS parcelas_data_futura,
       COALESCE(ra.parcelas_parciais, 0) AS parcelas_parciais,
       COALESCE(ra.conciliacoes_em_parcelas_abertas, 0) AS conciliacoes_em_parcelas_abertas,
       COALESCE(ca.pago_comparavel, 0)::numeric AS pago_comparavel,
       COALESCE(ca.custos_aguardando_extrato, 0) AS custos_aguardando_extrato,
       COALESCE(ca.custos_data_futura, 0) AS custos_data_futura,
       COALESCE(ca.custos_parciais, 0) AS custos_parciais,
       COALESCE(ca.conciliacoes_em_custos_abertos, 0) AS conciliacoes_em_custos_abertos
  FROM public.projects p
  LEFT JOIN rec_agg ra ON ra.project_id = p.id
  LEFT JOIN custo_agg ca ON ca.project_id = p.id
  LEFT JOIN mov m ON m.project_id = p.id;

REVOKE ALL ON public.vw_conciliacao_projeto FROM anon;
GRANT SELECT ON public.vw_conciliacao_projeto TO authenticated;

COMMIT;
