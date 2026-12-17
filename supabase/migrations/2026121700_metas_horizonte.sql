-- 2026121700_metas_horizonte.sql
--
-- Financeiro, PR 2 da reforma (Metas independente): quadro de metas por horizonte de 3, 6 e 12 meses.
--
-- POR QUE
--   A tela de Metas deixa de comparar meta com realizado e vira um quadro independente: o que a Lumos espera nos
--   próximos 3, 6 e 12 meses em três indicadores (nº de projetos, faturamento e lucro). A tabela antiga
--   (metas_financeiras) é mensal por ano e não serve para esse formato, então ela fica como está e nasce uma tabela nova.
--
-- O QUE FAZ
--   Cria public.metas_horizonte: uma linha por (mês de referência, horizonte, indicador), com valor >= 0.
--     - referencia: sempre o dia 1 do mês em que o plano começa (CHECK).
--     - horizonte_meses: 3, 6 ou 12 (CHECK).
--     - indicador: 'projetos' | 'faturamento' | 'lucro' (CHECK).
--     - UNIQUE (referencia, horizonte_meses, indicador): salvar de novo atualiza (upsert), não duplica.
--   RLS ligada, uma policy (pode_ver_financeiro(), a mesma de metas_financeiras e bank_transactions); anon sem acesso.
--   Trigger de updated_at (função update_updated_at() que o projeto já tem).
--
-- O QUE NÃO FAZ
--   - Não altera nem apaga metas_financeiras (continua lá, com 0 linhas hoje) nem qualquer outra tabela.
--   - Não cria dado: a tabela nasce vazia. Quem preenche é a tela de Metas.
--
-- O app funciona SEM esta migration: a tela de Metas abre com o quadro desabilitado e um aviso.
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
--
-- ROLLBACK (perde só as metas digitadas nesta tabela):
--     DROP TABLE IF EXISTS public.metas_horizonte;

BEGIN;

CREATE TABLE IF NOT EXISTS public.metas_horizonte (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referencia      date NOT NULL DEFAULT (date_trunc('month', now()))::date,  -- mês em que o plano começa
  horizonte_meses smallint NOT NULL CHECK (horizonte_meses IN (3, 6, 12)),
  indicador       text NOT NULL CHECK (indicador IN ('projetos', 'faturamento', 'lucro')),
  valor           numeric(14,2) NOT NULL DEFAULT 0 CHECK (valor >= 0),
  observacao      text,
  updated_by      uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT metas_horizonte_referencia_mes CHECK (referencia = (date_trunc('month', referencia))::date),
  CONSTRAINT metas_horizonte_unica UNIQUE (referencia, horizonte_meses, indicador)
);

ALTER TABLE public.metas_horizonte ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS metas_horizonte_financeiro ON public.metas_horizonte;
CREATE POLICY metas_horizonte_financeiro ON public.metas_horizonte
  FOR ALL USING (pode_ver_financeiro()) WITH CHECK (pode_ver_financeiro());

REVOKE ALL ON public.metas_horizonte FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.metas_horizonte TO authenticated;

DROP TRIGGER IF EXISTS metas_horizonte_updated_at ON public.metas_horizonte;
CREATE TRIGGER metas_horizonte_updated_at BEFORE UPDATE ON public.metas_horizonte
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

COMMIT;
