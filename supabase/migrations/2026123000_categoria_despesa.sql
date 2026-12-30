-- 2026123000_categoria_despesa.sql
--
-- Financeiro: categoria de DESPESA nas movimentações do extrato.
--
-- POR QUE
--   A coluna `categoria` de bank_transactions é a linha de negócio (Filme, Live, Digital, Lumos ADM). Para o
--   financeiro fechar o caixa falta saber o TIPO do gasto (equipe, aluguel, impostos...), que é outra coisa.
--
-- O QUE FAZ
--   1. bank_transactions.categoria_despesa (texto, nulo = sem categoria de despesa), com CHECK dos valores aceitos.
--   2. bank_transactions.categoria_despesa_origem (nulo | 'manual' | 'regra'): quem escreveu a categoria. As regras de
--      categorização nunca sobrescrevem o que veio da tela ('manual').
--   3. Índice parcial das linhas sem categoria de despesa e índice (categoria_despesa, data).
--
-- O QUE NÃO FAZ
--   - Não apaga nem reescreve dado e não faz backfill: as linhas existentes ficam sem categoria de despesa.
--   - Não mexe em `categoria`, no CHECK dela, no trigger de herança do projeto, em policies nem em views.
--     A policy bank_transactions_financeiro (pode_ver_financeiro()) já cobre as colunas novas.
--
-- O app funciona SEM esta migration: as telas escondem a categoria de despesa.
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
--
-- ROLLBACK (ATENÇÃO: perde toda a classificação de despesa feita; rodar antes o rollback da 2026123003):
--     DROP INDEX IF EXISTS public.idx_bank_tx_categoria_despesa;
--     DROP INDEX IF EXISTS public.idx_bank_tx_sem_categoria_despesa;
--     ALTER TABLE public.bank_transactions DROP CONSTRAINT IF EXISTS bank_transactions_categoria_despesa_origem_chk;
--     ALTER TABLE public.bank_transactions DROP CONSTRAINT IF EXISTS bank_transactions_categoria_despesa_chk;
--     ALTER TABLE public.bank_transactions DROP COLUMN IF EXISTS categoria_despesa_origem;
--     ALTER TABLE public.bank_transactions DROP COLUMN IF EXISTS categoria_despesa;
--     NOTIFY pgrst, 'reload schema';

BEGIN;

ALTER TABLE public.bank_transactions ADD COLUMN IF NOT EXISTS categoria_despesa text;
ALTER TABLE public.bank_transactions ADD COLUMN IF NOT EXISTS categoria_despesa_origem text;

-- A mesma lista está em src/lib/categoriaDespesa.ts e na 2026123001 (regras). Se mudar aqui, mude lá.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'bank_transactions_categoria_despesa_chk'
                    AND conrelid = 'public.bank_transactions'::regclass) THEN
    ALTER TABLE public.bank_transactions
      ADD CONSTRAINT bank_transactions_categoria_despesa_chk
      CHECK (categoria_despesa IS NULL OR categoria_despesa IN (
        'Receita', 'Equipe fixa', 'Freelancers', 'Aluguel/estrutura', 'Impostos', 'Contabilidade',
        'Equipamento/locação', 'Software/assinaturas', 'Telefonia/internet', 'Tarifas bancárias',
        'Sócios/pró-labore', 'Investimentos/transferências próprias', 'Reembolsos', 'Outros', 'Cartão de crédito'
      ));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'bank_transactions_categoria_despesa_origem_chk'
                    AND conrelid = 'public.bank_transactions'::regclass) THEN
    ALTER TABLE public.bank_transactions
      ADD CONSTRAINT bank_transactions_categoria_despesa_origem_chk
      CHECK (categoria_despesa_origem IS NULL OR categoria_despesa_origem IN ('manual', 'regra'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bank_tx_sem_categoria_despesa
  ON public.bank_transactions (data DESC) WHERE categoria_despesa IS NULL;
CREATE INDEX IF NOT EXISTS idx_bank_tx_categoria_despesa
  ON public.bank_transactions (categoria_despesa, data);

COMMENT ON COLUMN public.bank_transactions.categoria_despesa IS
  'Tipo do gasto (ou "Receita"). NÃO é a coluna categoria, que é a linha de negócio (Filme/Live/Digital/Lumos ADM).';
COMMENT ON COLUMN public.bank_transactions.categoria_despesa_origem IS
  'Quem escreveu categoria_despesa: manual (tela) ou regra (regras_categorizacao). Regra não sobrescreve manual.';

NOTIFY pgrst, 'reload schema';

COMMIT;
