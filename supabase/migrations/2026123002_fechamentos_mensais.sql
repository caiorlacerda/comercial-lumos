-- 2026123002_fechamentos_mensais.sql
--
-- Financeiro: fechamento mensal do caixa.
--
-- POR QUE
--   Registrar, por mês, quanto entrou, quanto saiu e os saldos conferidos pelo financeiro.
--
-- O QUE FAZ
--   1. public.fechamentos_mensais: uma linha por mês (mes = dia 1), com saldo inicial e final, entradas, saídas,
--      status aberto/fechado e quem fechou. Os valores são um retrato gravado pelo app no momento de fechar.
--   2. RLS ligada, uma policy (pode_ver_financeiro()); anon sem acesso.
--
-- O QUE NÃO FAZ
--   Fechar um mês não bloqueia a edição das movimentações. Não altera nenhuma tabela existente.
--
-- O app funciona SEM esta migration: o bloco de fechamento mensal não aparece.
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
--
-- ROLLBACK (perde os fechamentos registrados):
--     DROP TABLE IF EXISTS public.fechamentos_mensais;
--     NOTIFY pgrst, 'reload schema';

BEGIN;

CREATE TABLE IF NOT EXISTS public.fechamentos_mensais (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mes           date NOT NULL,
  saldo_inicial numeric(14,2),
  saldo_final   numeric(14,2),
  entradas      numeric(14,2) NOT NULL DEFAULT 0,
  saidas        numeric(14,2) NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'aberto',
  observacao    text,
  fechado_em    timestamptz,
  fechado_por   uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fechamentos_mensais_mes_unico UNIQUE (mes),
  CONSTRAINT fechamentos_mensais_primeiro_dia CHECK (extract(day FROM mes) = 1),
  CONSTRAINT fechamentos_mensais_status CHECK (status IN ('aberto', 'fechado'))
);

DROP TRIGGER IF EXISTS fechamentos_mensais_updated_at ON public.fechamentos_mensais;
CREATE TRIGGER fechamentos_mensais_updated_at BEFORE UPDATE ON public.fechamentos_mensais
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

ALTER TABLE public.fechamentos_mensais ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fechamentos_mensais_financeiro ON public.fechamentos_mensais;
CREATE POLICY fechamentos_mensais_financeiro ON public.fechamentos_mensais
  FOR ALL TO authenticated
  USING (public.pode_ver_financeiro()) WITH CHECK (public.pode_ver_financeiro());

REVOKE ALL ON public.fechamentos_mensais FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fechamentos_mensais TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
