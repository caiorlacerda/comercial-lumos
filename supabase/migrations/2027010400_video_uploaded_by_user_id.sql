-- Quem subiu o vídeo, por id (além do nome que já existe em uploaded_by).
--
-- Por quê: a volta da tarefa para quem enviou (revisor_fixo_ciclo) comparava só o NOME. O envio de freela grava
-- "Nome (freela)", que não bate com o cadastro. Com o id, o nome vira só texto de tela.
--
-- Quem preenche: drive-watch, ao registrar o vídeo, a partir da propriedade app_uploader_id do arquivo no Drive
-- (gravada por drive-upload e plugin-video-upload-init). Arquivo colocado direto na pasta do Drive fica NULL.
--
-- Aplicar ANTES de publicar as Edge Functions. Idempotente.

SET lock_timeout = '15s';

ALTER TABLE public.video_versions
  ADD COLUMN IF NOT EXISTS uploaded_by_user_id uuid NULL REFERENCES public.app_users(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.video_versions.uploaded_by_user_id IS
  'app_users de quem enviou pelo app, portal do freela ou plugin. NULL = desconhecido (ex.: arquivo posto direto no Drive). uploaded_by continua sendo o texto mostrado na tela.';

-- Vídeos antigos: só quando existe EXATAMENTE 1 cadastro ativo cujo nome ou e-mail é igual a uploaded_by, ou igual
-- a uploaded_by sem o sufixo " (freela)". Comparação exata (só ignora espaço nas pontas); nada de trecho do nome.
-- Quem já tem valor não é tocado. Só esta coluna muda, então nenhum gatilho de status dispara.
WITH candidatos AS (
  SELECT vv.id AS video_id, min(a.id::text)::uuid AS user_id, count(*) AS quantos
  FROM public.video_versions vv
  JOIN public.app_users a
    ON a.status = 'ativo'
   AND (
        btrim(a.full_name) IN (btrim(vv.uploaded_by), btrim(regexp_replace(btrim(vv.uploaded_by), ' \(freela\)$', '')))
     OR btrim(a.email)     IN (btrim(vv.uploaded_by), btrim(regexp_replace(btrim(vv.uploaded_by), ' \(freela\)$', '')))
   )
  WHERE vv.uploaded_by_user_id IS NULL
    AND COALESCE(btrim(vv.uploaded_by), '') <> ''
  GROUP BY vv.id
)
UPDATE public.video_versions vv
SET uploaded_by_user_id = c.user_id
FROM candidatos c
WHERE vv.id = c.video_id
  AND c.quantos = 1
  AND vv.uploaded_by_user_id IS NULL;

-- Conferência (só contagens).
SELECT count(*) AS videos,
       count(uploaded_by_user_id) AS com_id,
       count(*) FILTER (WHERE uploaded_by_user_id IS NULL AND COALESCE(btrim(uploaded_by), '') <> '') AS com_nome_sem_id
FROM public.video_versions;
