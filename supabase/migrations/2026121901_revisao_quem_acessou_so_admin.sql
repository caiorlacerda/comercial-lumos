-- 2026121901_revisao_quem_acessou_so_admin.sql
--
-- "Quem acessou o link de revisão do cliente", visível só para a administração.
--
-- POR QUE
--   A página pública /revisao/:token pede "Seu nome" e review_identify grava em public.review_viewers. Nenhuma tela lê
--   isso, e hoje qualquer usuário interno ativo (is_equipe_interna) consegue ler a tabela direto. O Caio quer ver
--   quantos acessos e quais nomes, só para admin.
--
-- O QUE FAZ
--   1. Troca a policy de leitura de public.review_viewers: de "equipe interna" para "role admin ativo".
--      O visitante público NÃO é afetado: ele nunca escreveu na tabela direto, só por review_identify (SECURITY DEFINER),
--      que continua igual. O aviso "Cliente abriu a revisão" (trigger trg_notify_client_opened_link, SECURITY DEFINER)
--      também não é afetado. Nenhuma policy de INSERT/UPDATE/DELETE existe nem é criada.
--   2. Cria public.revisao_acessos_do_projeto(p_project_id): devolve os registros de acesso de TODOS os links de revisão dos
--      vídeos do projeto (ativos, revogados e antigos), já com a chave do grupo de versões que o painel de Entregas usa.
--      Só admin ativo executa; os demais recebem erro 42501 (sem_permissao). anon não executa.
--
-- O QUE NÃO FAZ
--   - Não altera review_identify, review_links, review_comments nem nenhum dado.
--   - Não separa acessos da equipe dos do cliente (o nome é digitado pelo visitante).
--
-- O app funciona SEM esta migration: sem a função, o indicador de acessos simplesmente não aparece.
-- Idempotente. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
--
-- ROLLBACK (não perde dado nenhum):
--     DROP FUNCTION IF EXISTS public.revisao_acessos_do_projeto(uuid);
--     DROP POLICY IF EXISTS "admin read review_viewers" ON public.review_viewers;
--     CREATE POLICY "auth read review_viewers" ON public.review_viewers
--       FOR SELECT TO authenticated USING ((SELECT public.is_equipe_interna()));

BEGIN;

-- ── 1. Leitura da tabela: só admin ativo ─────────────────────────────────────
DROP POLICY IF EXISTS "auth read review_viewers" ON public.review_viewers;
DROP POLICY IF EXISTS "admin read review_viewers" ON public.review_viewers;
CREATE POLICY "admin read review_viewers" ON public.review_viewers
  FOR SELECT TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin');

-- ── 2. Função de leitura por projeto ────────────────────────────────────────
-- grupo_id: a mesma chave do painel de Entregas (group_id do link; senão o do vídeo; senão o próprio vídeo).
CREATE OR REPLACE FUNCTION public.revisao_acessos_do_projeto(p_project_id uuid)
RETURNS TABLE (grupo_id uuid, viewer_id uuid, nome text, primeiro_acesso timestamptz, ultimo_acesso timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE((SELECT public.get_user_role()), '') <> 'admin' THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT COALESCE(l.group_id, vv.group_id, vv.id), rv.id, rv.name, rv.first_seen, rv.last_seen
  FROM public.review_viewers rv
  JOIN public.review_links l   ON l.id = rv.review_link_id
  JOIN public.video_versions vv ON vv.id = l.video_version_id
  WHERE vv.project_id = p_project_id
  ORDER BY rv.first_seen DESC NULLS LAST
  LIMIT 5000;
END; $$;

REVOKE ALL ON FUNCTION public.revisao_acessos_do_projeto(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revisao_acessos_do_projeto(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
