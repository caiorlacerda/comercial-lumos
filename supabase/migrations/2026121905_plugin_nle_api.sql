-- PLUGIN DE REVISÃO (Premiere Pro / DaVinci Resolve): login por código de dispositivo.
--
-- Fluxo: o plugin pede um código "LULU-XXXX" (plugin-auth-start), a pessoa autoriza em /plugin/conectar
-- (plugin-auth-authorize) e o plugin troca o código por um token opaco (plugin-auth-poll). Aqui ficam só as duas
-- tabelas e as duas funções atômicas. Nada do que já existe é alterado.
--
-- Segurança: RLS ligado e NENHUMA policy para anon/authenticated; tudo passa pelas Edge Functions (service_role).
-- O secret e o token só existem em claro na resposta da função: no banco ficam só os hashes SHA-256.
--
-- Segura para rodar mais de uma vez.
-- Rollback (se precisar desfazer):
--   DROP FUNCTION IF EXISTS public.plugin_auth_consumir(text, text, text);
--   DROP FUNCTION IF EXISTS public.plugin_auth_autorizar(text, uuid);
--   DROP TABLE IF EXISTS public.plugin_sessions;
--   DROP TABLE IF EXISTS public.plugin_auth_codes;

-- ============================================================================
-- 1) CÓDIGOS DE AUTORIZAÇÃO (vivem 10 minutos)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.plugin_auth_codes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL,                                   -- "LULU-XXXX"
  secret_hash      text NOT NULL,                                   -- SHA-256 hex do secret
  status           text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'authorized', 'consumed', 'expired')),
  user_kind        text NULL CHECK (user_kind IN ('equipe', 'freela')),
  app_user_id      uuid NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  freela_acesso_id uuid NULL REFERENCES public.freela_acessos(id) ON DELETE SET NULL,  -- sempre NULL: só compatibilidade
  device_label     text NULL,                                       -- ex.: "Premiere Pro CEP" (vai para a sessão)
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,                            -- created_at + 10 minutos
  authorized_at    timestamptz NULL,
  consumed_at      timestamptz NULL,
  created_ip_hash  text NULL                                        -- só para o limite de abuso
);

-- O código só precisa ser único enquanto está vivo.
CREATE UNIQUE INDEX IF NOT EXISTS plugin_auth_codes_code_vivo_uq
  ON public.plugin_auth_codes (code) WHERE status IN ('pending', 'authorized');
CREATE INDEX IF NOT EXISTS plugin_auth_codes_expires_at_idx ON public.plugin_auth_codes (expires_at);
CREATE INDEX IF NOT EXISTS plugin_auth_codes_ip_idx ON public.plugin_auth_codes (created_ip_hash, created_at);

-- ============================================================================
-- 2) SESSÕES DO PLUGIN (token opaco, 30 dias)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.plugin_sessions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash       text NOT NULL UNIQUE,                            -- SHA-256 hex do token
  user_kind        text NOT NULL CHECK (user_kind IN ('equipe', 'freela')),
  app_user_id      uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  freela_acesso_id uuid NULL REFERENCES public.freela_acessos(id) ON DELETE SET NULL,  -- sempre NULL: a permissão do freela é lida a cada chamada
  display_name     text NULL,
  email            text NULL,
  device_label     text NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,                            -- created_at + 30 dias
  revoked_at       timestamptz NULL,
  last_used_at     timestamptz NULL
);

CREATE INDEX IF NOT EXISTS plugin_sessions_app_user_idx ON public.plugin_sessions (app_user_id);
CREATE INDEX IF NOT EXISTS plugin_sessions_expires_at_idx ON public.plugin_sessions (expires_at);

-- ============================================================================
-- 3) SEGURANÇA: só o service_role (Edge Functions) toca nas tabelas
-- ============================================================================
ALTER TABLE public.plugin_auth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plugin_sessions   ENABLE ROW LEVEL SECURITY;
-- Sem nenhuma policy para anon ou authenticated, de propósito.

REVOKE ALL ON public.plugin_auth_codes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.plugin_sessions   FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.plugin_auth_codes TO service_role;
GRANT ALL ON public.plugin_sessions   TO service_role;

-- ============================================================================
-- 4) FUNÇÕES ATÔMICAS
-- ============================================================================

-- Autoriza o código com o usuário logado no app (p_auth_user_id = auth.uid(), validado na Edge Function).
-- Equipe interna ativa e freela ativo passam; quem não tem cadastro ativo em app_users, não.
CREATE OR REPLACE FUNCTION public.plugin_auth_autorizar(p_code text, p_auth_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  u record;
  c record;
  v_kind text;
BEGIN
  SELECT id, full_name, role::text AS role, status INTO u
  FROM public.app_users WHERE auth_user_id = p_auth_user_id;
  IF NOT FOUND OR u.status IS DISTINCT FROM 'ativo' THEN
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
$$;

-- Troca o código autorizado por uma sessão, UMA vez. O token é gerado na Edge Function (que passa só o hash):
-- assim o token em claro nunca passa pelo banco, e duas consultas simultâneas do poll não criam duas sessões
-- (a segunda espera o FOR UPDATE, encontra o código 'consumed' e recebe 'expired').
-- Devolve { status: 'pending' | 'expired' } ou { status: 'authorized', expires_at, user: { id, name, email, kind } };
-- a Edge Function acrescenta o token.
CREATE OR REPLACE FUNCTION public.plugin_auth_consumir(p_code text, p_secret_hash text, p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  IF NOT FOUND OR u.status IS DISTINCT FROM 'ativo'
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
$$;

REVOKE ALL ON FUNCTION public.plugin_auth_autorizar(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.plugin_auth_consumir(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plugin_auth_autorizar(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.plugin_auth_consumir(text, text, text) TO service_role;
