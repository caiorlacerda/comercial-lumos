-- supabase/tests/test_segredo_no_vault.sql
-- Confere o resultado da migration 2026121502_cron_segredo_no_vault.sql (rodar DEPOIS dela).
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK). Só IMPRIME CONTAGENS e "ok": nenhum valor de
-- segredo aparece na saída. Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_segredo_no_vault.sql
-- Qualquer problema interrompe com "FALHOU: ...". Com sucesso mostra "TODOS OS TESTES PASSARAM".

BEGIN;

CREATE FUNCTION pg_temp.confere(p_ok boolean, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_rotulo; END IF;
  RAISE NOTICE 'ok: %', p_rotulo;
END $$;

-- 1) O segredo está no Vault (só o tamanho é conferido) e a função o entrega
SELECT pg_temp.confere(
  (SELECT count(*) FROM vault.secrets WHERE name = 'drive_webhook_secret') = 1,
  'existe exatamente 1 segredo drive_webhook_secret no Vault');
SELECT pg_temp.confere(
  (SELECT length(private.drive_webhook_secret())) >= 32,
  'private.drive_webhook_secret() devolve um valor de 32+ caracteres');
SELECT pg_temp.confere(
  private.drive_webhook_secret() = (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'drive_webhook_secret'),
  'o valor da função é o do Vault');

-- 2) Ninguém de fora executa a função
SELECT pg_temp.confere(NOT has_function_privilege('anon', 'private.drive_webhook_secret()', 'EXECUTE'), 'anon NÃO executa private.drive_webhook_secret()');
SELECT pg_temp.confere(NOT has_function_privilege('authenticated', 'private.drive_webhook_secret()', 'EXECUTE'), 'authenticated NÃO executa private.drive_webhook_secret()');
SELECT pg_temp.confere(NOT has_schema_privilege('anon', 'private', 'USAGE'), 'anon NÃO tem USAGE no schema private');
SELECT pg_temp.confere(NOT has_schema_privilege('authenticated', 'private', 'USAGE'), 'authenticated NÃO tem USAGE no schema private');
SELECT pg_temp.confere(
  (SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = 'private.drive_webhook_secret()'::regprocedure),
  'a função é SECURITY DEFINER com search_path vazio');
DO $$
BEGIN
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM private.drive_webhook_secret();
    RESET ROLE;
    RAISE EXCEPTION 'FALHOU: anon conseguiu chamar private.drive_webhook_secret()';
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
    RAISE NOTICE 'ok: chamar como anon dá "permission denied"';
  END;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM private.drive_webhook_secret();
    RESET ROLE;
    RAISE EXCEPTION 'FALHOU: authenticated conseguiu chamar private.drive_webhook_secret()';
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
    RAISE NOTICE 'ok: chamar como authenticated dá "permission denied"';
  END;
END $$;

-- 3) Nenhum literal depois do header, em lugar nenhum (só contagens)
SELECT pg_temp.confere(
  (SELECT count(*) FROM cron.job WHERE command ~* 'x-drive-secret''?\s*[,:=]\s*''[A-Za-z0-9+/_=-]{16,}''') = 0,
  'nenhum cron.job com literal após x-drive-secret');
SELECT pg_temp.confere(
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosrc ~* 'x-drive-secret''?\s*[,:=]\s*''[A-Za-z0-9+/_=-]{16,}''') = 0,
  'nenhuma função de public com literal após x-drive-secret');
-- O cron do drive-watch não pode ter nenhuma sequência longa de letras/números (o job da nota usa a anon key, que é pública).
SELECT pg_temp.confere(
  (SELECT count(*) FROM cron.job WHERE jobname = 'drive-watch-every-3min' AND command ~ '[A-Za-z0-9]{32,}') = 0,
  'o cron drive-watch-every-3min não tem sequência de 32+ letras/números');

-- 4) O que deve ter ficado lendo o Vault
SELECT pg_temp.confere(
  (SELECT count(*) FROM cron.job WHERE jobname = 'drive-watch-every-3min' AND command ~ 'private\.drive_webhook_secret\(\)') = 1,
  'o cron drive-watch-every-3min lê o segredo do Vault');
SELECT pg_temp.confere(
  (SELECT command ~ 'timeout_milliseconds\s*:=\s*30000' FROM cron.job WHERE jobname = 'drive-watch-every-3min'),
  'o cron drive-watch-every-3min tem timeout de 30000 ms');
SELECT pg_temp.confere(
  (SELECT count(*) FROM pg_proc WHERE proname = 'notificar_video_para_stream' AND pronamespace = 'public'::regnamespace AND prosrc ~ 'private\.drive_webhook_secret\(\)') = 1,
  'notificar_video_para_stream() lê o Vault');
SELECT pg_temp.confere(
  (SELECT count(*) FROM pg_proc WHERE proname = 'notify_drive_provision' AND pronamespace = 'public'::regnamespace AND prosrc ~ 'private\.drive_webhook_secret\(\)') = 1,
  'notify_drive_provision() lê o Vault');
-- as duas continuam SECURITY DEFINER (a chamada ao Vault roda como dono, não como quem disparou o trigger)
SELECT pg_temp.confere(
  (SELECT bool_and(prosecdef) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('notificar_video_para_stream', 'notify_drive_provision')),
  'as duas funções continuam SECURITY DEFINER');
-- e os triggers continuam ligados
SELECT pg_temp.confere(
  (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('trg_enviar_pro_stream', 'drive_provision_on_project_insert', 'drive_provision_on_project_update') AND tgenabled = 'O') = 3,
  'os 3 triggers (stream, provision insert/update) continuam ligados');

DO $$ BEGIN RAISE NOTICE 'TODOS OS TESTES PASSARAM'; END $$;
ROLLBACK;
