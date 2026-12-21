-- Limpeza automática do Cloudflare Stream — PASSO 1: agenda a rotina diária em SIMULAÇÃO (não apaga nada).
--
-- ⚠️ NÃO RODAR no merge. Rodar só com o OK de quem administra o banco, DEPOIS de publicar a função stream-cleanup (--no-verify-jwt) e de
-- ter feito uma chamada manual com {"dry_run": true} para ver o relatório.
-- Em simulação a função calcula tudo e devolve/registra o relatório, mas NÃO chama DELETE no Stream e NÃO grava no banco.
-- Para ligar o modo real, depois de conferir os relatórios: 2026122102_stream_limpeza_cron_real.sql.
--
-- O que faz: agenda (pg_cron + pg_net, mesmo padrão do drive-watch) o job 'stream-cleanup-diario' às 06:30 UTC
-- (03:30 em America/Sao_Paulo), chamando /functions/v1/stream-cleanup com body {"dry_run": true}.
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
    body := '{"dry_run": true}'::jsonb,
    timeout_milliseconds := 120000
  );
  $cron$
);

-- Conferência: o job aparece ativo e com o corpo esperado.
SELECT jobname, schedule, active, command LIKE '%"dry_run": true%' AS corpo_esperado
FROM cron.job WHERE jobname = 'stream-cleanup-diario';

COMMIT;
