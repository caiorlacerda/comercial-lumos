-- 2026121500_freela_envio_video.sql
-- ACESSO FREELA, ETAPA 3: o freela envia vídeo pelo portal.
--
-- Esta migration só ACRESCENTA funções. Não altera nenhuma função existente, não cria coluna nem
-- tabela e não toca em linha alguma (nenhum INSERT/UPDATE/DELETE).
--
--   1) freela_status_fecha_envio(text)           status de tarefa que NÃO aceitam envio (constante única)
--   2) freela_envio_permitido(auth_user, tarefa)  a regra inteira; só o service_role chama (edge functions)
--   3) freela_pode_enviar_na_tarefa(tarefa)       a mesma regra para o freela logado (auth.uid())
--   4) freela_tarefas_para_envio(projeto)         as tarefas atribuídas ao freela logado, com o motivo do bloqueio
--
-- REGRA: o freela envia vídeo para a tarefa T quando TODAS as condições valem:
--   a) login com papel freela, ativo e com fornecedor_id;
--   b) T existe, não foi apagada e foi ATRIBUÍDA a ele (project_tasks.responsavel_freela_id = fornecedor_id).
--      Só ver a tarefa, ou ter linha de acesso para ela, não basta;
--   c) o projeto está 'ativo' e tem pasta no Drive (o drive-watch só varre projeto ativo);
--   d) acesso válido ao projeto (ativo, não vencido, projeto inteiro ou esta tarefa) com ver_tarefas E ver_videos;
--   e) a tarefa não está fechada nem com o cliente (concluido, entregue, revisao_cliente, aprov_interna):
--      o envio joga a tarefa em "Revisão interna" e desfaria uma entrega.
--
-- Rodar à mão no SQL Editor do Supabase, DEPOIS de 2026121001 e 2026121002. Seguro rodar mais de uma vez.
-- Teste: supabase/tests/test_freela_envio_video.sql.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.freela_acesso_para(uuid,uuid)') IS NULL OR to_regprocedure('public.is_freela()') IS NULL THEN
    RAISE EXCEPTION 'Abortado: aplique antes 2026121001_freela_rls_fundacao.sql e 2026121002_freela_ajustes_portal.sql.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'project_tasks' AND column_name = 'responsavel_freela_id')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_users' AND column_name = 'fornecedor_id') THEN
    RAISE EXCEPTION 'Abortado: faltam project_tasks.responsavel_freela_id ou app_users.fornecedor_id.';
  END IF;
END $$;

-- ============================================================================
-- 1) STATUS QUE FECHAM O ENVIO (a lista existe só aqui; o front tem a cópia STATUS_QUE_BLOQUEIAM_ENVIO
--    em src/lib/freela/regras.ts e um teste compara as duas)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.freela_status_fecha_envio(p_status text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(p_status, '') = ANY (ARRAY['concluido', 'entregue', 'revisao_cliente', 'aprov_interna']::text[]);
$$;
-- Só as outras funções usam (elas rodam como dono, então não precisa de permissão para ninguém).
REVOKE ALL ON FUNCTION public.freela_status_fecha_envio(text) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2) A REGRA
-- ============================================================================
-- Sem auth.uid(): as edge functions chamam com service role e passam o login de quem pediu.
CREATE OR REPLACE FUNCTION public.freela_envio_permitido(p_auth_user_id uuid, p_task_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((
    SELECT bool_or(a.ver_tarefas) AND bool_or(a.ver_videos)
    FROM public.app_users u
    JOIN public.project_tasks t
      ON t.id = p_task_id AND t.deleted_at IS NULL AND t.responsavel_freela_id = u.fornecedor_id
    JOIN public.projects p
      ON p.id = t.project_id AND p.status = 'ativo' AND p.drive_folder_id IS NOT NULL
    JOIN public.freela_acessos a
      ON a.app_user_id = u.id AND a.project_id = t.project_id
     AND (a.task_id IS NULL OR a.task_id = t.id)
     AND a.ativo AND (a.valido_ate IS NULL OR a.valido_ate > now())
    WHERE u.auth_user_id = p_auth_user_id
      AND u.status = 'ativo' AND u.role::text = 'freela' AND u.fornecedor_id IS NOT NULL
      AND NOT public.freela_status_fecha_envio(t.status)
  ), false);
$$;
-- Só o service_role: se o freela pudesse chamar, daria para sondar a permissão de outras pessoas.
REVOKE ALL ON FUNCTION public.freela_envio_permitido(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.freela_envio_permitido(uuid, uuid) TO service_role;

-- ============================================================================
-- 3) A MESMA REGRA PARA QUEM ESTÁ LOGADO
-- ============================================================================
CREATE OR REPLACE FUNCTION public.freela_pode_enviar_na_tarefa(p_task_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.freela_envio_permitido(auth.uid(), p_task_id);
$$;
REVOKE ALL ON FUNCTION public.freela_pode_enviar_na_tarefa(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_pode_enviar_na_tarefa(uuid) TO authenticated;

-- ============================================================================
-- 4) AS TAREFAS DELE NESTE PROJETO, COM O MOTIVO QUANDO NÃO DÁ PARA ENVIAR
--    motivo_bloqueio: NULL = pode enviar | 'sem_acesso' | 'projeto_inativo' | 'fechada'
--    Só devolve tarefa atribuída ao próprio freela; vazio se ele não tem acesso nenhum ao projeto.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.freela_tarefas_para_envio(p_project_id uuid)
RETURNS TABLE (task_id uuid, motivo_bloqueio text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid;
  v_fornecedor uuid;
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  SELECT u.id, u.fornecedor_id INTO v_user, v_fornecedor
  FROM public.app_users u
  WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND u.role::text = 'freela';
  IF v_fornecedor IS NULL THEN RETURN; END IF;

  -- Sem nenhum acesso válido a este projeto, não há o que listar.
  IF NOT EXISTS (
    SELECT 1 FROM public.freela_acessos a
    WHERE a.app_user_id = v_user AND a.project_id = p_project_id
      AND a.ativo AND (a.valido_ate IS NULL OR a.valido_ate > now())
  ) THEN RETURN; END IF;

  RETURN QUERY
  SELECT t.id,
         CASE
           WHEN NOT COALESCE(f.ver_tarefas AND f.ver_videos, false) THEN 'sem_acesso'
           WHEN pr.status IS DISTINCT FROM 'ativo' OR pr.drive_folder_id IS NULL THEN 'projeto_inativo'
           WHEN public.freela_status_fecha_envio(t.status) THEN 'fechada'
           ELSE NULL
         END::text
  FROM public.project_tasks t
  JOIN public.projects pr ON pr.id = t.project_id
  LEFT JOIN LATERAL public.freela_acesso_para(t.project_id, t.id) f ON true
  WHERE t.project_id = p_project_id
    AND t.deleted_at IS NULL
    AND t.responsavel_freela_id = v_fornecedor
  ORDER BY t.data_fim NULLS LAST, t.titulo;
END; $$;
REVOKE ALL ON FUNCTION public.freela_tarefas_para_envio(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_tarefas_para_envio(uuid) TO authenticated;

COMMIT;
