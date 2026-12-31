-- Revisor • Qualidade (PR 2, entrega 3): avisar o bot a cada upload, com reserva por cron e alerta.
--
-- Depende da 2027010410 (tabela video_revisoes).
--
-- SEGREDOS: a URL e a chave do webhook ficam no Vault, com os nomes revisor_webhook_url e revisor_webhook_key.
-- Esta migration NÃO cria os segredos e não contém nenhum valor. Sem eles, o upload funciona normalmente, a linha
-- entra na fila como pendente e nada é enviado (nem conta tentativa). Os avisos de erro registram só o SQLSTATE:
-- a mensagem do erro poderia repetir a URL no log.

CREATE OR REPLACE FUNCTION private.revisor_webhook_url()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $f$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'revisor_webhook_url' LIMIT 1
$f$;
REVOKE ALL ON FUNCTION private.revisor_webhook_url() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.revisor_webhook_key()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $f$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'revisor_webhook_key' LIMIT 1
$f$;
REVOKE ALL ON FUNCTION private.revisor_webhook_key() FROM PUBLIC, anon, authenticated;

-- ── Envio (usado pelo gatilho do upload e pelo cron) ────────────────────────────────────────────
-- Só avisa linha ainda pendente e não iniciada. "Enviado" = pedido enfileirado no pg_net (assíncrono), por isso
-- quem decide se o bot começou é o iniciado_em, e não a resposta HTTP.
CREATE OR REPLACE FUNCTION private.revisor_avisar_bot(p_revisao_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $f$
DECLARE
  r     record;
  v_url text;
  v_key text;
BEGIN
  SELECT q.id, q.video_version_id, vv.project_id, vv.versao INTO r
    FROM public.video_revisoes q
    JOIN public.video_versions vv ON vv.id = q.video_version_id
   WHERE q.id = p_revisao_id AND q.situacao = 'pendente' AND q.iniciado_em IS NULL
     FOR UPDATE OF q;
  IF NOT FOUND THEN RETURN false; END IF;

  -- btrim com quebras de linha: valor colado à mão no Vault costuma vir com uma no fim.
  v_url := btrim(COALESCE(private.revisor_webhook_url(), ''), E' \t\r\n');
  v_key := btrim(COALESCE(private.revisor_webhook_key(), ''), E' \t\r\n');
  IF v_url = '' OR v_key = '' THEN
    RAISE WARNING 'revisor: faltam revisor_webhook_url/revisor_webhook_key no Vault; aviso não enviado';
    RETURN false;
  END IF;

  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object(
      'revisao_id', r.id,
      'video_version_id', r.video_version_id,
      'project_id', r.project_id,
      'versao', r.versao
    ),
    timeout_milliseconds := 8000
  );

  UPDATE public.video_revisoes SET tentativas = tentativas + 1, avisado_em = now() WHERE id = r.id;
  RETURN true;
END $f$;
REVOKE ALL ON FUNCTION private.revisor_avisar_bot(uuid) FROM PUBLIC, anon, authenticated;

-- ── Upload novo: cancela o que ficou para trás no grupo e põe a versão na fila ──────────────────
-- Nunca derruba o upload: qualquer erro vira WARNING e o INSERT segue.
CREATE OR REPLACE FUNCTION public.revisor_fila_novo_video()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $f$
DECLARE
  v_id uuid;
BEGIN
  BEGIN
    -- Versão nova no grupo: o que ainda não tinha terminado nas anteriores perde o sentido.
    -- com_ajuste e liberado são resultado registrado e ficam como estão.
    BEGIN
      UPDATE public.video_revisoes q
         SET situacao = 'cancelado', concluido_em = now()
        FROM public.video_versions vv
       WHERE vv.id = q.video_version_id
         AND vv.group_id = NEW.group_id
         AND vv.versao < NEW.versao
         AND q.situacao IN ('pendente', 'em_analise', 'com_duvida');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'revisor: falha ao cancelar revisões anteriores (vídeo %): %', NEW.id, SQLSTATE;
    END;

    IF NEW.status = 'EM_REVISAO_INTERNA' THEN
      INSERT INTO public.video_revisoes (video_version_id) VALUES (NEW.id)
      ON CONFLICT (video_version_id) DO NOTHING
      RETURNING id INTO v_id;

      -- Bloco próprio: se o envio falhar, a linha continua na fila e o cron tenta de novo.
      IF v_id IS NOT NULL THEN
        BEGIN
          PERFORM private.revisor_avisar_bot(v_id);
        EXCEPTION WHEN OTHERS THEN
          RAISE WARNING 'revisor: falha ao avisar o bot (vídeo %): %', NEW.id, SQLSTATE;
        END;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'revisor: falha na fila de revisão (vídeo %): %', NEW.id, SQLSTATE;
    RETURN NEW;
  END;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.revisor_fila_novo_video() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_revisor_fila_novo_video ON public.video_versions;
CREATE TRIGGER trg_revisor_fila_novo_video
  AFTER INSERT ON public.video_versions
  FOR EACH ROW EXECUTE FUNCTION public.revisor_fila_novo_video();

-- ── Reserva: reenvia quem não começou e alerta depois de 3 tentativas ───────────────────────────
CREATE OR REPLACE FUNCTION public.revisor_reenviar_avisos()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $f$
DECLARE
  r record;
BEGIN
  -- O alerta vem ANTES do reenvio: assim a linha que chega à 3ª tentativa nesta rodada só alerta na próxima.
  FOR r IN
    SELECT q.id, q.video_version_id, q.tentativas, vv.file_name, vv.versao, vv.project_id, p.name AS projeto
      FROM public.video_revisoes q
      JOIN public.video_versions vv ON vv.id = q.video_version_id
      LEFT JOIN public.projects p ON p.id = vv.project_id
     WHERE q.situacao = 'pendente' AND q.iniciado_em IS NULL
       AND q.tentativas >= 3 AND q.alerta_enviado_em IS NULL
     ORDER BY q.recebido_em
       FOR UPDATE OF q SKIP LOCKED
  LOOP
    BEGIN
      -- Destinatários do briefing: os dois administradores que acompanham o bot.
      INSERT INTO public.notifications (user_id, event_type, category, priority, title, body, link, data)
      SELECT u.id, 'revisor_bot_sem_resposta', 'producao', 'high',
             'Revisor • Qualidade não começou a revisão',
             format('%s (v%s) · %s · %s avisos enviados sem o bot começar.',
                    r.file_name, r.versao, COALESCE(r.projeto, 'Projeto'), r.tentativas),
             '/producao/revisoes-do-bot',
             jsonb_build_object('revisao_id', r.id, 'video_version_id', r.video_version_id, 'project_id', r.project_id)
        FROM public.app_users u
       WHERE u.id IN ('2e3f0aee-8922-4086-b343-ad5ff09fd6f6', 'da0e22e8-d70a-4346-95f7-79a51cd7472f')
         AND u.status = 'ativo';

      UPDATE public.video_revisoes SET alerta_enviado_em = now() WHERE id = r.id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'revisor: falha no alerta da revisão %: %', r.id, SQLSTATE;
    END;
  END LOOP;

  FOR r IN
    SELECT q.id
      FROM public.video_revisoes q
     WHERE q.situacao = 'pendente' AND q.iniciado_em IS NULL AND q.tentativas < 3
     ORDER BY q.recebido_em
  LOOP
    BEGIN
      PERFORM private.revisor_avisar_bot(r.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'revisor: falha no reenvio da revisão %: %', r.id, SQLSTATE;
    END;
  END LOOP;
END $f$;
REVOKE ALL ON FUNCTION public.revisor_reenviar_avisos() FROM PUBLIC, anon, authenticated;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'revisor-reenviar-avisos';

SELECT cron.schedule(
  'revisor-reenviar-avisos',
  '*/10 * * * *',
  $$SELECT public.revisor_reenviar_avisos()$$
);

-- Para desligar (comentado):
-- SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'revisor-reenviar-avisos';

-- CONFERÊNCIA (esperado: 1 linha, active = true).
SELECT jobname, schedule, active, command FROM cron.job WHERE jobname = 'revisor-reenviar-avisos';
