-- PASTAS NA ABA ENTREGAS: organização interna dos vídeos de um projeto (pedido #18 da Tawany, 04/12)
--
-- O QUE FAZ: cria duas tabelas novas:
--   · project_delivery_folders: as pastas de cada projeto;
--   · project_delivery_folder_items: em que pasta está cada entrega (o grupo de versões do vídeo).
--     Uma entrega fica em no máximo uma pasta. Excluir a pasta apaga só esses vínculos: as entregas ficam.
--   RLS: só a equipe (is_team()). Cliente do portal e visitante não leem nem escrevem.
-- O QUE NÃO FAZ: não altera nenhuma tabela, política ou gatilho que já existe, não toca nos vídeos e não
-- mexe em nada no Google Drive.
--
-- Pressupõe is_team() e update_updated_at(). Roda uma vez só (falha se as tabelas já existirem).

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.is_team()') IS NULL THEN
    RAISE EXCEPTION 'Abortado: falta a função public.is_team().';
  END IF;
END $$;

CREATE TABLE public.project_delivery_folders (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  nome       text NOT NULL CHECK (length(btrim(nome)) BETWEEN 1 AND 80),
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_delivery_folders_projeto ON public.project_delivery_folders (project_id);

CREATE TRIGGER update_project_delivery_folders_updated_at
  BEFORE UPDATE ON public.project_delivery_folders
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

CREATE TABLE public.project_delivery_folder_items (
  -- video_versions.group_id (a entrega, com todas as versões). Não há tabela de grupos para referenciar.
  group_id  uuid PRIMARY KEY,
  folder_id uuid NOT NULL REFERENCES public.project_delivery_folders(id) ON DELETE CASCADE,
  added_by  uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  added_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_delivery_folder_items_pasta ON public.project_delivery_folder_items (folder_id);

ALTER TABLE public.project_delivery_folders ENABLE ROW LEVEL SECURITY;
CREATE POLICY equipe_delivery_folders ON public.project_delivery_folders
  FOR ALL TO authenticated
  USING ((SELECT public.is_team())) WITH CHECK ((SELECT public.is_team()));

ALTER TABLE public.project_delivery_folder_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY equipe_delivery_folder_items ON public.project_delivery_folder_items
  FOR ALL TO authenticated
  USING ((SELECT public.is_team())) WITH CHECK ((SELECT public.is_team()));

REVOKE ALL ON public.project_delivery_folders, public.project_delivery_folder_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_delivery_folders, public.project_delivery_folder_items TO authenticated;
GRANT ALL ON public.project_delivery_folders, public.project_delivery_folder_items TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- PLANO DE VOLTA (perde só a organização em pastas):
--   DROP TABLE public.project_delivery_folder_items;
--   DROP TABLE public.project_delivery_folders;
