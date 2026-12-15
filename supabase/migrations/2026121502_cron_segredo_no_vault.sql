-- Segredo da rotina automática (x-drive-secret) no Supabase Vault, em vez de texto aberto no banco.
--
-- ⚠️ NÃO RODAR sem combinar a janela: o passo a passo (e a rotação do valor) está em docs/seguranca-segredo-cron.md.
-- Esta migration NÃO contém nenhum valor de segredo e NÃO muda o valor: ela só faz o banco LER o valor do Vault.
-- Antes de rodar, o segredo `drive_webhook_secret` precisa existir no Vault (criado à mão, fora do Git).
--
-- O que ela faz (transação única: se qualquer verificação falhar, nada fica aplicado):
--   1. Trava: o segredo `drive_webhook_secret` existe no Vault e tem 32+ caracteres.
--   2. Cria private.drive_webhook_secret() (SECURITY DEFINER; só o dono executa; anon/authenticated não).
--   3. Cron `drive-watch-every-3min`: troca o literal pelo Vault e sobe o timeout de 8000 para 30000 ms
--      (a rodada leva ~16 s e o pg_net registrava timeout em toda rodada).
--   4. Toda função de `public` que manda o header 'x-drive-secret' com literal (hoje: notificar_video_para_stream e
--      notify_drive_provision) é reescrita a partir da definição ATUAL do banco (pg_get_functiondef), trocando só o literal.
--      Nada do corpo é copiado para o Git, e SECURITY DEFINER, search_path, comentários e triggers ficam como estão.
--   5. Verificação final: nenhum literal restou em cron.job nem em public.*; se restou, a transação inteira é desfeita.
-- Idempotente: rodar de novo não muda nada (função já convertida é pulada).
--
-- Fora desta migration (mesmo defeito, valores DIFERENTES): x-push-secret (notify_push_on_notification) e
-- x-transcode-secret (call_transcode_worker, retry_pending_transcode). Ver "Fase 2" em docs/seguranca-segredo-cron.md.

BEGIN;

-- 1) Trava de segurança
DO $$
DECLARE tamanho int;
BEGIN
  SELECT length(decrypted_secret) INTO tamanho FROM vault.decrypted_secrets WHERE name = 'drive_webhook_secret' LIMIT 1;
  IF tamanho IS NULL THEN
    RAISE EXCEPTION 'Crie antes o segredo drive_webhook_secret no Vault (ver docs/seguranca-segredo-cron.md)';
  END IF;
  IF tamanho < 32 THEN
    RAISE EXCEPTION 'O segredo drive_webhook_secret no Vault tem % caracteres; o mínimo é 32 (openssl rand -hex 32 gera 64)', tamanho;
  END IF;
END $$;

-- 2) Função que entrega o valor (fora do alcance da API)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.drive_webhook_secret()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $f$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'drive_webhook_secret' LIMIT 1
$f$;
REVOKE ALL ON FUNCTION private.drive_webhook_secret() FROM PUBLIC, anon, authenticated;

-- 3) Cron do drive-watch
DO $$
DECLARE
  j record;
  novo text;
  -- 'x-drive-secret' , '<literal>'   (aceita espaços e quebra de linha entre as partes)
  padrao constant text := '''x-drive-secret''\s*,\s*''[^'']*''';
  chamada constant text := '''x-drive-secret'', private.drive_webhook_secret()';
BEGIN
  SELECT jobid, command INTO j FROM cron.job WHERE jobname = 'drive-watch-every-3min';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cron drive-watch-every-3min não existe; nada a converter (confira com select * from cron.job)';
  END IF;
  novo := j.command;
  IF novo !~ 'private\.drive_webhook_secret\(\)' THEN
    IF novo !~ padrao THEN
      RAISE EXCEPTION 'O comando do cron drive-watch-every-3min não tem a forma esperada (header x-drive-secret com literal); converta à mão';
    END IF;
    novo := regexp_replace(novo, padrao, chamada, 'g');
  END IF;
  novo := regexp_replace(novo, 'timeout_milliseconds\s*:=\s*\d+', 'timeout_milliseconds := 30000');
  IF novo IS DISTINCT FROM j.command THEN
    PERFORM cron.alter_job(job_id := j.jobid, command := novo);
    RAISE NOTICE 'cron % (drive-watch-every-3min) convertido', j.jobid;
  END IF;
END $$;

-- 4) Funções de public que mandam o x-drive-secret
DO $$
DECLARE
  r record;
  def text;
  novo text;
  qtd int := 0;
  padrao constant text := '''x-drive-secret''\s*,\s*''[^'']*''';
  chamada constant text := '''x-drive-secret'', private.drive_webhook_secret()';
BEGIN
  FOR r IN
    SELECT p.oid, p.oid::regprocedure AS assinatura, p.prosrc
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.prosrc ~* 'x-drive-secret'
    ORDER BY p.proname
  LOOP
    IF r.prosrc !~ padrao THEN
      RAISE NOTICE 'função % já não tem literal (pulada)', r.assinatura;
      CONTINUE;
    END IF;
    def := pg_get_functiondef(r.oid);
    novo := regexp_replace(def, padrao, chamada, 'g');
    IF novo = def THEN
      RAISE EXCEPTION 'não consegui reescrever a função %', r.assinatura;
    END IF;
    EXECUTE novo;
    qtd := qtd + 1;
    RAISE NOTICE 'função % convertida', r.assinatura;
  END LOOP;
  RAISE NOTICE '% função(ões) convertida(s)', qtd;
END $$;

-- 5) Verificação final: nenhum literal pode ter sobrado (a transação inteira é desfeita se sobrou)
DO $$
DECLARE
  forma constant text := 'x-drive-secret''?\s*[,:=]\s*''[A-Za-z0-9+/_=-]{16,}''';
  no_cron int;
  nas_funcoes int;
  usam int;
BEGIN
  SELECT count(*) INTO no_cron FROM cron.job WHERE command ~* forma;
  SELECT count(*) INTO nas_funcoes FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosrc ~* forma;
  IF no_cron > 0 OR nas_funcoes > 0 THEN
    RAISE EXCEPTION 'Sobrou literal do x-drive-secret: % cron job(s), % função(ões) em public. Nada foi aplicado.', no_cron, nas_funcoes;
  END IF;
  SELECT count(*) INTO usam FROM cron.job WHERE jobname = 'drive-watch-every-3min' AND command ~ 'private\.drive_webhook_secret\(\)';
  IF usam <> 1 THEN
    RAISE EXCEPTION 'O cron drive-watch-every-3min não ficou lendo o Vault';
  END IF;
END $$;

COMMIT;
