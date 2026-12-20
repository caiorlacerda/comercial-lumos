-- Teste das funções do login do plugin (Premiere / DaVinci). Rodar num banco LOCAL que já tenha a migration
-- 2026121905 e as tabelas app_users e freela_acessos (supabase db reset). Tudo termina em ROLLBACK.
-- Uso: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_plugin_nle_api.sql
BEGIN;

DO $$
DECLARE
  v_equipe uuid; v_freela uuid; v_inativo uuid; v_outro uuid;
  v_auth_equipe uuid := gen_random_uuid(); v_auth_freela uuid := gen_random_uuid();
  v_auth_inativo uuid := gen_random_uuid(); v_auth_outro uuid := gen_random_uuid(); v_auth_sem uuid := gen_random_uuid();
  r jsonb;
  h_secret text := repeat('a', 64);
  h_token1 text := repeat('b', 64);
  h_token2 text := repeat('c', 64);
  n int;
BEGIN
  INSERT INTO public.app_users (auth_user_id, full_name, email, role, status)
    VALUES (v_auth_equipe, 'Equipe Teste', 'equipe@teste.local', 'admin', 'ativo') RETURNING id INTO v_equipe;
  INSERT INTO public.app_users (auth_user_id, full_name, email, role, status)
    VALUES (v_auth_freela, 'Freela Teste', 'freela@teste.local', 'freela', 'ativo') RETURNING id INTO v_freela;
  INSERT INTO public.app_users (auth_user_id, full_name, email, role, status)
    VALUES (v_auth_inativo, 'Inativo Teste', 'inativo@teste.local', 'producao', 'inativo') RETURNING id INTO v_inativo;
  INSERT INTO public.app_users (auth_user_id, full_name, email, role, status)
    VALUES (v_auth_outro, 'Outro Teste', 'outro@teste.local', 'producao', 'ativo') RETURNING id INTO v_outro;

  INSERT INTO public.plugin_auth_codes (code, secret_hash, expires_at, device_label)
    VALUES ('LULU-TST1', h_secret, now() + interval '10 minutes', 'Premiere Pro CEP');

  -- 1) pending: poll devolve pending
  r := public.plugin_auth_consumir('LULU-TST1', h_secret, h_token1);
  IF r->>'status' <> 'pending' THEN RAISE EXCEPTION '1: esperava pending, veio %', r; END IF;

  -- 2) secret errado e código inexistente: expired (não revela nada)
  IF public.plugin_auth_consumir('LULU-TST1', repeat('z', 64), h_token1)->>'status' <> 'expired' THEN RAISE EXCEPTION '2a'; END IF;
  IF public.plugin_auth_consumir('LULU-NOPE', h_secret, h_token1)->>'status' <> 'expired' THEN RAISE EXCEPTION '2b'; END IF;
  -- e token_hash curto demais nunca cria sessão
  IF public.plugin_auth_consumir('LULU-TST1', h_secret, 'curto')->>'status' <> 'expired' THEN RAISE EXCEPTION '2c'; END IF;

  -- 3) autorizar: usuário sem cadastro, inativo; código inexistente
  IF public.plugin_auth_autorizar('LULU-TST1', v_auth_sem)->>'error' <> 'sem_permissao' THEN RAISE EXCEPTION '3a'; END IF;
  IF public.plugin_auth_autorizar('LULU-TST1', v_auth_inativo)->>'error' <> 'sem_permissao' THEN RAISE EXCEPTION '3b'; END IF;
  IF public.plugin_auth_autorizar('LULU-NOPE', v_auth_equipe)->>'error' <> 'codigo_invalido' THEN RAISE EXCEPTION '3c'; END IF;

  -- 4) autorizar de verdade (freela), idempotente para o mesmo usuário, recusado para outro
  r := public.plugin_auth_autorizar('LULU-TST1', v_auth_freela);
  IF NOT (r->>'ok')::boolean OR r#>>'{user,kind}' <> 'freela' THEN RAISE EXCEPTION '4a: %', r; END IF;
  IF NOT (public.plugin_auth_autorizar('LULU-TST1', v_auth_freela)->>'ok')::boolean THEN RAISE EXCEPTION '4b idempotente'; END IF;
  IF public.plugin_auth_autorizar('LULU-TST1', v_auth_outro)->>'error' <> 'codigo_ja_autorizado' THEN RAISE EXCEPTION '4c'; END IF;

  -- 5) consumo: UMA vez. A segunda consulta recebe expired. Sessão criada só com o hash.
  r := public.plugin_auth_consumir('LULU-TST1', h_secret, h_token1);
  IF r->>'status' <> 'authorized' OR r#>>'{user,kind}' <> 'freela' OR (r#>>'{user,id}')::uuid <> v_freela
     OR r#>>'{user,name}' <> 'Freela Teste' OR r#>>'{user,email}' <> 'freela@teste.local' THEN RAISE EXCEPTION '5a: %', r; END IF;
  IF r ? 'token' THEN RAISE EXCEPTION '5b: o banco não pode devolver token'; END IF;
  IF public.plugin_auth_consumir('LULU-TST1', h_secret, h_token2)->>'status' <> 'expired' THEN RAISE EXCEPTION '5c: consumiu duas vezes'; END IF;
  SELECT count(*) INTO n FROM public.plugin_sessions WHERE app_user_id = v_freela;
  IF n <> 1 THEN RAISE EXCEPTION '5d: % sessões', n; END IF;
  SELECT count(*) INTO n FROM public.plugin_sessions
    WHERE token_hash = h_token1 AND user_kind = 'freela' AND display_name = 'Freela Teste'
      AND device_label = 'Premiere Pro CEP' AND freela_acesso_id IS NULL
      AND expires_at > now() + interval '29 days' AND expires_at < now() + interval '31 days';
  IF n <> 1 THEN RAISE EXCEPTION '5e: sessão com campos errados'; END IF;
  IF public.plugin_auth_autorizar('LULU-TST1', v_auth_freela)->>'error' <> 'codigo_ja_usado' THEN RAISE EXCEPTION '5f'; END IF;

  -- 6) código expirado: pending vencido vira expired; autorizar devolve codigo_expirado
  INSERT INTO public.plugin_auth_codes (code, secret_hash, expires_at) VALUES ('LULU-TST2', h_secret, now() - interval '1 second');
  IF public.plugin_auth_consumir('LULU-TST2', h_secret, h_token2)->>'status' <> 'expired' THEN RAISE EXCEPTION '6a'; END IF;
  IF public.plugin_auth_autorizar('LULU-TST2', v_auth_equipe)->>'error' <> 'codigo_expirado' THEN RAISE EXCEPTION '6b'; END IF;
  IF (SELECT status FROM public.plugin_auth_codes WHERE code = 'LULU-TST2') <> 'expired' THEN RAISE EXCEPTION '6c'; END IF;

  -- 7) conta desativada depois de autorizar: não vira sessão
  INSERT INTO public.plugin_auth_codes (code, secret_hash, expires_at) VALUES ('LULU-TST3', h_secret, now() + interval '5 minutes');
  PERFORM public.plugin_auth_autorizar('LULU-TST3', v_auth_outro);
  UPDATE public.app_users SET status = 'inativo' WHERE id = v_outro;
  IF public.plugin_auth_consumir('LULU-TST3', h_secret, h_token2)->>'status' <> 'expired' THEN RAISE EXCEPTION '7a'; END IF;
  SELECT count(*) INTO n FROM public.plugin_sessions WHERE app_user_id = v_outro;
  IF n <> 0 THEN RAISE EXCEPTION '7b: criou sessão para conta inativa'; END IF;

  -- 8) papel mudou entre a autorização e o poll (equipe virou freela): recusado
  INSERT INTO public.plugin_auth_codes (code, secret_hash, expires_at) VALUES ('LULU-TST4', h_secret, now() + interval '5 minutes');
  PERFORM public.plugin_auth_autorizar('LULU-TST4', v_auth_equipe);
  UPDATE public.app_users SET role = 'freela' WHERE id = v_equipe;
  IF public.plugin_auth_consumir('LULU-TST4', h_secret, h_token2)->>'status' <> 'expired' THEN RAISE EXCEPTION '8'; END IF;
  UPDATE public.app_users SET role = 'admin' WHERE id = v_equipe;

  -- 9) equipe autoriza e consome: kind equipe
  INSERT INTO public.plugin_auth_codes (code, secret_hash, expires_at) VALUES ('LULU-TST5', h_secret, now() + interval '5 minutes');
  PERFORM public.plugin_auth_autorizar('LULU-TST5', v_auth_equipe);
  r := public.plugin_auth_consumir('LULU-TST5', h_secret, h_token2);
  IF r->>'status' <> 'authorized' OR r#>>'{user,kind}' <> 'equipe' THEN RAISE EXCEPTION '9: %', r; END IF;

  -- 10) código só precisa ser único enquanto vivo: reaproveitar um código já consumido é permitido; vivo duplicado, não
  INSERT INTO public.plugin_auth_codes (code, secret_hash, expires_at) VALUES ('LULU-TST1', h_secret, now() + interval '5 minutes');
  BEGIN
    INSERT INTO public.plugin_auth_codes (code, secret_hash, expires_at) VALUES ('LULU-TST1', h_secret, now() + interval '5 minutes');
    RAISE EXCEPTION '10: aceitou dois códigos vivos iguais';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END $$;

-- Segurança: anon e authenticated não leem as tabelas nem chamam as funções.
DO $$
BEGIN
  IF has_table_privilege('anon', 'public.plugin_sessions', 'SELECT') OR has_table_privilege('authenticated', 'public.plugin_sessions', 'SELECT')
     OR has_table_privilege('anon', 'public.plugin_auth_codes', 'SELECT') OR has_table_privilege('authenticated', 'public.plugin_auth_codes', 'INSERT') THEN
    RAISE EXCEPTION 'anon/authenticated com acesso às tabelas do plugin';
  END IF;
  IF has_function_privilege('anon', 'public.plugin_auth_consumir(text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.plugin_auth_autorizar(text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated executam as funções do plugin';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.plugin_auth_consumir(text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role precisa executar';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename IN ('plugin_sessions', 'plugin_auth_codes')) THEN
    RAISE EXCEPTION 'não pode haver policy nas tabelas do plugin';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.plugin_sessions'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.plugin_auth_codes'::regclass) THEN
    RAISE EXCEPTION 'RLS precisa estar ligado';
  END IF;
END $$;

SELECT 'OK: plugin_nle_api' AS resultado;
ROLLBACK;
