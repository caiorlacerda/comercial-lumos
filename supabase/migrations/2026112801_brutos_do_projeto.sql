-- BRUTO DAS GRAVAÇÕES: onde está o material de cada diária (pedido do Caio)
--
-- Uma linha por link de pasta do Drive com bruto:
--   · diaria_id preenchido  → o bruto DAQUELA diária (no máximo um por diária);
--   · diaria_id vazio       → outro bruto do projeto (a pasta geral de um projeto antigo, material do
--                             cliente, ou o bruto de uma diária que depois foi excluída).
--
-- Excluir uma diária NÃO apaga o link: diaria_id fica vazio e o link continua no projeto, com o nome
-- que a diária tinha. Excluir o link aqui NÃO mexe em nada no Drive.
--
-- A pasta geral 01_Bruto dos projetos no layout novo NÃO precisa de linha: o app já a conhece por
-- projects.drive_pastas->>'bruto' (2026110300).
--
-- O QUE FAZ: cria a tabela public.project_brutos, com acesso só para a equipe (is_team()).
-- O QUE NÃO FAZ: não altera nenhuma tabela, gatilho, função ou dado que já existe. Em especial, não
-- toca em public.projects (não dispara a criação de pastas) nem em project_diarias (não dispara
-- cobrança de nota).
--
-- Quem lê e escreve: qualquer pessoa da equipe. Anônimo e cliente do portal não enxergam nada.
-- Pressupõe public.is_team() (usada desde a 2026102400). Idempotente. Plano de volta no fim.
--
-- ═══ ANTES DE RODAR (só leitura) ═══════════════════════════════════════════════════════════
--   SELECT to_regprocedure('public.is_team()') IS NOT NULL AS tem_is_team,
--          to_regclass('public.project_brutos') IS NOT NULL AS tabela_ja_existe,
--          (SELECT count(*) FROM public.projects WHERE drive_pastas->>'bruto' IS NOT NULL) AS projetos_com_01_bruto,
--          (SELECT count(*) FROM public.projects) AS projetos;
-- Esperado: tem_is_team = true e tabela_ja_existe = false.
-- ═══════════════════════════════════════════════════════════════════════════════════════════

DO $$
BEGIN
  IF to_regprocedure('public.is_team()') IS NULL THEN
    RAISE EXCEPTION 'Abortado: falta a função public.is_team().';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.project_brutos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  diaria_id       uuid REFERENCES public.project_diarias(id) ON DELETE SET NULL,
  nome            text NOT NULL CHECK (length(btrim(nome)) > 0),
  url             text NOT NULL CHECK (url ~ '^https://drive\.google\.com/'),
  drive_folder_id text NOT NULL CHECK (length(drive_folder_id) >= 10),
  origem          text NOT NULL DEFAULT 'link' CHECK (origem IN ('link', 'pasta_criada')),
  created_by      uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_project_brutos_diaria ON public.project_brutos (diaria_id) WHERE diaria_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_project_brutos_project ON public.project_brutos (project_id);

ALTER TABLE public.project_brutos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_brutos FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_brutos TO authenticated;
GRANT ALL ON public.project_brutos TO service_role;

DROP POLICY IF EXISTS project_brutos_equipe ON public.project_brutos;
CREATE POLICY project_brutos_equipe ON public.project_brutos FOR ALL TO authenticated
  USING ((SELECT public.is_team())) WITH CHECK ((SELECT public.is_team()));

-- Mesma trava restritiva das outras tabelas do app.
DROP POLICY IF EXISTS somente_equipe ON public.project_brutos;
CREATE POLICY somente_equipe ON public.project_brutos AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_team())) WITH CHECK ((SELECT public.is_team()));

-- Tempo real (quem está com a tela aberta vê o link novo). Ignora se já estiver na publicação.
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.project_brutos;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';

-- CONFERÊNCIA (uma tabela só): políticas, permissões do anônimo e contagem.
SELECT 'politica' AS item, policyname::text AS nome, cmd || ' / ' || permissive || ' / ' || roles::text AS detalhe
FROM pg_policies WHERE schemaname = 'public' AND tablename = 'project_brutos'
UNION ALL
SELECT 'anonimo', 'project_brutos', 'pode ler = ' || has_table_privilege('anon', 'public.project_brutos', 'SELECT')
UNION ALL
SELECT 'linhas', 'project_brutos', count(*)::text FROM public.project_brutos
ORDER BY 1, 2;

-- PLANO DE VOLTA (apaga só os links guardados no app; nada no Drive muda):
--   DROP TABLE IF EXISTS public.project_brutos;
--   NOTIFY pgrst, 'reload schema';
