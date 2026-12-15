-- Acesso Freela: abrir pelo portal um link de revisão (ou de tarefa) que a equipe copiou.
--
-- Problema: o "Copiar link" da revisão copia /revisao/<token>, o link PÚBLICO do cliente. Desde a
-- 2026121001, get_public_review (e as demais RPCs públicas por token) recusam login de freela com
-- 'sem_permissao', então um freela logado via "Link indisponível" mesmo com acesso ao vídeo.
--
-- Solução: duas funções SÓ para freela que traduzem o token (ou a tarefa) no que o portal abre.
-- As RPCs públicas NÃO mudam: cliente e equipe continuam exatamente como estão.
-- Só CREATE OR REPLACE FUNCTION + GRANT/REVOKE; nenhuma tabela, coluna ou dado é tocado.
-- Idempotente (pode rodar de novo). Pré-requisito: 2026121001 (is_freela, freela_acesso_para).

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.freela_acesso_para(uuid, uuid)') IS NULL
     OR to_regprocedure('public.is_freela()') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes a migration 2026121001_freela_rls_fundacao.sql';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1) Token do link de revisão -> versão que o freela abre em /freela/revisao/:versionId
--    Devolve só { version_id, project_id }: nada de token, nome de arquivo ou status.
--    link_invalido: o token não existe ou o link foi desativado.
--    sem_acesso:    o link existe, mas o freela não vê nenhuma versão do vídeo (mesma regra de
--                   freela_get_review: freela_acesso_para(project, task) com ver_videos).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.freela_resolver_link_revisao(p_token text, p_versao int DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  l public.review_links%ROWTYPE;
  v_grupo uuid;
  v_id uuid;
  v_projeto uuid;
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  SELECT * INTO l FROM public.review_links WHERE token = p_token AND active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'link_invalido' USING ERRCODE = 'P0002'; END IF;

  v_grupo := COALESCE(
    l.group_id,
    (SELECT COALESCE(x.group_id, x.id) FROM public.video_versions x WHERE x.id = l.video_version_id),
    l.video_version_id
  );

  -- A versão pedida, se o freela puder vê-la; senão (ou sem pedido) a mais nova que ele vê.
  SELECT s.id, s.project_id INTO v_id, v_projeto
  FROM (
    SELECT vv.id, vv.project_id, vv.versao, vv.created_at
    FROM public.video_versions vv
    CROSS JOIN LATERAL public.freela_acesso_para(vv.project_id, vv.task_id) f
    WHERE COALESCE(vv.group_id, vv.id) = v_grupo AND f.ver_videos
  ) s
  ORDER BY (p_versao IS NOT NULL AND s.versao = p_versao) DESC, s.versao DESC, s.created_at DESC
  LIMIT 1;

  IF v_id IS NULL THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  RETURN jsonb_build_object('version_id', v_id, 'project_id', v_projeto);
END $$;

REVOKE ALL ON FUNCTION public.freela_resolver_link_revisao(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_resolver_link_revisao(text, int) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2) Tarefa -> projeto do portal (/freela/projeto/:projectId). Qualquer acesso válido vale.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.freela_resolver_tarefa(p_task_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_projeto uuid;
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  SELECT t.project_id INTO v_projeto
  FROM public.project_tasks t
  WHERE t.id = p_task_id AND t.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM public.freela_acesso_para(t.project_id, t.id));

  IF v_projeto IS NULL THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  RETURN jsonb_build_object('project_id', v_projeto);
END $$;

REVOKE ALL ON FUNCTION public.freela_resolver_tarefa(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_resolver_tarefa(uuid) TO authenticated;

COMMIT;
