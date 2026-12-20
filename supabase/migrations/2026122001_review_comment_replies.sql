-- 2026122001_review_comment_replies.sql
-- PLUGIN DE REVISÃO V2: respostas a comentários + envio de nova versão pelo plugin.
--
--   1) review_comment_replies: respostas (thread) aos comentários de vídeo. Escreve a equipe interna (direto, pelo app)
--      e o freela (só pela função freela_responder_comentario). O plugin escreve pela Edge Function plugin-comment-reply.
--   2) freela_responder_comentario(): o freela responde um comentário que ele já enxerga.
--   3) freela_get_review(): igual à de 2026121002, mais o campo 'respostas' em cada comentário.
--   4) plugin_video_uploads: o envio de uma nova versão pelo plugin (do init ao complete).
--   5) plugin_upload_gravar_nota(): grava UMA vez o comentário inicial (nota) da versão enviada pelo plugin.
--
-- Nada de review_comments nem de video_versions é alterado.
--
-- POR QUE O SELECT DE review_comment_replies É SÓ DA EQUIPE INTERNA
--   O freela nunca lê review_comments direto: a política select_review_comments foi fechada para
--   is_equipe_interna() em 2026121001, e ele lê os comentários só por freela_get_review (que já aplica a regra
--   "comentário de cliente só com ver_comentarios_cliente"). As respostas seguem o mesmo caminho: tabela fechada
--   para o freela, e as respostas dele chegam pela mesma função, apenas dos comentários que ela já devolve.
--   Cliente (portal) e visitante (link público) não leem a tabela: nesta fase a resposta é interna.
--
-- POR QUE plugin_video_uploads É INDISPENSÁVEL
--   O envio tem duas chamadas (init e complete) e o Drive é a fonte da verdade (video_versions.drive_file_id é
--   NOT NULL UNIQUE; a versão só nasce quando o drive-watch varre a pasta). Entre as duas chamadas precisam sobreviver:
--   (a) o nome final do arquivo (para achar a versão registrada), (b) a nota digitada e (c) o endereço da sessão de
--   upload do Google (upload_url), que é um SEGREDO: quem o tem escreve no arquivo. Ele só sai do servidor na
--   resposta do init e nunca mais. Além disso o upload_id precisa ser preso à sessão do plugin que o abriu, para que
--   outra sessão (outra pessoa) não consulte nem finalize o envio alheio. A tabela não tem policy: só service_role.
--
-- Rodar à mão no SQL Editor do Supabase, DEPOIS de 2026121905 (plugin_sessions) e de 2026121001/2026121002 (freela).
-- Segura para rodar mais de uma vez.
--
-- Rollback (se precisar desfazer; para voltar o freela_get_review, rode de novo o bloco 1 de 2026121002):
--   DROP FUNCTION IF EXISTS public.plugin_upload_gravar_nota(uuid, uuid, text);
--   DROP FUNCTION IF EXISTS public.freela_responder_comentario(uuid, text);
--   DROP TABLE IF EXISTS public.plugin_video_uploads;
--   DROP TABLE IF EXISTS public.review_comment_replies;

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.freela_get_review(uuid)') IS NULL OR to_regprocedure('public.is_equipe_interna()') IS NULL THEN
    RAISE EXCEPTION 'Abortado: aplique antes 2026121001_freela_rls_fundacao.sql e 2026121002_freela_ajustes_portal.sql.';
  END IF;
  IF to_regclass('public.plugin_sessions') IS NULL THEN
    RAISE EXCEPTION 'Abortado: aplique antes 2026121905_plugin_nle_api.sql.';
  END IF;
END $$;

-- ============================================================================
-- 1) RESPOSTAS A COMENTÁRIOS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.review_comment_replies (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comment_id     uuid NOT NULL REFERENCES public.review_comments(id) ON DELETE CASCADE,
  author_name    text NOT NULL,
  author_user_id uuid,                                    -- app_users.id (sem FK: igual a review_comments.author_user_id)
  author_tipo    text NOT NULL CHECK (author_tipo IN ('equipe', 'freela', 'cliente')),
  is_team        boolean NOT NULL DEFAULT true,
  body           text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS review_comment_replies_comment_idx
  ON public.review_comment_replies (comment_id, created_at);

ALTER TABLE public.review_comment_replies ENABLE ROW LEVEL SECURITY;

-- Nada para anon. O authenticated só chega às linhas pelas políticas abaixo (todas exigem equipe interna).
REVOKE ALL ON public.review_comment_replies FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.review_comment_replies TO authenticated;
GRANT ALL ON public.review_comment_replies TO service_role;

DROP POLICY IF EXISTS select_review_comment_replies ON public.review_comment_replies;
CREATE POLICY select_review_comment_replies ON public.review_comment_replies
  FOR SELECT TO authenticated
  USING ((SELECT public.is_equipe_interna()));

-- A equipe só escreve como ela mesma e como equipe. Resposta de freela entra por freela_responder_comentario.
DROP POLICY IF EXISTS insert_review_comment_replies ON public.review_comment_replies;
CREATE POLICY insert_review_comment_replies ON public.review_comment_replies
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.is_equipe_interna())
    AND is_team = true
    AND author_tipo = 'equipe'
    AND author_user_id = (SELECT public.current_app_user_id())
  );

DROP POLICY IF EXISTS update_own_review_comment_replies ON public.review_comment_replies;
CREATE POLICY update_own_review_comment_replies ON public.review_comment_replies
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.is_equipe_interna())
    AND author_user_id = (SELECT public.current_app_user_id())
  )
  WITH CHECK (
    (SELECT public.is_equipe_interna())
    AND is_team = true
    AND author_tipo = 'equipe'
    AND author_user_id = (SELECT public.current_app_user_id())
  );

DROP POLICY IF EXISTS delete_own_review_comment_replies ON public.review_comment_replies;
CREATE POLICY delete_own_review_comment_replies ON public.review_comment_replies
  FOR DELETE TO authenticated
  USING (
    (SELECT public.is_equipe_interna())
    AND author_user_id = (SELECT public.current_app_user_id())
  );

-- ============================================================================
-- 2) O FREELA RESPONDE UM COMENTÁRIO QUE ELE JÁ ENXERGA
-- ============================================================================
-- Mesma regra de freela_marcar_resolvido: precisa de ver_videos no vídeo e, se o comentário é do cliente
-- (is_team = false), de ver_comentarios_cliente. A resposta entra como equipe (is_team = true) e autor 'freela'.
CREATE OR REPLACE FUNCTION public.freela_responder_comentario(p_comment_id uuid, p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c       record;
  f       record;
  eu      record;
  r       public.review_comment_replies%ROWTYPE;
  v_texto text := btrim(COALESCE(p_body, ''), E' \t\r\n');
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  SELECT rc.id, rc.is_team, vv.project_id, vv.task_id INTO c
  FROM public.review_comments rc
  JOIN public.video_versions vv ON vv.id = rc.video_version_id
  WHERE rc.id = p_comment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  SELECT * INTO f FROM public.freela_acesso_para(c.project_id, c.task_id);
  IF NOT FOUND OR NOT f.ver_videos OR (c.is_team IS DISTINCT FROM true AND NOT f.ver_comentarios_cliente) THEN
    RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501';
  END IF;

  IF v_texto = '' THEN RAISE EXCEPTION 'resposta vazia'; END IF;
  IF char_length(v_texto) > 5000 THEN RAISE EXCEPTION 'resposta longa demais'; END IF;

  SELECT id, full_name INTO eu FROM public.app_users WHERE id = public.current_app_user_id();

  INSERT INTO public.review_comment_replies (comment_id, author_name, author_user_id, author_tipo, is_team, body)
  VALUES (c.id, COALESCE(NULLIF(btrim(eu.full_name), ''), 'Freela'), eu.id, 'freela', true, v_texto)
  RETURNING * INTO r;

  RETURN jsonb_build_object(
    'id', r.id,
    'author_name', r.author_name,
    'author_tipo', r.author_tipo,
    'is_team', r.is_team,
    'body', r.body,
    'created_at', r.created_at
  );
END; $$;
REVOKE ALL ON FUNCTION public.freela_responder_comentario(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_responder_comentario(uuid, text) TO authenticated;

-- ============================================================================
-- 3) freela_get_review COM AS RESPOSTAS
-- ============================================================================
-- Copiada de 2026121002 (nenhuma migration posterior a redefine). Única mudança: o campo 'respostas' em cada
-- comentário, só dos comentários que a função já devolve (a regra do comentário de cliente é a mesma).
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
               ), '[]'::jsonb),
               'respostas', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object(
                          'id', r.id,
                          'author_name', r.author_name,
                          'author_tipo', r.author_tipo,
                          'is_team', r.is_team,
                          'body', r.body,
                          'created_at', r.created_at
                        ) ORDER BY r.created_at, r.id)
                 FROM public.review_comment_replies r WHERE r.comment_id = c.id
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
-- 4) ENVIO DE NOVA VERSÃO PELO PLUGIN (do init ao complete)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.plugin_video_uploads (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),         -- é o upload_id que o plugin recebe
  plugin_session_id uuid NOT NULL REFERENCES public.plugin_sessions(id) ON DELETE CASCADE,
  app_user_id       uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  source_version_id uuid NOT NULL REFERENCES public.video_versions(id) ON DELETE CASCADE,  -- a versão de onde o envio partiu
  project_id        uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  task_id           uuid NULL REFERENCES public.project_tasks(id) ON DELETE SET NULL,
  file_name_final   text NOT NULL,                                       -- ex.: "Filme_v02.mp4" (como foi para o Drive)
  mime_type         text NOT NULL,
  size_bytes        bigint NOT NULL CHECK (size_bytes > 0),
  upload_url        text NOT NULL,                                       -- SECRETO: sessão resumível do Google; nunca sai depois do init
  nota              text NULL CHECK (nota IS NULL OR char_length(nota) <= 2000),
  user_kind         text NOT NULL CHECK (user_kind IN ('equipe', 'freela')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  completed_at      timestamptz NULL,                                    -- a varredura do Drive já foi disparada para este envio
  version_id        uuid NULL REFERENCES public.video_versions(id) ON DELETE SET NULL,  -- a versão registrada
  nota_gravada_at   timestamptz NULL                                     -- a nota já virou comentário (nunca duas vezes)
);

CREATE INDEX IF NOT EXISTS plugin_video_uploads_sessao_idx ON public.plugin_video_uploads (plugin_session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS plugin_video_uploads_pendentes_idx ON public.plugin_video_uploads (project_id, created_at)
  WHERE version_id IS NULL;
CREATE INDEX IF NOT EXISTS plugin_video_uploads_origem_idx ON public.plugin_video_uploads (source_version_id);

ALTER TABLE public.plugin_video_uploads ENABLE ROW LEVEL SECURITY;
-- Sem nenhuma policy para anon ou authenticated, de propósito: só as Edge Functions (service_role) leem e escrevem.
REVOKE ALL ON public.plugin_video_uploads FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.plugin_video_uploads TO service_role;

-- ============================================================================
-- 5) A NOTA DA VERSÃO ENTRA UMA ÚNICA VEZ
-- ============================================================================
-- Chamada pelo plugin-video-upload-complete quando a versão já está registrada. Numa transação só: marca
-- nota_gravada_at (UPDATE ... WHERE nota_gravada_at IS NULL RETURNING: só um concorrente ganha) e cria o comentário
-- (timecode 0, equipe/freela, nome e id de quem enviou). Devolve o id do comentário criado, ou NULL quando não há
-- nota ou ela já tinha sido gravada.
CREATE OR REPLACE FUNCTION public.plugin_upload_gravar_nota(p_upload_id uuid, p_version_id uuid, p_nota text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  u       record;
  v_nome  text;
  v_id    uuid;
BEGIN
  UPDATE public.plugin_video_uploads
     SET nota = COALESCE(NULLIF(btrim(p_nota), ''), nota),
         version_id = p_version_id,
         nota_gravada_at = now()
   WHERE id = p_upload_id
     AND nota_gravada_at IS NULL
     AND COALESCE(NULLIF(btrim(p_nota), ''), nota) IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.video_versions v WHERE v.id = p_version_id AND v.project_id = plugin_video_uploads.project_id)
  RETURNING app_user_id, user_kind, nota INTO u;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), CASE WHEN u.user_kind = 'freela' THEN 'Freela' ELSE 'Equipe' END)
    INTO v_nome FROM public.app_users WHERE id = u.app_user_id;

  INSERT INTO public.review_comments (video_version_id, author_name, author_user_id, is_team, author_tipo, timecode_ms, body)
  VALUES (p_version_id, COALESCE(v_nome, 'Equipe'), u.app_user_id, true, u.user_kind, 0, u.nota)
  RETURNING id INTO v_id;
  RETURN v_id;
END; $$;
REVOKE ALL ON FUNCTION public.plugin_upload_gravar_nota(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plugin_upload_gravar_nota(uuid, uuid, text) TO service_role;

COMMIT;
