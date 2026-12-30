-- 2026123003_aplicar_regras_categorizacao.sql
--
-- Financeiro: aplicação das regras de categorização (depois de importar o extrato e pelo botão "Aplicar regras").
--
-- POR QUE
--   A regra vale no banco, num lugar só: a prévia ("quantas linhas serão afetadas") e a aplicação usam o mesmo
--   cálculo, então o número confirmado é o número gravado.
--
-- O QUE FAZ
--   1. fn_texto_para_regra(text): minúsculas, sem acentos e com espaços normalizados (sem criar extensão).
--   2. regras_categorizacao_casadas(import, inicio, fim): o que cada movimentação elegível receberia.
--      Elegível: sem categoria de despesa E não marcada como 'manual'. Por campo vence a regra de menor prioridade;
--      no empate, a que tem faixa de valor; depois a mais antiga. Projeto só entra se a movimentação não tiver um.
--   3. previa_regras_categorizacao(...) -> quantas linhas mudariam.
--   4. aplicar_regras_categorizacao(...) -> grava e devolve quantas mudaram.
--   Todas SECURITY INVOKER: quem chama só enxerga e altera o que a RLS deixa. Sem EXECUTE para anon/PUBLIC.
--
-- O QUE NÃO FAZ
--   Não roda sozinha e não sobrescreve categoria nem projeto já preenchidos.
--   Ao preencher o projeto, o trigger que já existe (trg_bank_tx_herda_do_projeto) copia a linha de negócio e o ICP
--   do projeto, como no vínculo feito pela tela.
--
-- DEPENDE de 2026123000 e 2026123001. O app funciona SEM esta migration (a importação segue normal).
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
--
-- ROLLBACK (não desfaz o que já foi categorizado):
--     DROP FUNCTION IF EXISTS public.aplicar_regras_categorizacao(uuid, date, date);
--     DROP FUNCTION IF EXISTS public.previa_regras_categorizacao(uuid, date, date);
--     DROP FUNCTION IF EXISTS public.regras_categorizacao_casadas(uuid, date, date);
--     DROP FUNCTION IF EXISTS public.fn_texto_para_regra(text);
--     NOTIFY pgrst, 'reload schema';

BEGIN;

-- A mesma normalização está em src/lib/regrasCategorizacao.ts (normalizarTexto).
CREATE OR REPLACE FUNCTION public.fn_texto_para_regra(p_texto text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = public AS $$
  SELECT btrim(regexp_replace(
    translate(lower(normalize(coalesce(p_texto, ''), NFC)),
      'áàâãäåéèêëíìîïóòôõöúùûüçñýÿ',
      'aaaaaaeeeeiiiiooooouuuucnyy'),
    '\s+', ' ', 'g'));
$$;

CREATE OR REPLACE FUNCTION public.regras_categorizacao_casadas(
  p_import_id uuid DEFAULT NULL, p_inicio date DEFAULT NULL, p_fim date DEFAULT NULL)
RETURNS TABLE (bank_transaction_id uuid, categoria_despesa text, project_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH elegiveis AS (
    SELECT bt.id, bt.valor, bt.project_id AS projeto_atual,
           public.fn_texto_para_regra(bt.identificacao) AS quem,
           public.fn_texto_para_regra(bt.descricao) AS oque
      FROM public.bank_transactions bt
     WHERE bt.categoria_despesa IS NULL
       AND bt.categoria_despesa_origem IS DISTINCT FROM 'manual'
       AND (p_import_id IS NULL OR bt.import_id = p_import_id)
       AND (p_inicio IS NULL OR bt.data >= p_inicio)
       AND (p_fim IS NULL OR bt.data <= p_fim)
  ),
  casadas AS (
    SELECT e.id, e.projeto_atual, r.categoria_despesa, r.project_id, r.prioridade,
           (r.valor_min IS NOT NULL OR r.valor_max IS NOT NULL) AS tem_faixa,
           r.created_at, r.id AS regra_id
      FROM elegiveis e
      JOIN public.regras_categorizacao r
        ON r.ativa
       AND (r.contraparte IS NULL OR (public.fn_texto_para_regra(r.contraparte) <> ''
            AND position(public.fn_texto_para_regra(r.contraparte) IN e.quem) > 0))
       AND (r.padrao_descricao IS NULL OR (public.fn_texto_para_regra(r.padrao_descricao) <> ''
            AND position(public.fn_texto_para_regra(r.padrao_descricao) IN e.oque) > 0))
       AND (r.sentido IS NULL OR (r.sentido = 'entrada' AND e.valor > 0) OR (r.sentido = 'saida' AND e.valor < 0))
       AND (r.valor_min IS NULL OR abs(e.valor) >= r.valor_min)
       AND (r.valor_max IS NULL OR abs(e.valor) <= r.valor_max)
  ),
  por_categoria AS (
    SELECT DISTINCT ON (c.id) c.id, c.categoria_despesa
      FROM casadas c
     WHERE c.categoria_despesa IS NOT NULL
     ORDER BY c.id, c.prioridade, c.tem_faixa DESC, c.created_at, c.regra_id
  ),
  por_projeto AS (
    SELECT DISTINCT ON (c.id) c.id, c.project_id
      FROM casadas c
     WHERE c.project_id IS NOT NULL AND c.projeto_atual IS NULL
     ORDER BY c.id, c.prioridade, c.tem_faixa DESC, c.created_at, c.regra_id
  )
  SELECT COALESCE(pc.id, pp.id), pc.categoria_despesa, pp.project_id
    FROM por_categoria pc
    FULL JOIN por_projeto pp ON pp.id = pc.id;
$$;

CREATE OR REPLACE FUNCTION public.previa_regras_categorizacao(
  p_import_id uuid DEFAULT NULL, p_inicio date DEFAULT NULL, p_fim date DEFAULT NULL)
RETURNS integer LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT count(*)::integer FROM public.regras_categorizacao_casadas(p_import_id, p_inicio, p_fim);
$$;

CREATE OR REPLACE FUNCTION public.aplicar_regras_categorizacao(
  p_import_id uuid DEFAULT NULL, p_inicio date DEFAULT NULL, p_fim date DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_total integer;
BEGIN
  UPDATE public.bank_transactions bt
     SET categoria_despesa = c.categoria_despesa,
         categoria_despesa_origem = CASE WHEN c.categoria_despesa IS NOT NULL THEN 'regra' ELSE bt.categoria_despesa_origem END,
         project_id = COALESCE(bt.project_id, c.project_id),
         updated_at = now()
    FROM public.regras_categorizacao_casadas(p_import_id, p_inicio, p_fim) c
   WHERE bt.id = c.bank_transaction_id
     -- repetidas aqui de propósito: se alguém classificar pela tela no meio do caminho, a tela vence
     AND bt.categoria_despesa IS NULL
     AND bt.categoria_despesa_origem IS DISTINCT FROM 'manual';
  GET DIAGNOSTICS v_total = ROW_COUNT;
  RETURN v_total;
END $$;

REVOKE ALL ON FUNCTION public.fn_texto_para_regra(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.regras_categorizacao_casadas(uuid, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.previa_regras_categorizacao(uuid, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.aplicar_regras_categorizacao(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_texto_para_regra(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regras_categorizacao_casadas(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.previa_regras_categorizacao(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.aplicar_regras_categorizacao(uuid, date, date) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
