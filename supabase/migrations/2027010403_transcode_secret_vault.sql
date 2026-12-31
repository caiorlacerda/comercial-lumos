-- Segredo do transcode (header x-transcode-secret) lido do Supabase Vault, em vez de escrito no corpo da função.
--
-- ⚠️ NÃO RODAR sem combinar a janela. Ordem:
--   1. criar no Vault o segredo `transcode_worker_secret` (à mão, fora do Git);
--   2. aplicar esta migration;
--   3. trocar TRANSCODE_SECRET no Cloud Run `lumos-transcode` (southamerica-east1) para o mesmo valor;
--   4. rodar `select public.retry_pending_transcode();` para reenviar o que ficou pendente na janela.
--
-- Esta migration NÃO contém nem cria nenhum valor de segredo. Se o segredo ainda não estiver no Vault, ela aplica
-- do mesmo jeito: o upload segue normal, o worker não é chamado e fica um aviso no log (o vídeo fica 'pending').
-- Não mexe em drive_webhook_secret / PULL_SECRET / DRIVE_WEBHOOK_SECRET: é outro segredo.
--
-- URL, corpo, timeout (30000 ms) e tratamento de erro são os que estão em produção. Idempotente.

SET lock_timeout = '15s';

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.transcode_worker_secret()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $f$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'transcode_worker_secret' LIMIT 1
$f$;
REVOKE ALL ON FUNCTION private.transcode_worker_secret() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.call_transcode_worker()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_segredo text;
BEGIN
  IF NEW.transcode_status = 'pending' THEN
    v_segredo := private.transcode_worker_secret();
    IF COALESCE(v_segredo, '') = '' THEN
      RAISE WARNING 'transcode: segredo transcode_worker_secret ausente no Vault; worker não chamado p/ versao %', NEW.id;
    ELSE
      PERFORM net.http_post(
        url := 'https://lumos-transcode-535348451854.southamerica-east1.run.app/transcode',
        body := jsonb_build_object('version_id', NEW.id),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-transcode-secret', v_segredo),
        timeout_milliseconds := 30000
      );
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'transcode enqueue falhou p/ versao %: %', NEW.id, SQLERRM;
  RETURN NEW;
END; $$;

-- Reenvio manual do que ficou pendente (o cron retry-pending-transcode está desligado e continua assim).
CREATE OR REPLACE FUNCTION public.retry_pending_transcode()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  r record;
  v_segredo text;
BEGIN
  v_segredo := private.transcode_worker_secret();
  IF COALESCE(v_segredo, '') = '' THEN
    RAISE WARNING 'transcode: segredo transcode_worker_secret ausente no Vault; nada reenviado';
    RETURN;
  END IF;

  FOR r IN SELECT id FROM public.video_versions
           WHERE transcode_status = 'pending' AND proxy_file_id IS NULL LOOP
    PERFORM net.http_post(
      url := 'https://lumos-transcode-535348451854.southamerica-east1.run.app/transcode',
      body := jsonb_build_object('version_id', r.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-transcode-secret', v_segredo),
      timeout_milliseconds := 30000
    );
  END LOOP;
END; $$;
REVOKE EXECUTE ON FUNCTION public.retry_pending_transcode() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retry_pending_transcode() TO service_role;
