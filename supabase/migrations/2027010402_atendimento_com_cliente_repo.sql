-- Traz para o repositório o que já mudou em produção em 31/12/2026 (migration de produção
-- aviso_video_liberado_falta_enviar, versão 20261231182430): o aviso deixa de dizer que o vídeo "foi para o
-- cliente" e passa a dizer que foi liberado e que falta enviar o link.
--
-- A função é a de 2026093340_automacoes.sql com esses dois textos trocados; o corpo é idêntico ao de produção.
-- Os gatilhos não são recriados. Em produção, rodar de novo não muda nada.

CREATE OR REPLACE FUNCTION public.atendimento_com_cliente()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_proj_name   text;
  v_task_titulo text;
  v_responsavel uuid;
  u RECORD;
BEGIN
  IF NEW.status IS DISTINCT FROM 'EM_REVISAO_CLIENTE' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NOT public.automacao_ativa('atendimento_com_cliente') THEN RETURN NEW; END IF;

  SELECT name INTO v_proj_name FROM projects WHERE id = NEW.project_id;
  SELECT titulo, responsavel_id INTO v_task_titulo, v_responsavel
    FROM project_tasks WHERE id = NEW.task_id;

  -- Entra na tarefa. auto_revisor = true é o que diz "entrou pelo automático":
  -- o ON CONFLICT preserva o false de quem foi posto à mão, e a saída do passo
  -- 7a só olha para o true.
  IF NEW.task_id IS NOT NULL THEN
    INSERT INTO task_collaborators (task_id, user_id, added_by, auto_revisor)
    SELECT NEW.task_id, pm.user_id, NULL::uuid, true
    FROM project_members pm
    JOIN app_users a ON a.id = pm.user_id AND a.status = 'ativo'
    WHERE pm.project_id = NEW.project_id
      AND pm.e_atendimento
      AND pm.user_id IS NOT NULL
      AND pm.user_id IS DISTINCT FROM v_responsavel
    ON CONFLICT (task_id, user_id) DO NOTHING;
  END IF;

  -- O aviso vai pra todo atendimento do projeto, inclusive quem já era
  -- responsável ou colaborador: a notícia é a passagem pro cliente, e ela
  -- interessa a ele do mesmo jeito. DISTINCT garante um aviso por pessoa.
  FOR u IN
    SELECT DISTINCT pm.user_id AS id
    FROM project_members pm
    JOIN app_users a ON a.id = pm.user_id AND a.status = 'ativo'
    WHERE pm.project_id = NEW.project_id
      AND pm.e_atendimento
      AND pm.user_id IS NOT NULL
  LOOP
    INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, data)
    VALUES (
      u.id, 'video_com_cliente', 'producao', 'high',
      'Vídeo liberado, falta enviar 🎬',
      COALESCE(NEW.file_name, 'Um vídeo') || ' de ' || COALESCE(v_proj_name, 'um projeto')
        || COALESCE(' · ' || v_task_titulo, '') || ' foi liberado na revisão. Falta enviar o link ao cliente.',
      '/producao/projetos?projectId=' || COALESCE(NEW.project_id::text, '') || '&tab=entregas',
      jsonb_build_object('video_version_id', NEW.id, 'project_id', NEW.project_id, 'versao', NEW.versao)
    );
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Falha no atendimento com cliente (vídeo %): %', NEW.id, SQLERRM;
  RETURN NEW;
END; $$;
