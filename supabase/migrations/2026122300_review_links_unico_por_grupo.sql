-- Um link de cliente ATIVO por vídeo (grupo).
--
-- ATENÇÃO: NÃO APLICAR SEM ANTES RESOLVER, NA MÃO, OS GRUPOS QUE JÁ TÊM DOIS OU MAIS LINKS ATIVOS.
-- Enquanto houver duplicata, o CREATE UNIQUE INDEX abaixo falha (e não muda nada).
-- Esta migration não faz UPDATE nem DELETE de propósito: um link antigo pode já ter sido
-- enviado a um cliente (Slack, planilha, e-mail). Quem decide qual desativar é a equipe.
--
-- Conferência (rodar antes; só lê, e não mostra o token):
--
--   SELECT l.group_id,
--          count(*)                                        AS links_ativos,
--          array_agg(l.id             ORDER BY l.created_at) AS link_ids,
--          array_agg(l.created_at     ORDER BY l.created_at) AS criados_em,
--          array_agg(l.allow_download ORDER BY l.created_at) AS permite_download,
--          array_agg(l.watermark      ORDER BY l.created_at) AS marca_dagua,
--          max(v.file_name)                                 AS arquivo
--   FROM public.review_links l
--   LEFT JOIN public.video_versions v ON v.id = l.video_version_id
--   WHERE l.active = true AND l.group_id IS NOT NULL
--   GROUP BY l.group_id
--   HAVING count(*) > 1;
--
-- O app já funciona sem este índice: ele reaproveita o link ativo do grupo antes de criar outro
-- e aplica marca d'água e download a todos os links ativos do grupo. O índice fecha a corrida
-- entre duas sessões (a segunda recebe 23505 e passa a usar o link da primeira).
--
-- Depois de aplicado: as funções do portal que criam links (get_client_portal_v2 e afins) usam
-- "INSERT ... WHERE NOT EXISTS". Duas aberturas do portal no mesmo instante, para um vídeo ainda
-- sem link, fariam uma delas falhar uma vez (recarregar resolve).
--
-- Desfazer:  DROP INDEX IF EXISTS public.review_links_um_ativo_por_grupo_idx;

CREATE UNIQUE INDEX IF NOT EXISTS review_links_um_ativo_por_grupo_idx
  ON public.review_links (group_id)
  WHERE active = true AND group_id IS NOT NULL;
