-- APROVAÇÃO PÚBLICA DE ORÇAMENTO, ETAPA 2 DE 2: FECHA AS FUNÇÕES ANTIGAS
--
-- RODAR SOMENTE DEPOIS que o front novo (que usa as funções *_publico) estiver no ar. Antes disso
-- a página /aprovar/:token para de funcionar para o cliente.
--
-- O que muda: aprovar_orcamento(id) e insert_budget_approval(id da versão) passam a ser só da
-- equipe interna. Visitante e cliente logado aprovam só pelo token, com a proposta em negociação.
-- Seguro rodar mais de uma vez. Não mexe em dados.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public._aprovar_orcamento_interno(uuid)') IS NULL
     OR to_regprocedure('public.aprovar_orcamento_publico(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Abortado: aplique antes 2026122400_aprovacao_publica_por_token.sql.';
  END IF;
END $$;

-- auth.role() barra quem chega pela API; o editor SQL e o service_role continuam podendo rodar.
CREATE OR REPLACE FUNCTION public.aprovar_orcamento(p_budget_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE(auth.role(), '') IN ('anon', 'authenticated') AND NOT public.is_equipe_interna() THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  RETURN public._aprovar_orcamento_interno(p_budget_id);
END $$;
REVOKE ALL ON FUNCTION public.aprovar_orcamento(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aprovar_orcamento(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.insert_budget_approval(p_version_id uuid, p_approved boolean,
  p_approver_name text DEFAULT NULL, p_approver_notes text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE(auth.role(), '') IN ('anon', 'authenticated') AND NOT public.is_equipe_interna() THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;
  PERFORM public._insert_budget_approval_interno(p_version_id, p_approved, p_approver_name, p_approver_notes);
END $$;
REVOKE ALL ON FUNCTION public.insert_budget_approval(uuid, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.insert_budget_approval(uuid, boolean, text, text) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- CONFERÊNCIA: anon = false nas duas.
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('aprovar_orcamento', 'insert_budget_approval')
ORDER BY 1;

-- PLANO DE VOLTA (rodar ANTES de voltar o front antigo):
--   CREATE OR REPLACE FUNCTION public.aprovar_orcamento(p_budget_id uuid)
--   RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
--   BEGIN
--     IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
--     RETURN public._aprovar_orcamento_interno(p_budget_id);
--   END $$;
--   CREATE OR REPLACE FUNCTION public.insert_budget_approval(p_version_id uuid, p_approved boolean,
--     p_approver_name text DEFAULT NULL, p_approver_notes text DEFAULT NULL)
--   RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
--   BEGIN
--     IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
--     PERFORM public._insert_budget_approval_interno(p_version_id, p_approved, p_approver_name, p_approver_notes);
--   END $$;
--   GRANT EXECUTE ON FUNCTION public.aprovar_orcamento(uuid) TO anon;
--   GRANT EXECUTE ON FUNCTION public.insert_budget_approval(uuid, boolean, text, text) TO anon;
