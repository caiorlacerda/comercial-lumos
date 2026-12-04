-- ENTREGAS POR ÁREA: checklist dentro da tarefa (pedido #17 da Tawany, 04/12)
--
-- O QUE FAZ: cria a tabela nova public.task_area_entregas (uma linha por área + responsável), com:
--   · quem marcou e quando (feito_por, feito_em) gravados pelo banco, não pelo navegador;
--   · quando TODAS as linhas ficam marcadas, a tarefa avança para "Revisão interna", só se estiver numa
--     etapa anterior (na_fila, roteiro, captacao, em_progresso). Desmarcar depois não volta a etapa;
--   · ao marcar uma linha, avisa o responsável da próxima linha pendente (notificação do app).
--   RLS: só a equipe (is_team()). Cliente do portal e visitante não leem nem escrevem.
-- O QUE NÃO FAZ: não altera nenhuma tabela, coluna, política ou gatilho que já existe.
--
-- Pressupõe is_team() e update_updated_at(). Roda uma vez só (falha se a tabela já existir).

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.is_team()') IS NULL THEN
    RAISE EXCEPTION 'Abortado: falta a função public.is_team().';
  END IF;
END $$;

CREATE TABLE public.task_area_entregas (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id               uuid NOT NULL REFERENCES public.project_tasks(id) ON DELETE CASCADE,
  area                  text CHECK (area IN ('roteiro', 'captacao', 'edicao', 'motion', 'criacao', 'design', 'foto', 'outro')),
  responsavel_id        uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  responsavel_freela_id uuid REFERENCES public.fornecedores(id) ON DELETE SET NULL,
  ordem                 integer NOT NULL DEFAULT 0,
  feito                 boolean NOT NULL DEFAULT false,
  feito_por             uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  feito_em              timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT task_area_entregas_um_responsavel CHECK (responsavel_id IS NULL OR responsavel_freela_id IS NULL)
);

CREATE INDEX idx_task_area_entregas_tarefa ON public.task_area_entregas (task_id, ordem);

-- 1) Carimbo: quem marcou e quando é o banco que diz.
CREATE FUNCTION public.task_area_entregas_carimbo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.feito IS DISTINCT FROM OLD.feito THEN
    IF NEW.feito THEN
      NEW.feito_em := now();
      NEW.feito_por := (SELECT id FROM app_users WHERE auth_user_id = auth.uid() AND status = 'ativo' LIMIT 1);
    ELSE
      NEW.feito_em := NULL;
      NEW.feito_por := NULL;
    END IF;
  ELSE
    -- A marca já gravada não se reescreve. (Só passa o NULL que o banco põe quando o usuário é apagado.)
    NEW.feito_em := OLD.feito_em;
    IF NEW.feito_por IS NOT NULL THEN NEW.feito_por := OLD.feito_por; END IF;
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER trg_task_area_entregas_carimbo
  BEFORE INSERT OR UPDATE ON public.task_area_entregas
  FOR EACH ROW EXECUTE FUNCTION public.task_area_entregas_carimbo();

-- 2) Depois de marcar (ou de tirar a última linha pendente): avança a tarefa ou avisa o próximo.
CREATE FUNCTION public.task_area_entregas_depois()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_task     uuid;
  t          record;
  prox       record;
  actor      uuid;
  v_total    integer;
  v_feitas   integer;
  v_videos   integer;
  v_travado  boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Tirar uma linha já feita não completa nada.
    IF OLD.feito THEN RETURN NULL; END IF;
    v_task := OLD.task_id;
  ELSE
    -- Só interessa quando a linha passa a feita.
    IF NOT (NEW.feito AND NOT OLD.feito) THEN RETURN NULL; END IF;
    v_task := NEW.task_id;
  END IF;

  -- Trava a tarefa: duas pessoas marcando as duas últimas linhas ao mesmo tempo são contadas em fila.
  SELECT id, titulo, status, project_id, deleted_at INTO t
  FROM project_tasks WHERE id = v_task FOR NO KEY UPDATE;
  IF NOT FOUND OR t.deleted_at IS NOT NULL THEN RETURN NULL; END IF;

  SELECT count(*), count(*) FILTER (WHERE feito) INTO v_total, v_feitas
  FROM task_area_entregas WHERE task_id = v_task;

  IF v_total > 0 AND v_total = v_feitas THEN
    IF t.status IN ('na_fila', 'roteiro', 'captacao', 'em_progresso') THEN
      -- Com um único vídeo, mudar a etapa da tarefa muda o vídeo junto: se ele já está com o cliente
      -- ou aprovado, não avança (puxaria o vídeo de volta para a revisão interna).
      SELECT count(DISTINCT COALESCE(group_id, id)) INTO v_videos FROM video_versions WHERE task_id = v_task;
      v_travado := v_videos = 1 AND (
        SELECT status::text FROM video_versions WHERE task_id = v_task ORDER BY versao DESC LIMIT 1
      ) IN ('EM_REVISAO_CLIENTE', 'APROVADO');
      IF NOT COALESCE(v_travado, false) THEN
        UPDATE project_tasks SET status = 'revisao_interna' WHERE id = v_task;
      END IF;
    END IF;
    RETURN NULL;
  END IF;

  IF TG_OP <> 'UPDATE' THEN RETURN NULL; END IF;

  -- Aviso ao responsável da próxima linha pendente depois da que foi marcada.
  BEGIN
    SELECT e.id, e.area, e.responsavel_id INTO prox
    FROM task_area_entregas e
    WHERE e.task_id = v_task AND NOT e.feito
      AND (e.ordem, e.created_at, e.id) > (NEW.ordem, NEW.created_at, NEW.id)
    ORDER BY e.ordem, e.created_at, e.id
    LIMIT 1;

    actor := (SELECT id FROM app_users WHERE auth_user_id = auth.uid() AND status = 'ativo' LIMIT 1);

    IF prox.responsavel_id IS NOT NULL
       AND prox.responsavel_id IS DISTINCT FROM actor
       AND EXISTS (SELECT 1 FROM app_users WHERE id = prox.responsavel_id AND status = 'ativo')
       -- marcar, desmarcar e marcar de novo não empilha avisos não lidos
       AND NOT EXISTS (
         SELECT 1 FROM notifications n
         WHERE n.user_id = prox.responsavel_id AND n.event_type = 'checklist_sua_vez'
           AND n.read_at IS NULL AND n.data ->> 'checklist_linha_id' = prox.id::text
       )
    THEN
      INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, data, actor_id)
      VALUES (
        prox.responsavel_id, 'checklist_sua_vez', 'producao', 'normal',
        'Chegou a sua vez',
        'A parte anterior de "' || t.titulo || '" foi entregue. Agora é a sua'
          || COALESCE(' (' || CASE prox.area
               WHEN 'roteiro' THEN 'Roteiro' WHEN 'captacao' THEN 'Captação' WHEN 'edicao' THEN 'Edição'
               WHEN 'motion' THEN 'Motion' WHEN 'criacao' THEN 'Criação' WHEN 'design' THEN 'Design'
               WHEN 'foto' THEN 'Foto' WHEN 'outro' THEN 'Reunião/Outro' END || ')', '') || '.',
        '/producao/projetos?projectId=' || COALESCE(t.project_id::text, '') || '&taskId=' || t.id::text,
        jsonb_build_object('task_id', t.id, 'project_id', t.project_id, 'checklist_linha_id', prox.id),
        actor
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Falha ao avisar o próximo do checklist da tarefa %: %', v_task, SQLERRM;
  END;

  RETURN NULL;
END; $$;

CREATE TRIGGER trg_task_area_entregas_depois
  AFTER UPDATE OF feito OR DELETE ON public.task_area_entregas
  FOR EACH ROW EXECUTE FUNCTION public.task_area_entregas_depois();

-- Funções de gatilho não se chamam pela API.
REVOKE ALL ON FUNCTION public.task_area_entregas_carimbo() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.task_area_entregas_depois()  FROM PUBLIC, anon, authenticated;

-- 3) Acesso: só a equipe.
ALTER TABLE public.task_area_entregas ENABLE ROW LEVEL SECURITY;
CREATE POLICY equipe_task_area_entregas ON public.task_area_entregas
  FOR ALL TO authenticated
  USING ((SELECT public.is_team())) WITH CHECK ((SELECT public.is_team()));

REVOKE ALL ON public.task_area_entregas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_area_entregas TO authenticated;
GRANT ALL ON public.task_area_entregas TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- PLANO DE VOLTA (apaga os checklists):
--   DROP TABLE public.task_area_entregas;
--   DROP FUNCTION public.task_area_entregas_carimbo();
--   DROP FUNCTION public.task_area_entregas_depois();
