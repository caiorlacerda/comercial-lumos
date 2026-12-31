-- Revisor • Qualidade (PR 2, entrega 4): papel próprio do bot.
--
-- Nenhum papel atual serve: todo papel diferente de 'freela' é "equipe interna" e, pelo RLS, lê e altera orçamentos,
-- clientes e contratos; 'freela' tem regras próprias. O papel 'revisor' fica FORA da equipe interna: o login do bot
-- não passa em nenhuma política de equipe e age somente pela Edge Function revisor-api.
--
-- As funções reescritas abaixo partem da definição em produção; em cada uma muda apenas a condição que trata o papel.
-- Para todos os outros usuários nada muda.
--
-- O valor novo do enum não é usado nesta mesma transação: toda comparação é feita sobre role::text.
-- Esta migration NÃO cria o usuário do bot.

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'revisor';

-- Verdadeiro só para o login ativo do bot.
CREATE OR REPLACE FUNCTION public.eh_bot_revisor()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND u.role::text = 'revisor'
  );
$$;
REVOKE ALL ON FUNCTION public.eh_bot_revisor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.eh_bot_revisor() TO authenticated, service_role;

-- ── 1) Equipe interna: o bot fica de fora ────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.is_equipe_interna()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND COALESCE(u.role::text,'') NOT IN ('freela','revisor')
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_team()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND COALESCE(u.role::text,'') NOT IN ('freela','revisor')
  );
$function$;

-- ── 2) Outras portas que tratavam "não freela" como equipe ───────────────────────────────────────
-- custom_permissions só acrescenta permissão de tela; sem isto, uma chave marcada no perfil do bot abriria estas.

CREATE OR REPLACE FUNCTION public.pendencias_pessoais_dono_atual()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT u.id
  FROM public.app_users u
  WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND u.role::text NOT IN ('freela', 'revisor')
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.tem_acesso_socios_todo()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.socios_todo_acesso a
    JOIN public.app_users u ON u.id = a.user_id
    WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND u.role::text NOT IN ('freela', 'revisor')
  );
$function$;

CREATE OR REPLACE FUNCTION public.pode_editar_cronograma()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text NOT IN ('freela', 'revisor')
      AND CASE
            WHEN jsonb_exists(COALESCE(u.custom_permissions, '{}'::jsonb), 'cronograma_editar')
              THEN u.custom_permissions ->> 'cronograma_editar' = 'true'
            ELSE u.role IN ('admin', 'producao')
          END
  );
$function$;

CREATE OR REPLACE FUNCTION public.pode_fechar_agenda()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text NOT IN ('freela', 'revisor')
      AND CASE
            -- Chave presente em custom_permissions vence o padrão do papel,
            -- pra liberar (true) e pra bloquear (false). Mesma ordem do can().
            WHEN jsonb_exists(COALESCE(u.custom_permissions, '{}'::jsonb), 'fechar_agenda')
              THEN u.custom_permissions ->> 'fechar_agenda' = 'true'
            ELSE u.role IN ('admin', 'producao')
          END
  );
$function$;

CREATE OR REPLACE FUNCTION public.pode_portfolio()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text NOT IN ('freela', 'revisor')
      AND CASE
            -- Chave presente em custom_permissions vence o padrão do papel (liberar e bloquear).
            WHEN jsonb_exists(COALESCE(u.custom_permissions, '{}'::jsonb), 'portfolio')
              THEN (u.custom_permissions ->> 'portfolio')::boolean
            ELSE u.role IN ('admin', 'producao')
          END
  );
$function$;

CREATE OR REPLACE FUNCTION public.pode_ver_financeiro()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text NOT IN ('freela', 'revisor')
      AND (u.role = 'admin' OR u.custom_permissions ->> 'financeiro_admin' = 'true')
  );
$function$;

-- ── 3) Plugin Premiere/DaVinci: o bot não autoriza nem mantém sessão ──────────────────────────────

CREATE OR REPLACE FUNCTION public.plugin_auth_autorizar(p_code text, p_auth_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  u record;
  c record;
  v_kind text;
BEGIN
  SELECT id, full_name, role::text AS role, status INTO u
  FROM public.app_users WHERE auth_user_id = p_auth_user_id;
  IF NOT FOUND OR u.status IS DISTINCT FROM 'ativo' OR u.role = 'revisor' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sem_permissao');
  END IF;
  v_kind := CASE WHEN u.role = 'freela' THEN 'freela' ELSE 'equipe' END;

  -- Se houver mais de uma linha com o mesmo código (as antigas já mortas), vale a mais recente.
  SELECT * INTO c FROM public.plugin_auth_codes
  WHERE code = p_code ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'codigo_invalido');
  END IF;

  IF c.status = 'expired' OR (c.status IN ('pending', 'authorized') AND c.expires_at <= now()) THEN
    UPDATE public.plugin_auth_codes SET status = 'expired' WHERE id = c.id AND status <> 'expired';
    RETURN jsonb_build_object('ok', false, 'error', 'codigo_expirado');
  END IF;
  IF c.status = 'consumed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'codigo_ja_usado');
  END IF;
  IF c.status = 'authorized' THEN
    IF c.app_user_id = u.id THEN
      RETURN jsonb_build_object('ok', true, 'user', jsonb_build_object('name', u.full_name, 'kind', v_kind));
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'codigo_ja_autorizado');
  END IF;

  UPDATE public.plugin_auth_codes
     SET status = 'authorized', authorized_at = now(), app_user_id = u.id, user_kind = v_kind
   WHERE id = c.id;
  RETURN jsonb_build_object('ok', true, 'user', jsonb_build_object('name', u.full_name, 'kind', v_kind));
END;
$function$;

CREATE OR REPLACE FUNCTION public.plugin_auth_consumir(p_code text, p_secret_hash text, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c record;
  u record;
  v_expira timestamptz;
BEGIN
  IF p_token_hash IS NULL OR length(p_token_hash) < 32 THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;

  SELECT * INTO c FROM public.plugin_auth_codes
  WHERE code = p_code AND status IN ('pending', 'authorized')
  FOR UPDATE;
  -- Não existe, já consumido, expirado ou secret errado: mesma resposta (não revela se o código existe).
  IF NOT FOUND OR c.secret_hash IS DISTINCT FROM p_secret_hash THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;

  IF c.expires_at <= now() THEN
    UPDATE public.plugin_auth_codes SET status = 'expired' WHERE id = c.id;
    RETURN jsonb_build_object('status', 'expired');
  END IF;

  IF c.status = 'pending' THEN
    RETURN jsonb_build_object('status', 'pending');
  END IF;

  -- authorized: a conta precisa continuar ativa e no mesmo tipo (equipe x freela).
  SELECT id, full_name, email, role::text AS role, status INTO u
  FROM public.app_users WHERE id = c.app_user_id;
  IF NOT FOUND OR u.status IS DISTINCT FROM 'ativo' OR u.role = 'revisor'
     OR (c.user_kind = 'freela' AND u.role <> 'freela')
     OR (c.user_kind = 'equipe' AND u.role = 'freela') THEN
    UPDATE public.plugin_auth_codes SET status = 'expired' WHERE id = c.id;
    RETURN jsonb_build_object('status', 'expired');
  END IF;

  v_expira := now() + interval '30 days';
  INSERT INTO public.plugin_sessions (token_hash, user_kind, app_user_id, display_name, email, device_label, expires_at)
  VALUES (p_token_hash, c.user_kind, u.id, u.full_name, u.email, c.device_label, v_expira);

  UPDATE public.plugin_auth_codes SET status = 'consumed', consumed_at = now() WHERE id = c.id;

  RETURN jsonb_build_object(
    'status', 'authorized',
    'expires_at', v_expira,
    'user', jsonb_build_object('id', u.id, 'name', u.full_name, 'email', u.email, 'kind', c.user_kind)
  );
END;
$function$;

-- ── 4) O bot não é pessoa da equipe ───────────────────────────────────────────────────────────────
-- A linha do bot só é lida por admin (que o desativa na tela Equipe) e por ele mesmo. Como o admin passa a
-- recebê-la, as listas de pessoas do app filtram o papel 'revisor' (src/lib/bot.ts).
-- Funções SECURITY DEFINER e service_role não passam por RLS.
DROP POLICY IF EXISTS bot_revisor_so_admin_ve ON public.app_users;
CREATE POLICY bot_revisor_so_admin_ve ON public.app_users AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    COALESCE(role::text, '') <> 'revisor'
    OR auth_user_id = (SELECT auth.uid())
    OR (SELECT public.get_user_role())::text = 'admin'
  );

CREATE OR REPLACE FUNCTION public.handle_project_closed_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE active_user_id UUID; u_record RECORD;
BEGIN
  IF OLD.status != 'concluido' AND NEW.status = 'concluido' THEN
    BEGIN
      active_user_id := (SELECT id FROM public.app_users WHERE auth_user_id = auth.uid() AND status = 'ativo');
      FOR u_record IN SELECT id FROM public.app_users
        WHERE status = 'ativo' AND role::text NOT IN ('freela', 'revisor') AND id != COALESCE(active_user_id, '00000000-0000-0000-0000-000000000000')
      LOOP
        INSERT INTO public.notifications (user_id, event_type, category, priority, title, body, link, data, actor_id, scope)
        VALUES (u_record.id, 'projeto_encerrado', 'producao', 'normal',
          'Projeto encerrado', 'O projeto "' || NEW.name || '" foi concluído e encerrado.',
          '/producao/projetos?projectId=' || COALESCE(NEW.id::text, ''),
          jsonb_build_object('project_id', NEW.id), active_user_id, 'team');
      END LOOP;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'project closed notif %: %', NEW.id, SQLERRM; END;
  END IF;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.get_activity_ranking(p_days integer DEFAULT 7)
 RETURNS TABLE(user_id uuid, full_name text, avatar_url text, role text, tarefas_criadas bigint, edicoes_tarefa bigint, comentarios bigint, comentarios_video bigint, documentos bigint, total bigint, dias_ativos bigint, minutos_online bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_since timestamptz;
BEGIN
  IF (SELECT au.role FROM app_users au WHERE au.auth_user_id = auth.uid() AND au.status = 'ativo') <> 'admin' THEN
    RAISE EXCEPTION 'Apenas administradores podem ver o ranking de atividade.';
  END IF;
  v_since := now() - (GREATEST(p_days, 1) || ' days')::interval;
  RETURN QUERY
  WITH ta AS (
    SELECT actor_id AS uid,
           count(*) FILTER (WHERE action = 'created') AS criadas,
           count(*) FILTER (WHERE action <> 'created') AS edicoes
    FROM task_activity WHERE created_at >= v_since AND actor_id IS NOT NULL GROUP BY actor_id
  ),
  tc AS (SELECT tcm.user_id AS uid, count(*) AS c FROM task_comments tcm WHERE tcm.created_at >= v_since GROUP BY tcm.user_id),
  rc AS (SELECT author_user_id AS uid, count(*) AS c FROM review_comments WHERE is_team = true AND created_at >= v_since AND author_user_id IS NOT NULL GROUP BY author_user_id),
  pd AS (SELECT created_by AS uid, count(*) AS c FROM project_documents WHERE created_at >= v_since AND created_by IS NOT NULL GROUP BY created_by),
  dias AS (
    SELECT uid, count(DISTINCT d) AS n FROM (
      SELECT actor_id AS uid, created_at::date AS d FROM task_activity WHERE created_at >= v_since AND actor_id IS NOT NULL
      UNION ALL SELECT user_id, created_at::date FROM task_comments WHERE created_at >= v_since
      UNION ALL SELECT author_user_id, created_at::date FROM review_comments WHERE is_team = true AND created_at >= v_since AND author_user_id IS NOT NULL
      UNION ALL SELECT created_by, created_at::date FROM project_documents WHERE created_at >= v_since AND created_by IS NOT NULL
    ) x GROUP BY uid
  ),
  onl AS (SELECT pdl.user_id AS uid, sum(pdl.minutes) AS mins FROM presence_daily pdl WHERE pdl.day >= v_since::date GROUP BY pdl.user_id)
  SELECT
    u.id, u.full_name, u.avatar_url, u.role::text,
    COALESCE(ta.criadas, 0), COALESCE(ta.edicoes, 0),
    COALESCE(tc.c, 0), COALESCE(rc.c, 0), COALESCE(pd.c, 0),
    COALESCE(ta.criadas, 0) + COALESCE(ta.edicoes, 0) + COALESCE(tc.c, 0) + COALESCE(rc.c, 0) + COALESCE(pd.c, 0),
    COALESCE(dias.n, 0), COALESCE(onl.mins, 0)
  FROM app_users u
  LEFT JOIN ta ON ta.uid = u.id
  LEFT JOIN tc ON tc.uid = u.id
  LEFT JOIN rc ON rc.uid = u.id
  LEFT JOIN pd ON pd.uid = u.id
  LEFT JOIN dias ON dias.uid = u.id
  LEFT JOIN onl ON onl.uid = u.id
  WHERE u.status = 'ativo' AND u.role::text <> 'revisor'
  ORDER BY 10 DESC, 11 DESC;
END; $function$;

CREATE OR REPLACE FUNCTION public.app_users_protege_acesso()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Só vigia quem chega pela API do app.
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF public.get_user_role() = 'admin' THEN
    RETURN NEW;
  END IF;

  IF NEW.role               IS DISTINCT FROM OLD.role
  OR NEW.status             IS DISTINCT FROM OLD.status
  OR NEW.custom_permissions IS DISTINCT FROM OLD.custom_permissions
  OR NEW.hidden             IS DISTINCT FROM OLD.hidden
  OR NEW.auth_user_id       IS DISTINCT FROM OLD.auth_user_id
  OR NEW.email              IS DISTINCT FROM OLD.email
  OR NEW.invited_by         IS DISTINCT FROM OLD.invited_by
  OR NEW.joined_at          IS DISTINCT FROM OLD.joined_at
  OR NEW.fornecedor_id      IS DISTINCT FROM OLD.fornecedor_id
  OR (OLD.role::text IN ('freela', 'revisor') AND NEW.revisor_fixo IS DISTINCT FROM OLD.revisor_fixo)
  THEN
    RAISE EXCEPTION 'Só administradores podem alterar cargo, status e permissões.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END; $function$;

NOTIFY pgrst, 'reload schema';
