-- 2026123001_regras_categorizacao.sql
--
-- Financeiro: regras para preencher a categoria de despesa (e o projeto) das movimentações do extrato.
--
-- POR QUE
--   Boa parte do extrato se repete todo mês (mesma contraparte, mesma faixa de valor). Cadastrada uma vez, a regra
--   classifica a importação seguinte sozinha.
--
-- O QUE FAZ
--   1. public.regras_categorizacao: contraparte e/ou padrão de descrição ("contém"), sentido e faixa de valor
--      (sobre o valor absoluto) opcionais, e o que preencher: categoria de despesa e/ou projeto.
--   2. RLS ligada, uma policy (pode_ver_financeiro(), a mesma de bank_transactions); anon sem acesso.
--   3. Se o projeto de uma regra for apagado e ela ficar sem nada para preencher, a regra é desativada
--      (sem isso o ON DELETE SET NULL esbarraria no CHECK e impediria apagar o projeto).
--
-- O QUE NÃO FAZ
--   Não cadastra regra nenhuma e não altera nenhuma movimentação.
--
-- O app funciona SEM esta migration: a tela esconde as regras e o botão "Aplicar regras".
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
--
-- ROLLBACK (perde as regras cadastradas; rodar antes o rollback da 2026123003):
--     DROP TABLE IF EXISTS public.regras_categorizacao;
--     DROP FUNCTION IF EXISTS public.fn_regra_categorizacao_sem_acao();
--     NOTIFY pgrst, 'reload schema';

BEGIN;

CREATE TABLE IF NOT EXISTS public.regras_categorizacao (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome              text,
  contraparte       text,
  padrao_descricao  text,
  sentido           text,
  valor_min         numeric(14,2),
  valor_max         numeric(14,2),
  categoria_despesa text,
  project_id        uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  prioridade        integer NOT NULL DEFAULT 100,
  ativa             boolean NOT NULL DEFAULT true,
  created_by        uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT regras_categorizacao_criterio CHECK (contraparte IS NOT NULL OR padrao_descricao IS NOT NULL),
  CONSTRAINT regras_categorizacao_contraparte_preenchida CHECK (contraparte IS NULL OR btrim(contraparte, E' \t\r\n') <> ''),
  CONSTRAINT regras_categorizacao_padrao_preenchido CHECK (padrao_descricao IS NULL OR btrim(padrao_descricao, E' \t\r\n') <> ''),
  CONSTRAINT regras_categorizacao_sentido CHECK (sentido IS NULL OR sentido IN ('entrada', 'saida')),
  CONSTRAINT regras_categorizacao_faixa CHECK (
    (valor_min IS NULL OR valor_min >= 0) AND (valor_max IS NULL OR valor_max >= 0)
    AND (valor_min IS NULL OR valor_max IS NULL OR valor_min <= valor_max)),
  CONSTRAINT regras_categorizacao_categoria CHECK (categoria_despesa IS NULL OR categoria_despesa IN (
    'Receita', 'Equipe fixa', 'Freelancers', 'Aluguel/estrutura', 'Impostos', 'Contabilidade',
    'Equipamento/locação', 'Software/assinaturas', 'Telefonia/internet', 'Tarifas bancárias',
    'Sócios/pró-labore', 'Investimentos/transferências próprias', 'Reembolsos', 'Outros', 'Cartão de crédito')),
  -- Regra ativa precisa preencher alguma coisa.
  CONSTRAINT regras_categorizacao_acao CHECK (NOT ativa OR categoria_despesa IS NOT NULL OR project_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS regras_categorizacao_ordem_idx ON public.regras_categorizacao (ativa, prioridade);
CREATE INDEX IF NOT EXISTS regras_categorizacao_projeto_idx ON public.regras_categorizacao (project_id);

CREATE OR REPLACE FUNCTION public.fn_regra_categorizacao_sem_acao()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.project_id IS NOT NULL AND NEW.project_id IS NULL AND NEW.categoria_despesa IS NULL THEN
    NEW.ativa := false;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_regra_categorizacao_sem_acao() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS regras_categorizacao_sem_acao ON public.regras_categorizacao;
CREATE TRIGGER regras_categorizacao_sem_acao BEFORE UPDATE ON public.regras_categorizacao
  FOR EACH ROW EXECUTE FUNCTION public.fn_regra_categorizacao_sem_acao();

DROP TRIGGER IF EXISTS regras_categorizacao_updated_at ON public.regras_categorizacao;
CREATE TRIGGER regras_categorizacao_updated_at BEFORE UPDATE ON public.regras_categorizacao
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

ALTER TABLE public.regras_categorizacao ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS regras_categorizacao_financeiro ON public.regras_categorizacao;
CREATE POLICY regras_categorizacao_financeiro ON public.regras_categorizacao
  FOR ALL TO authenticated
  USING (public.pode_ver_financeiro()) WITH CHECK (public.pode_ver_financeiro());

REVOKE ALL ON public.regras_categorizacao FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.regras_categorizacao TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
