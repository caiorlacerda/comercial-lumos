-- APROVAÇÃO PÚBLICA DE ORÇAMENTO POR TOKEN, ETAPA 1 DE 2 (segura para aplicar ANTES do deploy do front)
--
-- Problema: aprovar_orcamento(id) e insert_budget_approval(id da versão) aceitam visitante e não
-- olham o status da proposta. Dava para aprovar rascunho, reprovada ou cancelada, criando projeto,
-- parcelas e registro financeiro.
--
-- O que esta migration faz:
--   1) A lógica que está HOJE no banco vira função privada (só muda de nome, o corpo é o mesmo):
--      _aprovar_orcamento_interno e _insert_budget_approval_interno.
--   2) aprovar_orcamento e insert_budget_approval continuam existindo, com o mesmo acesso de hoje.
--   3) Nascem aprovar_orcamento_publico(token) e insert_budget_approval_publico(token, ...), que só
--      aceitam proposta EM NEGOCIAÇÃO. São as únicas que a página /aprovar/:token passa a chamar.
--
-- ATENÇÃO PARA O FUTURO: a regra da aprovação (projeto, parcelas, financeiro) agora mora em
-- _aprovar_orcamento_interno. Para mudar a regra, altere ESSA função, nunca aprovar_orcamento.
--
-- ORDEM: (1) esta migration, (2) merge/deploy do front, (3) migration 2026122401.
-- Seguro rodar mais de uma vez. Não mexe em dados.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.is_cadastro_sem_acesso()') IS NULL THEN
    RAISE EXCEPTION 'Abortado: aplique antes 2026121001_freela_rls_fundacao.sql (falta is_cadastro_sem_acesso()).';
  END IF;
END $$;

-- 1 e 2) Lógica vira privada; os nomes antigos passam a só repassar --------------------------
DO $mover$
BEGIN
  IF to_regprocedure('public._aprovar_orcamento_interno(uuid)') IS NULL THEN
    ALTER FUNCTION public.aprovar_orcamento(uuid) RENAME TO _aprovar_orcamento_interno;

    EXECUTE $f$
      CREATE FUNCTION public.aprovar_orcamento(p_budget_id uuid)
      RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $w$
      BEGIN
        IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
        RETURN public._aprovar_orcamento_interno(p_budget_id);
      END $w$
    $f$;
    REVOKE ALL ON FUNCTION public.aprovar_orcamento(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.aprovar_orcamento(uuid) TO anon, authenticated, service_role;
  END IF;

  IF to_regprocedure('public._insert_budget_approval_interno(uuid, boolean, text, text)') IS NULL THEN
    ALTER FUNCTION public.insert_budget_approval(uuid, boolean, text, text) RENAME TO _insert_budget_approval_interno;

    EXECUTE $f$
      CREATE FUNCTION public.insert_budget_approval(p_version_id uuid, p_approved boolean,
        p_approver_name text DEFAULT NULL, p_approver_notes text DEFAULT NULL)
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $w$
      BEGIN
        IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
        PERFORM public._insert_budget_approval_interno(p_version_id, p_approved, p_approver_name, p_approver_notes);
      END $w$
    $f$;
    REVOKE ALL ON FUNCTION public.insert_budget_approval(uuid, boolean, text, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.insert_budget_approval(uuid, boolean, text, text) TO anon, authenticated, service_role;
  END IF;
END $mover$;

REVOKE ALL ON FUNCTION public._aprovar_orcamento_interno(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._insert_budget_approval_interno(uuid, boolean, text, text) FROM PUBLIC, anon, authenticated;

-- 3) Entradas públicas: o token do link é a única chave ------------------------------------

-- Resolve o token e exige "em negociação". FOR UPDATE: dois cliques ao mesmo tempo não aprovam
-- duas vezes (o segundo espera o primeiro e já encontra a proposta como aprovada).
CREATE OR REPLACE FUNCTION public._proposta_aberta_por_token(p_token uuid, OUT o_version_id uuid, OUT o_budget_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_status text;
BEGIN
  SELECT bv.id, bv.budget_id, b.status::text
    INTO o_version_id, o_budget_id, v_status
  FROM budget_versions bv
  JOIN budgets b ON b.id = bv.budget_id
  WHERE bv.public_token = p_token
  FOR UPDATE OF b;

  IF v_status IS DISTINCT FROM 'em_negociacao' THEN
    RAISE EXCEPTION 'Esta proposta não está mais disponível para aprovação.';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._proposta_aberta_por_token(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.aprovar_orcamento_publico(p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_budget uuid;
BEGIN
  -- Acesso Freela: barra quem tem cadastro e não é equipe. Visitante e cliente do portal passam.
  IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT o_budget_id INTO v_budget FROM public._proposta_aberta_por_token(p_token);
  RETURN public._aprovar_orcamento_interno(v_budget);
END $$;
REVOKE ALL ON FUNCTION public.aprovar_orcamento_publico(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aprovar_orcamento_publico(uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.insert_budget_approval_publico(
  p_token uuid, p_approved boolean, p_approver_name text DEFAULT NULL, p_approver_notes text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_version uuid;
BEGIN
  IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT o_version_id INTO v_version FROM public._proposta_aberta_por_token(p_token);
  PERFORM public._insert_budget_approval_interno(v_version, p_approved, p_approver_name, p_approver_notes);
END $$;
REVOKE ALL ON FUNCTION public.insert_budget_approval_publico(uuid, boolean, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.insert_budget_approval_publico(uuid, boolean, text, text) TO anon, authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- CONFERÊNCIA: as *_publico e as antigas com anon = true; as que começam com "_" com anon e
-- authenticated = false.
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('aprovar_orcamento', 'aprovar_orcamento_publico', '_aprovar_orcamento_interno',
                    'insert_budget_approval', 'insert_budget_approval_publico', '_insert_budget_approval_interno',
                    '_proposta_aberta_por_token')
ORDER BY 1;

-- PLANO DE VOLTA (só com o front antigo no ar):
--   DROP FUNCTION public.aprovar_orcamento_publico(uuid);
--   DROP FUNCTION public.insert_budget_approval_publico(uuid, boolean, text, text);
--   DROP FUNCTION public._proposta_aberta_por_token(uuid);
--   DROP FUNCTION public.aprovar_orcamento(uuid);
--   ALTER FUNCTION public._aprovar_orcamento_interno(uuid) RENAME TO aprovar_orcamento;
--   DROP FUNCTION public.insert_budget_approval(uuid, boolean, text, text);
--   ALTER FUNCTION public._insert_budget_approval_interno(uuid, boolean, text, text) RENAME TO insert_budget_approval;
--   GRANT EXECUTE ON FUNCTION public.aprovar_orcamento(uuid) TO anon, authenticated;
--   GRANT EXECUTE ON FUNCTION public.insert_budget_approval(uuid, boolean, text, text) TO anon, authenticated;
