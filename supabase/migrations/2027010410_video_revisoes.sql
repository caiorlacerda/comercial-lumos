-- Revisor • Qualidade (PR 2, entrega 2): fila e log das revisões feitas pelo bot.
--
-- Uma linha por versão de vídeo que entrou em EM_REVISAO_INTERNA. Quem cria e cancela linhas é o banco
-- (2027010411_revisor_webhook_e_cron.sql); quem registra o resultado é o bot, pela Edge Function revisor-api.
-- SEM BACKFILL: vídeos antigos não entram. A fila começa quando as migrations 410 a 412 forem aplicadas.

CREATE TABLE IF NOT EXISTS public.video_revisoes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_version_id  uuid NOT NULL UNIQUE REFERENCES public.video_versions(id) ON DELETE CASCADE,
  situacao          text NOT NULL DEFAULT 'pendente'
                    CHECK (situacao IN ('pendente', 'em_analise', 'com_duvida', 'com_ajuste', 'liberado', 'cancelado')),
  recebido_em       timestamptz NOT NULL DEFAULT now(),
  iniciado_em       timestamptz NULL,
  concluido_em      timestamptz NULL,
  avisado_em        timestamptz NULL,
  tentativas        int NOT NULL DEFAULT 0,
  blocos            jsonb NULL,
  medidas           jsonb NULL,
  apontamentos      int NOT NULL DEFAULT 0,
  alarmes_falsos    int NOT NULL DEFAULT 0,
  com_quem          text NULL,
  observacao        text NULL,
  alerta_enviado_em timestamptz NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS video_revisoes_situacao_idx ON public.video_revisoes (situacao);
CREATE INDEX IF NOT EXISTS video_revisoes_recebido_em_idx ON public.video_revisoes (recebido_em);

COMMENT ON TABLE public.video_revisoes IS
  'Fila e log do bot Revisor • Qualidade: uma linha por versão de vídeo recebida em revisão interna. O id é o revisao_id do webhook.';
COMMENT ON COLUMN public.video_revisoes.situacao IS
  'pendente (na fila), em_analise, com_duvida (esperando resposta), com_ajuste, liberado, cancelado (entrou versão nova; só o banco cancela).';
COMMENT ON COLUMN public.video_revisoes.blocos IS
  'Resultado dos 6 blocos (OK, ERRO, DUVIDA, NAO_VERIFICADO), cada um com a prova.';
COMMENT ON COLUMN public.video_revisoes.medidas IS
  'Medições da análise: legendas lidas, cenas comparadas, LUFS, fps, duração.';
COMMENT ON COLUMN public.video_revisoes.avisado_em IS
  'Último aviso enfileirado para o bot (pg_net é assíncrono: não significa que a resposta chegou).';
COMMENT ON COLUMN public.video_revisoes.tentativas IS
  'Avisos enfileirados. O do próprio upload conta como o primeiro.';
COMMENT ON COLUMN public.video_revisoes.alerta_enviado_em IS
  'Controle interno: quando saiu o alerta de 3 tentativas sem o bot começar (sai uma vez só).';

DROP TRIGGER IF EXISTS trg_video_revisoes_updated_at ON public.video_revisoes;
CREATE TRIGGER trg_video_revisoes_updated_at
  BEFORE UPDATE ON public.video_revisoes
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- RLS: a equipe interna lê; só admin escreve pela API REST; ninguém apaga por ela. O bot não tem política aqui:
-- o que ele registra passa pela revisor-api, que escreve com a service_role depois de conferir o login dele.
ALTER TABLE public.video_revisoes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.video_revisoes FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.video_revisoes TO authenticated;

DROP POLICY IF EXISTS video_revisoes_select ON public.video_revisoes;
CREATE POLICY video_revisoes_select ON public.video_revisoes FOR SELECT TO authenticated
  USING ((SELECT public.is_equipe_interna()));

DROP POLICY IF EXISTS video_revisoes_insert ON public.video_revisoes;
CREATE POLICY video_revisoes_insert ON public.video_revisoes FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_user_role())::text = 'admin');

DROP POLICY IF EXISTS video_revisoes_update ON public.video_revisoes;
CREATE POLICY video_revisoes_update ON public.video_revisoes FOR UPDATE TO authenticated
  USING ((SELECT public.get_user_role())::text = 'admin')
  WITH CHECK ((SELECT public.get_user_role())::text = 'admin');

NOTIFY pgrst, 'reload schema';
