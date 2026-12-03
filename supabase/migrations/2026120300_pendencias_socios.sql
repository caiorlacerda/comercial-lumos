-- PENDÊNCIAS CAIO & VINI: lista rápida e particular dos dois sócios (pedido do Caio, 03/12)
--
-- O QUE FAZ: cria duas tabelas novas, uma função de acesso e libera três usuários:
--   · socios_todo_acesso → quem enxerga a lista (e se a pessoa é "caio" ou "vini");
--   · socios_todos       → as pendências.
-- O QUE NÃO FAZ: não altera nenhuma tabela, política, gatilho, função ou dado que já existe, e não
-- se liga a nenhuma outra parte do app (sem notificação, sem tempo real, sem projeto).
--
-- Quem lê e escreve: SÓ quem está em socios_todo_acesso (e com o cadastro ativo). Admin que não
-- está na lista não enxerga nada. Anônimo e cliente do portal também não.
-- A lista de acesso é só de leitura pelo app: incluir ou tirar alguém é por SQL (ver no fim).
--
-- Os itens iniciais da lista não ficam neste arquivo, porque o repositório é público.
-- Roda uma vez só (aborta se as tabelas já existirem). Plano de volta no fim.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.socios_todo_acesso') IS NOT NULL OR to_regclass('public.socios_todos') IS NOT NULL THEN
    RAISE EXCEPTION 'Abortado: as tabelas das pendências dos sócios já existem.';
  END IF;
  IF to_regprocedure('public.update_updated_at()') IS NULL THEN
    RAISE EXCEPTION 'Abortado: falta a função public.update_updated_at().';
  END IF;
END $$;

CREATE TABLE public.socios_todo_acesso (
  user_id    uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  apelido    text NOT NULL CHECK (apelido IN ('caio', 'vini')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.socios_todos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  titulo        text NOT NULL CHECK (length(btrim(titulo)) > 0),
  responsavel   text NOT NULL CHECK (responsavel IN ('caio', 'vini', 'ambos')),
  tipo          text NOT NULL DEFAULT 'fazer' CHECK (tipo IN ('fazer', 'discutir', 'tirar_da_frente')),
  prazo         date,
  concluido_em  timestamptz,
  concluido_por uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  pego_por      uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  criado_por    uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER socios_todos_updated_at BEFORE UPDATE ON public.socios_todos
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- SECURITY DEFINER: consulta a lista de acesso sem passar pela RLS dela mesma (sem recursão).
CREATE FUNCTION public.tem_acesso_socios_todo()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.socios_todo_acesso a
    JOIN public.app_users u ON u.id = a.user_id
    WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo'
  );
$$;

REVOKE ALL ON FUNCTION public.tem_acesso_socios_todo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tem_acesso_socios_todo() TO authenticated, service_role;

ALTER TABLE public.socios_todo_acesso ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.socios_todos ENABLE ROW LEVEL SECURITY;

-- O projeto dá tudo para anon e authenticated em tabela nova: tira e devolve só o necessário.
REVOKE ALL ON public.socios_todo_acesso, public.socios_todos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.socios_todo_acesso TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.socios_todos TO authenticated;
GRANT ALL ON public.socios_todo_acesso, public.socios_todos TO service_role;

CREATE POLICY socios_todo_acesso_ler ON public.socios_todo_acesso FOR SELECT TO authenticated
  USING ((SELECT public.tem_acesso_socios_todo()));

CREATE POLICY socios_todos_dos_socios ON public.socios_todos FOR ALL TO authenticated
  USING ((SELECT public.tem_acesso_socios_todo()))
  WITH CHECK ((SELECT public.tem_acesso_socios_todo()));

-- Acesso: Caio, Vini e, TEMPORARIAMENTE, o usuário de teste (entra como "caio") para testar o preview.
INSERT INTO public.socios_todo_acesso (user_id, apelido)
SELECT u.id, v.apelido
FROM (VALUES
  ('2e3f0aee-8922-4086-b343-ad5ff09fd6f6'::uuid, 'caio'),  -- Caio
  ('da0e22e8-d70a-4346-95f7-79a51cd7472f'::uuid, 'vini'),  -- Vini
  ('3a71411c-36e5-4af6-8dc4-290dc043c0f6'::uuid, 'caio')   -- usuário de teste (temporário)
) AS v(id, apelido)
JOIN public.app_users u ON u.id = v.id;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- TIRAR O USUÁRIO DE TESTE depois de conferir o preview:
--   DELETE FROM public.socios_todo_acesso WHERE user_id = '3a71411c-36e5-4af6-8dc4-290dc043c0f6';

-- PLANO DE VOLTA (apaga só a lista dos sócios):
--   DROP TABLE IF EXISTS public.socios_todos;
--   DROP TABLE IF EXISTS public.socios_todo_acesso;
--   DROP FUNCTION IF EXISTS public.tem_acesso_socios_todo();
--   NOTIFY pgrst, 'reload schema';
