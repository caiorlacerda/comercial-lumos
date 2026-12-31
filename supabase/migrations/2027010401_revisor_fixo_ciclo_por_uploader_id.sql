-- A tarefa volta para quem enviou a versão recusada, inclusive quando é freela.
--
-- Parte do corpo de 2026093340_automacoes.sql (conferido igual ao de produção). O passo (a) não muda. No passo (b):
--   1. o editor é o uploaded_by_user_id, se for um cadastro ativo;
--   2. senão, o nome em uploaded_by sem o sufixo " (freela)", comparado por igualdade com nome ou e-mail de um
--      cadastro ativo (nunca por trecho), e só se der exatamente 1;
--   3. freela só recebe a tarefa se já a enxerga em freela_acessos. Se não enxerga, nada de acesso muda: quem cuida
--      do projeto é avisado (atendimento do projeto; sem nenhum, os admins), uma vez por versão.
-- O interruptor recusado_volta_pro_editor continua valendo, e qualquer erro vira aviso no log: nunca derruba o UPDATE.
--
-- Pressupõe 2027010400_video_uploaded_by_user_id.sql. O gatilho trg_revisor_fixo_ciclo não é recriado. Idempotente.

SET lock_timeout = '15s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'video_versions' AND column_name = 'uploaded_by_user_id') THEN
    RAISE EXCEPTION 'Abortado: aplique antes 2027010400_video_uploaded_by_user_id.sql (falta a coluna uploaded_by_user_id).';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.revisor_fixo_ciclo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_etapa    text;
  v_ids      uuid[];
  v_editor   uuid;
  v_nome     text;
  v_role     text;
  v_quem     text;
  v_projeto  uuid;
  v_titulo   text;
  v_destinos uuid[];
BEGIN
  IF NEW.task_id IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  -- (a) acabou a revisão da tarefa inteira?
  --     Quem responde continua sendo status_tarefa_pelos_videos (2026093322),
  --     a mesma conta que decide a etapa da tarefa pelo formato mais atrasado:
  --     só dá 'concluido' quando a versão atual de TODOS os formatos está
  --     aprovada. Nada de critério novo.
  v_etapa := public.status_tarefa_pelos_videos(NEW.task_id);
  IF v_etapa = 'concluido' THEN
    DELETE FROM task_collaborators tc
    WHERE tc.task_id = NEW.task_id
      AND tc.auto_revisor                      -- entrou pelo automático
      AND (
        -- e segue sendo revisor fixo…
        EXISTS (SELECT 1 FROM app_users a
                 WHERE a.id = tc.user_id AND a.revisor_fixo)
        -- …ou segue sendo o atendimento deste projeto
        OR EXISTS (SELECT 1 FROM project_members pm
                    WHERE pm.project_id = NEW.project_id
                      AND pm.user_id = tc.user_id
                      AND pm.e_atendimento)
      );
  END IF;

  -- (b) foi pra alteração: a tarefa volta pro editor que enviou
  IF NEW.status IN ('ALTERACOES_INTERNAS', 'ALTERACOES_CLIENTE')
     AND (NEW.uploaded_by_user_id IS NOT NULL OR COALESCE(btrim(NEW.uploaded_by), '') <> '')
     AND public.automacao_ativa('recusado_volta_pro_editor') THEN

    -- Pelo id de quem enviou.
    IF NEW.uploaded_by_user_id IS NOT NULL THEN
      SELECT a.id INTO v_editor FROM app_users a
      WHERE a.id = NEW.uploaded_by_user_id AND a.status = 'ativo';
    END IF;

    -- Sem id utilizável: pelo nome, sem o sufixo que o envio de freela acrescenta.
    IF v_editor IS NULL THEN
      v_nome := lower(btrim(regexp_replace(btrim(COALESCE(NEW.uploaded_by, '')), ' \(freela\)$', '', 'i')));
      IF v_nome <> '' THEN
        SELECT array_agg(a.id) INTO v_ids
        FROM app_users a
        WHERE a.status = 'ativo'
          AND (lower(btrim(a.full_name)) = v_nome OR lower(btrim(a.email)) = v_nome);
        IF array_length(v_ids, 1) = 1 THEN v_editor := v_ids[1]; END IF;
      END IF;
    END IF;

    IF v_editor IS NOT NULL THEN
      SELECT a.role::text, a.full_name INTO v_role, v_quem FROM app_users a WHERE a.id = v_editor;
      SELECT t.project_id, t.titulo INTO v_projeto, v_titulo FROM project_tasks t WHERE t.id = NEW.task_id;
      v_projeto := COALESCE(v_projeto, NEW.project_id);

      -- Mesma regra de freela_acesso_para(projeto, tarefa), mas pelo app_user_id (aqui não há o login do freela).
      IF v_role = 'freela' AND NOT EXISTS (
           SELECT 1 FROM freela_acessos f
           WHERE f.app_user_id = v_editor
             AND f.project_id = v_projeto
             AND (f.task_id IS NULL OR f.task_id = NEW.task_id)
             AND f.ativo
             AND (f.valido_ate IS NULL OR f.valido_ate > now())
             AND f.ver_tarefas
         ) THEN
        -- Não reatribui e não amplia acesso: avisa quem resolve, uma vez por versão.
        IF NOT EXISTS (SELECT 1 FROM notifications n
                       WHERE n.event_type = 'video_freela_sem_acesso'
                         AND n.data->>'video_version_id' = NEW.id::text) THEN
          SELECT array_agg(DISTINCT pm.user_id) INTO v_destinos
          FROM project_members pm
          JOIN app_users a ON a.id = pm.user_id AND a.status = 'ativo'
          WHERE pm.project_id = v_projeto AND pm.e_atendimento;

          IF v_destinos IS NULL THEN
            SELECT array_agg(a.id) INTO v_destinos
            FROM app_users a WHERE a.status = 'ativo' AND a.role::text = 'admin';
          END IF;

          INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, data)
          SELECT d.id, 'video_freela_sem_acesso', 'producao', 'high',
                 'Vídeo voltou para ajuste, freela sem acesso à tarefa',
                 COALESCE(NEW.file_name, 'Um vídeo') || ' (v' || COALESCE(NEW.versao, 1) || ')'
                   || COALESCE(' · ' || v_titulo, '') || ': ' || COALESCE(v_quem, 'o freela')
                   || ' enviou esta versão, mas não tem acesso à tarefa. Libere o acesso ou escolha outra pessoa.',
                 '/producao/projetos?projectId=' || v_projeto::text || '&taskId=' || NEW.task_id::text,
                 jsonb_build_object('video_version_id', NEW.id, 'project_id', v_projeto, 'task_id', NEW.task_id,
                                    'versao', NEW.versao, 'freela_id', v_editor)
          FROM unnest(v_destinos) AS d(id);
        END IF;
      ELSE
        -- O IS DISTINCT FROM evita escrita à toa e, com ela, o segundo aviso de
        -- "tarefa atribuída" pra quem já é o responsável.
        UPDATE project_tasks
        SET responsavel_id = v_editor
        WHERE id = NEW.task_id
          AND responsavel_id IS DISTINCT FROM v_editor;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Falha no ciclo do revisor fixo (vídeo %): %', NEW.id, SQLERRM;
  RETURN NEW;
END; $$;
