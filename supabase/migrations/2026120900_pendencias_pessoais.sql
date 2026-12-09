-- MINHAS PENDÊNCIAS: lista pessoal de to-dos de cada membro interno da equipe (quem não é sócio)
--
-- O QUE FAZ: cria uma tabela nova (public.pendencias_pessoais), uma função auxiliar e a política de acesso:
--   · pendencias_pessoais → as pendências de cada pessoa (título, tipo, prioridade, prazo, conclusão);
--   · pendencias_pessoais_dono_atual() → devolve o id do app_users de QUEM ESTÁ LOGADO, só se ele estiver ATIVO.
--     Vira o padrão da coluna dono_id (o app nem precisa mandar o dono) e é a base da política.
-- O QUE NÃO FAZ: não altera nenhuma tabela, política, função, gatilho ou dado que já existe, e não se liga a
-- nenhuma outra parte do app (sem notificação, sem tempo real, sem projeto). Não toca em socios_todos.
--
-- PRIVACIDADE: 100% privada. Uma única política, e ela exige as DUAS coisas ao mesmo tempo:
--   (1) a linha é do usuário logado (dono_id = o id dele em app_users), e
--   (2) o cadastro dele em app_users está com status = 'ativo'.
-- Admin NÃO lê nem altera linha de outra pessoa (não há exceção de papel). Anônimo não tem permissão nenhuma.
-- Usuário do portal do cliente (client_users) também é "authenticated", mas não tem linha em app_users:
-- a função devolve NULL para ele e a política nega tudo. Atenção: current_app_user_id() sozinho não checa
-- status, por isso a função própria abaixo. Quem acessa o banco por fora do app (service_role, painel do
-- Supabase) continua enxergando, como em qualquer tabela.
--
-- Pressupõe: tabela public.app_users e função public.update_updated_at() (já existem).
-- Roda uma vez só (aborta se a tabela já existir). Plano de volta no fim.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.pendencias_pessoais') IS NOT NULL THEN
    RAISE EXCEPTION 'Abortado: a tabela pendencias_pessoais já existe.';
  END IF;
  IF to_regclass('public.app_users') IS NULL THEN
    RAISE EXCEPTION 'Abortado: falta a tabela public.app_users.';
  END IF;
  IF to_regprocedure('public.update_updated_at()') IS NULL THEN
    RAISE EXCEPTION 'Abortado: falta a função public.update_updated_at().';
  END IF;
END $$;

-- SECURITY DEFINER: lê app_users sem depender da RLS dela. Só devolve o id se o cadastro estiver ativo.
CREATE FUNCTION public.pendencias_pessoais_dono_atual()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id
  FROM public.app_users u
  WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.pendencias_pessoais_dono_atual() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pendencias_pessoais_dono_atual() TO authenticated, service_role;

CREATE TABLE public.pendencias_pessoais (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dono_id      uuid NOT NULL DEFAULT public.pendencias_pessoais_dono_atual()
               REFERENCES public.app_users(id) ON DELETE CASCADE,
  titulo       text NOT NULL CHECK (length(btrim(titulo)) > 0),
  tipo         text NOT NULL DEFAULT 'fazer' CHECK (tipo IN ('fazer', 'discutir', 'tirar_da_frente')),
  prioridade   text NOT NULL DEFAULT 'media' CHECK (prioridade IN ('alta', 'media', 'baixa')),
  prazo        date,
  concluido_em timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER pendencias_pessoais_updated_at BEFORE UPDATE ON public.pendencias_pessoais
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- A lista da pessoa é sempre buscada por dono_id; a conclusão entra no índice para o Arquivo e a limpeza.
CREATE INDEX pendencias_pessoais_dono_concluido_idx ON public.pendencias_pessoais (dono_id, concluido_em);

ALTER TABLE public.pendencias_pessoais ENABLE ROW LEVEL SECURITY;

-- O projeto dá tudo para anon e authenticated em tabela nova: tira tudo e devolve só o necessário.
REVOKE ALL ON public.pendencias_pessoais FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pendencias_pessoais TO authenticated;
GRANT ALL ON public.pendencias_pessoais TO service_role;

-- Uma política só, para tudo: só o dono, e só se estiver ativo. WITH CHECK impede também passar a linha para outra pessoa.
CREATE POLICY pendencias_pessoais_do_dono ON public.pendencias_pessoais FOR ALL TO authenticated
  USING (dono_id = (SELECT public.pendencias_pessoais_dono_atual()))
  WITH CHECK (dono_id = (SELECT public.pendencias_pessoais_dono_atual()));

NOTIFY pgrst, 'reload schema';

COMMIT;

-- PLANO DE VOLTA (apaga só as listas pessoais):
--   DROP TABLE IF EXISTS public.pendencias_pessoais;
--   DROP FUNCTION IF EXISTS public.pendencias_pessoais_dono_atual();
--   NOTIFY pgrst, 'reload schema';
