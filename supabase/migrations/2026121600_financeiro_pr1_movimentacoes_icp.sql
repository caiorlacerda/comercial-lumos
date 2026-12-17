-- 2026121600_financeiro_pr1_movimentacoes_icp.sql
--
-- Financeiro, PR 1 da reforma (Movimentações como fonte-mãe): Categoria padronizada + ICP em bank_transactions.
--
-- POR QUE
--   Cada movimentação do extrato precisa dizer de que categoria é (Filme, Live, Digital ou Lumos ADM) e de que
--   ICP (Parceiro ou 360, gravados como icp_1/icp_2), para o financeiro fechar por categoria e por ICP sem
--   depender só de Projetos. Quando a movimentação é ligada a um projeto, categoria e ICP devem vir do projeto.
--
-- O QUE FAZ
--   1. bank_transactions.icp (public.icp_tipo, nullable, sem default).
--   2. CHECK bank_transactions_categoria_chk: categoria é NULL ou Filme | Live | Digital | Lumos ADM. Reaproveita a
--      coluna texto que já existe (sem coluna nova). Texto, e não enum/FK, de propósito: Filme/Live/Digital batem
--      com categorias.nome, mas "Lumos ADM" não é categoria de projeto e não deve entrar em categorias (que
--      alimenta relatórios de projeto).
--   3. Índice parcial idx_bank_tx_pendentes (data DESC) WHERE categoria IS NULL, para o filtro "Pendentes de classificar".
--   4. Herança no banco: trigger BEFORE INSERT OR UPDATE OF project_id em bank_transactions. Quando o project_id é
--      preenchido ou muda, copia categoria (Filme/Live/Digital) e ICP de projetos_financeiro (a linha mais antiga do
--      projeto). Só preenche quando o projeto TEM o valor: nunca apaga o que já estava. Depois disso a edição manual
--      de categoria/ICP é livre (o trigger só dispara quando o project_id muda). A função roda só pelo trigger.
--
-- O QUE NÃO FAZ
--   - Não apaga nem reescreve dado e não faz backfill: as linhas existentes continuam sem categoria/ICP e a pessoa
--     classifica pela tela (filtro "Pendentes", ações em lote).
--   - Não mexe no enum icp_tipo (os valores continuam icp_1/icp_2; só o rótulo na tela mudou).
--   - Não cria policy: a bank_transactions_financeiro (pode_ver_financeiro()) já cobre a coluna nova.
--   - Não toca em categorias, projetos_financeiro nem bank_imports.
--
-- PRÉ-CHECAGEM do CHECK (a migration falha inteira, sem efeito parcial, se houver categoria fora da lista):
--     SELECT categoria, count(*) FROM public.bank_transactions
--      WHERE categoria IS NOT NULL AND categoria NOT IN ('Filme','Live','Digital','Lumos ADM') GROUP BY 1;
--   (esperado: nenhuma linha)
--
-- O app funciona SEM esta migration: a tela de Movimentações esconde o ICP e avisa que a migration não foi aplicada.
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
--
-- ROLLBACK (desfaz tudo; o único dado perdido é o ICP/categoria que alguém tenha classificado depois):
--     DROP TRIGGER IF EXISTS trg_bank_tx_herda_do_projeto ON public.bank_transactions;
--     DROP FUNCTION IF EXISTS public.fn_bank_tx_herda_do_projeto();
--     DROP INDEX IF EXISTS public.idx_bank_tx_pendentes;
--     ALTER TABLE public.bank_transactions DROP CONSTRAINT IF EXISTS bank_transactions_categoria_chk;
--     ALTER TABLE public.bank_transactions DROP COLUMN IF EXISTS icp;

BEGIN;

-- 1) ICP
ALTER TABLE public.bank_transactions ADD COLUMN IF NOT EXISTS icp public.icp_tipo;

-- 2) Categoria padronizada
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'bank_transactions_categoria_chk'
                    AND conrelid = 'public.bank_transactions'::regclass) THEN
    ALTER TABLE public.bank_transactions
      ADD CONSTRAINT bank_transactions_categoria_chk
      CHECK (categoria IS NULL OR categoria IN ('Filme', 'Live', 'Digital', 'Lumos ADM'));
  END IF;
END $$;

-- 3) Índice do filtro "Pendentes"
CREATE INDEX IF NOT EXISTS idx_bank_tx_pendentes
  ON public.bank_transactions (data DESC) WHERE categoria IS NULL;

-- 4) Herança de categoria e ICP a partir do projeto
CREATE OR REPLACE FUNCTION public.fn_bank_tx_herda_do_projeto()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cat text;
  v_icp public.icp_tipo;
BEGIN
  IF NEW.project_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- UPDATE OF project_id também dispara quando o project_id vai no SET sem mudar: aí não há o que herdar.
  IF TG_OP = 'UPDATE' AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN
    RETURN NEW;
  END IF;

  SELECT c.nome, pf.icp INTO v_cat, v_icp
    FROM public.projetos_financeiro pf
    LEFT JOIN public.categorias c ON c.id = pf.categoria_id
   WHERE pf.project_id = NEW.project_id
   ORDER BY pf.created_at
   LIMIT 1;

  IF v_cat IN ('Filme', 'Live', 'Digital') THEN
    NEW.categoria := v_cat;
  END IF;
  IF v_icp IS NOT NULL THEN
    NEW.icp := v_icp;
  END IF;
  RETURN NEW;
END; $$;

COMMENT ON FUNCTION public.fn_bank_tx_herda_do_projeto() IS
  'Movimentação ligada a um projeto herda categoria (Filme/Live/Digital) e ICP de projetos_financeiro, só quando o projeto tem o valor. Só roda pelo trigger.';

REVOKE ALL ON FUNCTION public.fn_bank_tx_herda_do_projeto() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bank_tx_herda_do_projeto ON public.bank_transactions;
CREATE TRIGGER trg_bank_tx_herda_do_projeto
  BEFORE INSERT OR UPDATE OF project_id ON public.bank_transactions
  FOR EACH ROW EXECUTE FUNCTION public.fn_bank_tx_herda_do_projeto();

COMMIT;
