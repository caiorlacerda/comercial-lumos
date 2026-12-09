-- PORTFÓLIO DE VÍDEOS: vídeos aprovados "promovidos" para o portfólio da Lumos, seleções de vídeos
-- (playlists com link próprio) e duas páginas públicas (um vídeo / uma seleção).
--
-- O QUE FAZ (tudo NOVO, nada existente é alterado):
--   · public.pode_portfolio()          → quem pode ver/promover/editar o portfólio (mesmo padrão de
--                                         pode_fechar_agenda() e pode_editar_cronograma());
--   · public.portfolio_videos          → o vídeo promovido (aponta para UMA versão aprovada de video_versions);
--   · public.portfolio_selecoes        → uma seleção (título, descrição, link);
--   · public.portfolio_selecao_itens   → os vídeos da seleção, com ordem;
--   · public.get_portfolio_video_publico(slug)   → RPC pública: dados LIMPOS de um vídeo;
--   · public.get_portfolio_selecao_publica(slug) → RPC pública: dados LIMPOS de uma seleção.
-- O QUE NÃO FAZ: não altera tabelas, políticas, funções, gatilhos ou dados que já existem (nem video_versions,
-- nem review_links). Nenhum dado é inserido.
--
-- QUEM MEXE: as três tabelas só aceitam leitura e escrita de quem passa em pode_portfolio():
--   papel 'admin' ou 'producao', ou quem recebeu 'portfolio' na mão em custom_permissions. A chave em
--   custom_permissions também BLOQUEIA (valor false vence o papel), exatamente como o can() de
--   src/hooks/useAuth.tsx: as duas precisam decidir igual, senão a pessoa vê o botão e leva erro do banco.
--   Anônimo não tem acesso às tabelas: o público só enxerga o que as duas RPCs devolvem.
--
-- O QUE O PÚBLICO VÊ (RPCs SECURITY DEFINER): id, slug, título, descrição, tags, nome do cliente (só se
-- "mostrar_cliente" estiver ligado), capa, duração, largura, altura, id e manifesto do Cloudflare Stream e a
-- data. NUNCA comentários, anotações, histórico de revisão, status, links/tokens de revisão, caminhos do Drive
-- ou qualquer dado interno. O manifesto (stream_hls) só vai quando a cópia no Stream está 'pronto'.
--
-- Seguro de rodar mais de uma vez (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS).
-- Pressupõe: public.app_users, public.projects, public.clients, public.video_versions e
-- public.update_updated_at() (já existem). Plano de volta no fim.
--
-- ANTES DE RODAR: se der "lock timeout", feche as abas do app por alguns segundos e rode de novo.

SET lock_timeout = '15s';

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.app_users') IS NULL OR to_regclass('public.projects') IS NULL
     OR to_regclass('public.clients') IS NULL OR to_regclass('public.video_versions') IS NULL THEN
    RAISE EXCEPTION 'Abortado: faltam tabelas base (app_users, projects, clients ou video_versions).';
  END IF;
  IF to_regprocedure('public.update_updated_at()') IS NULL THEN
    RAISE EXCEPTION 'Abortado: falta a função public.update_updated_at().';
  END IF;
END $$;

-- ── Quem pode mexer no portfólio ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.pode_portfolio()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND CASE
            -- Chave presente em custom_permissions vence o padrão do papel (liberar e bloquear).
            WHEN jsonb_exists(COALESCE(u.custom_permissions, '{}'::jsonb), 'portfolio')
              THEN (u.custom_permissions ->> 'portfolio')::boolean
            ELSE u.role IN ('admin', 'producao')
          END
  );
$$;

REVOKE ALL ON FUNCTION public.pode_portfolio() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pode_portfolio() TO authenticated, service_role;

-- ── Vídeos do portfólio ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.portfolio_videos (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_version_id uuid NOT NULL UNIQUE REFERENCES public.video_versions(id) ON DELETE CASCADE,
  group_id         uuid,
  project_id       uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  titulo           text NOT NULL,
  descricao        text,
  tags             text[] NOT NULL DEFAULT '{}',
  mostrar_cliente  boolean NOT NULL DEFAULT true,
  slug             text NOT NULL UNIQUE,
  ordem            integer NOT NULL DEFAULT 0,
  promovido_por    uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  promovido_em     timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS portfolio_videos_project_idx ON public.portfolio_videos (project_id);
CREATE INDEX IF NOT EXISTS portfolio_videos_group_idx   ON public.portfolio_videos (group_id);

DROP TRIGGER IF EXISTS portfolio_videos_updated_at ON public.portfolio_videos;
CREATE TRIGGER portfolio_videos_updated_at BEFORE UPDATE ON public.portfolio_videos
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- ── Seleções ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.portfolio_selecoes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  titulo      text NOT NULL,
  descricao   text,
  slug        text NOT NULL UNIQUE,
  criado_por  uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS portfolio_selecoes_updated_at ON public.portfolio_selecoes;
CREATE TRIGGER portfolio_selecoes_updated_at BEFORE UPDATE ON public.portfolio_selecoes
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

CREATE TABLE IF NOT EXISTS public.portfolio_selecao_itens (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  selecao_id         uuid NOT NULL REFERENCES public.portfolio_selecoes(id) ON DELETE CASCADE,
  portfolio_video_id uuid NOT NULL REFERENCES public.portfolio_videos(id) ON DELETE CASCADE,
  ordem              integer NOT NULL DEFAULT 0,
  UNIQUE (selecao_id, portfolio_video_id)
);

CREATE INDEX IF NOT EXISTS portfolio_selecao_itens_video_idx ON public.portfolio_selecao_itens (portfolio_video_id);

-- ── Acesso às tabelas: só quem passa em pode_portfolio() ──────────────────
ALTER TABLE public.portfolio_videos        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_selecoes      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_selecao_itens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.portfolio_videos, public.portfolio_selecoes, public.portfolio_selecao_itens FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.portfolio_videos, public.portfolio_selecoes, public.portfolio_selecao_itens TO authenticated;
GRANT ALL ON public.portfolio_videos, public.portfolio_selecoes, public.portfolio_selecao_itens TO service_role;

DROP POLICY IF EXISTS portfolio_videos_select ON public.portfolio_videos;
DROP POLICY IF EXISTS portfolio_videos_insert ON public.portfolio_videos;
DROP POLICY IF EXISTS portfolio_videos_update ON public.portfolio_videos;
DROP POLICY IF EXISTS portfolio_videos_delete ON public.portfolio_videos;
CREATE POLICY portfolio_videos_select ON public.portfolio_videos FOR SELECT TO authenticated USING (public.pode_portfolio());
CREATE POLICY portfolio_videos_insert ON public.portfolio_videos FOR INSERT TO authenticated WITH CHECK (public.pode_portfolio());
CREATE POLICY portfolio_videos_update ON public.portfolio_videos FOR UPDATE TO authenticated USING (public.pode_portfolio()) WITH CHECK (public.pode_portfolio());
CREATE POLICY portfolio_videos_delete ON public.portfolio_videos FOR DELETE TO authenticated USING (public.pode_portfolio());

DROP POLICY IF EXISTS portfolio_selecoes_select ON public.portfolio_selecoes;
DROP POLICY IF EXISTS portfolio_selecoes_insert ON public.portfolio_selecoes;
DROP POLICY IF EXISTS portfolio_selecoes_update ON public.portfolio_selecoes;
DROP POLICY IF EXISTS portfolio_selecoes_delete ON public.portfolio_selecoes;
CREATE POLICY portfolio_selecoes_select ON public.portfolio_selecoes FOR SELECT TO authenticated USING (public.pode_portfolio());
CREATE POLICY portfolio_selecoes_insert ON public.portfolio_selecoes FOR INSERT TO authenticated WITH CHECK (public.pode_portfolio());
CREATE POLICY portfolio_selecoes_update ON public.portfolio_selecoes FOR UPDATE TO authenticated USING (public.pode_portfolio()) WITH CHECK (public.pode_portfolio());
CREATE POLICY portfolio_selecoes_delete ON public.portfolio_selecoes FOR DELETE TO authenticated USING (public.pode_portfolio());

DROP POLICY IF EXISTS portfolio_selecao_itens_select ON public.portfolio_selecao_itens;
DROP POLICY IF EXISTS portfolio_selecao_itens_insert ON public.portfolio_selecao_itens;
DROP POLICY IF EXISTS portfolio_selecao_itens_update ON public.portfolio_selecao_itens;
DROP POLICY IF EXISTS portfolio_selecao_itens_delete ON public.portfolio_selecao_itens;
CREATE POLICY portfolio_selecao_itens_select ON public.portfolio_selecao_itens FOR SELECT TO authenticated USING (public.pode_portfolio());
CREATE POLICY portfolio_selecao_itens_insert ON public.portfolio_selecao_itens FOR INSERT TO authenticated WITH CHECK (public.pode_portfolio());
CREATE POLICY portfolio_selecao_itens_update ON public.portfolio_selecao_itens FOR UPDATE TO authenticated USING (public.pode_portfolio()) WITH CHECK (public.pode_portfolio());
CREATE POLICY portfolio_selecao_itens_delete ON public.portfolio_selecao_itens FOR DELETE TO authenticated USING (public.pode_portfolio());

-- ── Montagem do JSON limpo de UM vídeo (auxiliar, sem acesso público) ─────
-- Só é chamada de dentro das duas RPCs abaixo. É aqui que fica a lista do que o público pode ver.
CREATE OR REPLACE FUNCTION public.portfolio_video_json(p_video_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',            pv.id,
    'slug',          pv.slug,
    'titulo',        pv.titulo,
    'descricao',     pv.descricao,
    'tags',          to_jsonb(pv.tags),
    'cliente_nome',  CASE WHEN pv.mostrar_cliente THEN c.name ELSE NULL END,
    'thumb_url',     vv.thumb_url,
    'duration_ms',   vv.duration_ms,
    'width',         vv.width,
    'height',        vv.height,
    'stream_uid',    vv.stream_uid,
    -- O manifesto só vai quando a cópia no Stream está pronta; antes disso a página mostra "em preparo".
    'stream_hls',    CASE WHEN vv.stream_status = 'pronto' THEN vv.stream_hls ELSE NULL END,
    'promovido_em',  pv.promovido_em
  )
  FROM public.portfolio_videos pv
  JOIN public.video_versions vv ON vv.id = pv.video_version_id
  LEFT JOIN public.projects p   ON p.id = COALESCE(pv.project_id, vv.project_id)
  LEFT JOIN public.clients c    ON c.id = p.client_id
  WHERE pv.id = p_video_id;
$$;

REVOKE ALL ON FUNCTION public.portfolio_video_json(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portfolio_video_json(uuid) TO service_role;

-- ── RPC pública: um vídeo ─────────────────────────────────────────────────
-- Devolve NULL quando o link não existe (ou foi removido do portfólio).
CREATE OR REPLACE FUNCTION public.get_portfolio_video_publico(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.portfolio_video_json(pv.id)
  FROM public.portfolio_videos pv
  WHERE pv.slug = p_slug;
$$;

REVOKE ALL ON FUNCTION public.get_portfolio_video_publico(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_portfolio_video_publico(text) TO anon, authenticated, service_role;

-- ── RPC pública: uma seleção ──────────────────────────────────────────────
-- Devolve NULL quando o link não existe (ou a seleção foi excluída).
CREATE OR REPLACE FUNCTION public.get_portfolio_selecao_publica(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',        s.id,
    'slug',      s.slug,
    'titulo',    s.titulo,
    'descricao', s.descricao,
    'criado_em', s.criado_em,
    'videos',    COALESCE((
      SELECT jsonb_agg(public.portfolio_video_json(i.portfolio_video_id) ORDER BY i.ordem, i.id)
      FROM public.portfolio_selecao_itens i
      WHERE i.selecao_id = s.id
    ), '[]'::jsonb)
  )
  FROM public.portfolio_selecoes s
  WHERE s.slug = p_slug;
$$;

REVOKE ALL ON FUNCTION public.get_portfolio_selecao_publica(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_portfolio_selecao_publica(text) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- PLANO DE VOLTA (só se precisar desfazer; apaga os vídeos promovidos e as seleções):
--   DROP FUNCTION IF EXISTS public.get_portfolio_selecao_publica(text);
--   DROP FUNCTION IF EXISTS public.get_portfolio_video_publico(text);
--   DROP FUNCTION IF EXISTS public.portfolio_video_json(uuid);
--   DROP TABLE IF EXISTS public.portfolio_selecao_itens;
--   DROP TABLE IF EXISTS public.portfolio_selecoes;
--   DROP TABLE IF EXISTS public.portfolio_videos;
--   DROP FUNCTION IF EXISTS public.pode_portfolio();
--   NOTIFY pgrst, 'reload schema';
