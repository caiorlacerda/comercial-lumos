-- Limpeza automática do Cloudflare Stream — PASSO 2: MODO REAL (apaga de verdade).
--
-- ⚠️ NÃO RODAR sem o OK de quem administra o banco. Só depois de: (1) a função stream-cleanup estar publicada, (2) o passo 1 (simulação,
-- 2026122101) ter rodado por alguns dias e os relatórios terem sido conferidos (lista de candidatos, portfólio poupado).
-- Esta migration só TROCA o corpo do job 'stream-cleanup-diario' de {"dry_run": true} para {"dry_run": false}.
--
-- O que faz: agenda (pg_cron + pg_net, mesmo padrão do drive-watch) o job 'stream-cleanup-diario' às 06:30 UTC
-- (03:30 em America/Sao_Paulo), chamando /functions/v1/stream-cleanup com body {"dry_run": false}.
-- O segredo x-drive-secret vem do Vault por private.drive_webhook_secret() (migration 2026121502). NENHUM segredo literal aqui.
-- Idempotente: cron.schedule com o mesmo nome SOBRESCREVE o job, então rodar de novo não duplica nada.
-- Não altera tabelas, funções nem dados do Lulu.
--
-- Plano de volta (desliga a rotina; as cópias já apagadas no Stream não voltam, mas o Drive tem todos os arquivos):
--   SELECT cron.unschedule('stream-cleanup-diario');
--   (ou, para só voltar à simulação: rode de novo 2026122101_stream_limpeza_cron_simulacao.sql)

BEGIN;

DO $$
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RAISE EXCEPTION 'A extensão pg_cron não está instalada neste projeto';
  END IF;
  IF to_regnamespace('net') IS NULL THEN
    RAISE EXCEPTION 'A extensão pg_net não está instalada neste projeto';
  END IF;
  IF to_regprocedure('private.drive_webhook_secret()') IS NULL THEN
    RAISE EXCEPTION 'Rode antes a migration 2026121502_cron_segredo_no_vault.sql (cria private.drive_webhook_secret())';
  END IF;
END $$;

SELECT cron.schedule(
  'stream-cleanup-diario',
  '30 6 * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://byntpekyfhzwfihjhzuo.supabase.co/functions/v1/stream-cleanup',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-drive-secret', private.drive_webhook_secret()),
    body := '{"dry_run": false}'::jsonb,
    timeout_milliseconds := 120000
  );
  $cron$
);

-- Conferência: o job aparece ativo e com o corpo esperado.
SELECT jobname, schedule, active, command LIKE '%"dry_run": false%' AS corpo_esperado
FROM cron.job WHERE jobname = 'stream-cleanup-diario';

COMMIT;
