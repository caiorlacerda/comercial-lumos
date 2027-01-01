-- Acesso próprio dos bots do fluxo (Vitru, Shopee, Criação, Pós-produção, Produção, Gabriella e Financeiro).
--
-- Todo login de bot usa o papel 'revisor' (2027010412), que já fica FORA da equipe interna: não lê nem grava nada
-- direto no banco. O que cada login pode fazer depende do vínculo em bot_contas, conferido pelas Edge Functions:
--   revisor-api  só atende o login vinculado a 'revisor';
--   fluxo-api    só atende os bots do fluxo, cada um com as ações dele.
-- Login de bot sem vínculo não faz nada em lugar nenhum.
--
-- Esta migration NÃO cria usuários e não altera tabela nem função existente.

CREATE TABLE IF NOT EXISTS public.bot_contas (
  app_user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  bot         text NOT NULL UNIQUE CHECK (bot IN ('revisor', 'vitru', 'shopee', 'criacao', 'pos', 'producao', 'gabriella', 'comercial', 'financeiro')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.bot_contas IS
  'Qual login (app_users de papel revisor) é qual bot. Sem linha aqui, as APIs recusam o login.';

-- Registro de tudo o que os bots gravam pela fluxo-api. Serve de histórico e de freio (limite por hora).
CREATE TABLE IF NOT EXISTS public.bot_acoes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bot        text NOT NULL,
  acao       text NOT NULL,
  alvo       uuid NULL,
  motivo     text NULL,
  antes      jsonb NULL,
  resultado  text NOT NULL DEFAULT 'iniciada',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bot_acoes_bot_created_idx ON public.bot_acoes (bot, created_at DESC);
COMMENT ON TABLE public.bot_acoes IS
  'Histórico das gravações dos bots. motivo = o que foi combinado e com quem; antes = valores anteriores, para desfazer.';

-- Só admin lê pela API REST; ninguém grava por ela (as Edge Functions usam a service_role).
ALTER TABLE public.bot_contas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bot_acoes  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bot_contas, public.bot_acoes FROM anon, authenticated;
GRANT SELECT ON public.bot_contas, public.bot_acoes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.bot_contas, public.bot_acoes TO service_role;

DROP POLICY IF EXISTS bot_contas_admin_le ON public.bot_contas;
CREATE POLICY bot_contas_admin_le ON public.bot_contas FOR SELECT TO authenticated
  USING ((SELECT public.get_user_role())::text = 'admin');
DROP POLICY IF EXISTS bot_acoes_admin_le ON public.bot_acoes;
CREATE POLICY bot_acoes_admin_le ON public.bot_acoes FOR SELECT TO authenticated
  USING ((SELECT public.get_user_role())::text = 'admin');

NOTIFY pgrst, 'reload schema';
