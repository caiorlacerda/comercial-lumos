-- 2026121002_freela_ajustes_portal.sql
-- ACESSO FREELA, ETAPA 2: ajustes que o portal /freela precisa.
--
--   1) freela_get_review: lista as versões mesmo com group_id nulo e devolve projeto e tarefa
--   2) freela_meus_projetos: quantos vídeos e quantas tarefas o freela vê em cada projeto
--   3) freela nunca recebe notificação interna (nem o push que sai dela)
--   4) um login por fornecedor
--   5) fornecedor_id só em usuário freela
--
-- As duas funções foram copiadas de 2026121001; só mudou o que está descrito acima.
--
-- Rodar à mão no SQL Editor do Supabase, DEPOIS de 2026121001. Seguro rodar mais de uma vez.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.freela_get_review(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Abortado: aplique antes 2026121001_freela_rls_fundacao.sql.';
  END IF;
END $$;

-- ============================================================================
-- 1) REVISÃO
-- ============================================================================
CREATE OR REPLACE FUNCTION public.freela_get_review(p_version_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.video_versions%ROWTYPE;
  f record;
  video jsonb;
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  SELECT * INTO v FROM public.video_versions WHERE id = p_version_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  SELECT * INTO f FROM public.freela_acesso_para(v.project_id, v.task_id);
  IF NOT FOUND OR NOT f.ver_videos THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  video := jsonb_build_object(
    'id', v.id,
    'versao', v.versao,
    'file_name', v.file_name,
    'status', v.status,
    'stream_hls', v.stream_hls,
    'stream_status', v.stream_status,
    'thumb_url', v.thumb_url,
    'duration_ms', v.duration_ms,
    'fps', v.fps,
    'width', v.width,
    'height', v.height,
    -- Para o cabeçalho e o botão "voltar ao projeto".
    'project_id', v.project_id,
    'task_id', v.task_id,
    'task_titulo', (SELECT t.titulo FROM public.project_tasks t WHERE t.id = v.task_id)
  );
  -- Link do arquivo original só para quem pode baixar.
  IF f.pode_baixar THEN
    video := video || jsonb_build_object('drive_file_id', v.drive_file_id, 'drive_web_link', v.drive_web_link);
  END IF;

  RETURN jsonb_build_object(
    'video', video,
    'pode_baixar', f.pode_baixar,
    'versoes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', o.id, 'versao', o.versao, 'status', o.status, 'created_at', o.created_at
             ) ORDER BY o.versao DESC)
      FROM public.video_versions o
      CROSS JOIN LATERAL public.freela_acesso_para(o.project_id, o.task_id) fo
      WHERE COALESCE(o.group_id, o.id) = COALESCE(v.group_id, v.id)
        AND o.project_id = v.project_id AND fo.ver_videos
    ), '[]'::jsonb),
    'comentarios', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', c.id,
               'author_name', c.author_name,
               'author_tipo', c.author_tipo,
               'timecode_ms', c.timecode_ms,
               'body', c.body,
               'resolved', c.resolved,
               'created_at', c.created_at,
               'edited_at', c.edited_at,
               'review_annotations', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('type', an.type, 'data', an.data) ORDER BY an.created_at)
                 FROM public.review_annotations an WHERE an.comment_id = c.id
               ), '[]'::jsonb)
             ) ORDER BY c.timecode_ms, c.created_at)
      FROM public.review_comments c
      WHERE c.video_version_id = v.id
        AND (c.is_team = true OR f.ver_comentarios_cliente)
    ), '[]'::jsonb)
  );
END; $$;
REVOKE ALL ON FUNCTION public.freela_get_review(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_get_review(uuid) TO authenticated;

-- ============================================================================
-- 2) LISTA DE PROJETOS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.freela_meus_projetos()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'id', p.id,
             'name', p.name,
             'code', p.code,
             'status', p.status,
             'client_name', c.name,
             'marca', p.marca,
             'ver_videos', x.ver_videos,
             'ver_comentarios_cliente', x.ver_comentarios_cliente,
             'ver_tarefas', x.ver_tarefas,
             'ver_diarias', x.ver_diarias,
             'ver_brutos', x.ver_brutos,
             'ver_ordem_do_dia', x.ver_ordem_do_dia,
             'pode_baixar', x.pode_baixar,
             'task_ids', x.task_ids,
             -- Mesmos filtros de freela_projeto_detalhe, para o cartão bater com o que abre.
             'qtd_videos', (
               SELECT count(*)
               FROM (
                 SELECT DISTINCT ON (COALESCE(vv.group_id, vv.id)) vv.*
                 FROM public.video_versions vv
                 WHERE vv.project_id = p.id
                 ORDER BY COALESCE(vv.group_id, vv.id), vv.versao DESC, vv.created_at DESC
               ) v
               CROSS JOIN LATERAL public.freela_acesso_para(p.id, v.task_id) fv
               WHERE fv.ver_videos
             ),
             'qtd_tarefas', (
               SELECT count(*)
               FROM public.project_tasks t
               CROSS JOIN LATERAL public.freela_acesso_para(p.id, t.id) ft
               WHERE t.project_id = p.id AND t.deleted_at IS NULL AND ft.ver_tarefas
             )
           ) ORDER BY p.name)
    FROM (
      SELECT a.project_id,
             bool_or(a.ver_videos) AS ver_videos,
             bool_or(a.ver_comentarios_cliente) AS ver_comentarios_cliente,
             bool_or(a.ver_tarefas) AS ver_tarefas,
             bool_or(a.ver_diarias) AS ver_diarias,
             bool_or(a.ver_brutos) AS ver_brutos,
             bool_or(a.ver_ordem_do_dia) AS ver_ordem_do_dia,
             bool_or(a.pode_baixar) AS pode_baixar,
             COALESCE(jsonb_agg(a.task_id) FILTER (WHERE a.task_id IS NOT NULL), '[]'::jsonb) AS task_ids
      FROM public.freela_acessos a
      WHERE a.app_user_id = public.current_app_user_id()
        AND a.ativo AND (a.valido_ate IS NULL OR a.valido_ate > now())
      GROUP BY a.project_id
    ) x
    JOIN public.projects p ON p.id = x.project_id
    LEFT JOIN public.clients c ON c.id = p.client_id
  ), '[]'::jsonb);
END; $$;
REVOKE ALL ON FUNCTION public.freela_meus_projetos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_meus_projetos() TO authenticated;

-- ============================================================================
-- 3) FREELA NÃO RECEBE NOTIFICAÇÃO INTERNA
-- ============================================================================
-- Muitas funções do banco gravam em notifications escolhendo destinatários em app_users. Em vez de
-- mexer em cada uma, barramos na entrada. Só passam os avisos feitos para o freela (event_type
-- começando com "freela_"). O push (trg_notify_push) é AFTER INSERT, então também deixa de sair.
CREATE OR REPLACE FUNCTION public.notifications_sem_freela()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.event_type NOT LIKE 'freela\_%'
     AND EXISTS (SELECT 1 FROM public.app_users u WHERE u.id = NEW.user_id AND u.role::text = 'freela') THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.notifications_sem_freela() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notifications_sem_freela() TO authenticated;

DROP TRIGGER IF EXISTS trg_notifications_sem_freela ON public.notifications;
CREATE TRIGGER trg_notifications_sem_freela
  BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.notifications_sem_freela();

-- ============================================================================
-- 4) UM LOGIN POR FORNECEDOR
-- ============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS app_users_fornecedor_id_unico
  ON public.app_users (fornecedor_id) WHERE fornecedor_id IS NOT NULL;

-- ============================================================================
-- 5) FORNECEDOR_ID SÓ EM FREELA
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.app_users'::regclass AND conname = 'app_users_fornecedor_so_freela'
  ) THEN
    ALTER TABLE public.app_users
      ADD CONSTRAINT app_users_fornecedor_so_freela
      CHECK (fornecedor_id IS NULL OR role::text = 'freela') NOT VALID;
  END IF;
END $$;

ALTER TABLE public.app_users VALIDATE CONSTRAINT app_users_fornecedor_so_freela;

COMMIT;

NOTIFY pgrst, 'reload schema';
