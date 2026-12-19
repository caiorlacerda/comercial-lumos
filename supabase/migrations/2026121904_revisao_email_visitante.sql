-- 2026121904_revisao_email_visitante.sql
--
-- E-mail do visitante na revisão pública (/revisao/:token): coleta, validação no servidor e exibição ao admin.
--
-- POR QUE
--   Hoje só guardamos o NOME de quem abre o link do cliente. O e-mail passa a ser pedido na tela de identificação
--   (nome + e-mail obrigatórios) para controle de acessos e para começar uma base de contatos de clientes (CRM futuro:
--   aqui só coletamos, validamos, guardamos e mostramos ao admin; nada de CRM ainda).
--
-- O QUE FAZ
--   1. public.review_viewers ganha a coluna `email text` (NULLABLE: os registros históricos e a entrada automática de
--      navegadores que lembram só o nome, de antes do campo, continuam sem e-mail) e o índice parcial
--      idx_review_viewers_email_lower em lower(email) (consultas futuras de CRM).
--   2. Cria public.email_visitante_valido(text): regra pura (IMMUTABLE), espelha src/lib/validarEmailVisitante.ts
--      (se mudar uma, mude a outra). Sobre o e-mail já sem espaços nas pontas e em minúsculas: até 254 caracteres, sem
--      espaço, um único "@", parte local de 1 a 64 caracteres (letras, números e . ! # $ % & ' * + / = ? ^ _ ` { | } ~ -,
--      sem ponto no começo, no fim ou repetido), domínio com ao menos um ponto, rótulos de 1 a 63 (letras, números e
--      hífen, sem hífen nas pontas) e final (TLD) com 2+ letras. "a@a.a" e "teste@teste" não passam.
--   3. Troca review_identify(p_token, p_name) por review_identify(p_token, p_name, p_email text DEFAULT NULL):
--      - p_email nulo ou vazio (depois de trim) -> grava NULL (chamada de 2 argumentos continua funcionando, tanto
--        de página antiga durante o deploy quanto da entrada automática de quem já tinha nome salvo);
--      - p_email informado -> normaliza para lower(btrim) e valida; se inválido, RAISE EXCEPTION legível
--        'e-mail inválido: informe um e-mail válido';
--      - o resto é idêntico a 2026121903: bloqueio de freela, link ativo, nome válido (nome_visitante_valido), limite de
--        60 identificações/hora por link, INSERT (trigger trg_notify_client_opened_link intacto).
--      A assinatura antiga de 2 argumentos é REMOVIDA (DROP) em vez de coexistir: duas funções com 2 argumentos
--      compatíveis deixariam a chamada de 2 argumentos ambígua ("function is not unique"). A nova, com DEFAULT NULL,
--      atende as duas formas. GRANT para anon, authenticated e service_role; NOTIFY pgrst recarrega o esquema.
--   4. Recria public.revisao_acessos_do_projeto(uuid) devolvendo também `email` (só admin, como antes). É preciso
--      DROP + CREATE porque o tipo de retorno muda. Checagem de admin pelo padrão que já funciona em produção:
--      (SELECT public.get_user_role())::text IS DISTINCT FROM 'admin' (o COALESCE(..., '') quebra com 22P02 quando o
--      papel é enum). A leitura direta de review_viewers continua só para admin (policy de 2026121901, não mexida aqui).
--
-- O QUE NÃO FAZ
--   - NÃO altera nem apaga registro algum de review_viewers (os históricos ficam com email NULL).
--   - NÃO mexe em policies nem em outras tabelas.
--
-- ORDEM: pode aplicar antes ou depois do deploy do app.
--   Antes: a página antiga segue funcionando (2 argumentos, e-mail nulo) e o modal de acessos ignora a coluna nova.
--   Depois: a página nova percebe que o servidor ainda não conhece p_email e entra sem registrar o e-mail
--   (não trava ninguém); o e-mail passa a ser gravado assim que esta migration roda.
-- Idempotente. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
--
-- ROLLBACK (não perde nenhum dado além dos e-mails já coletados, que ficam na coluna se você não a remover):
--     DROP FUNCTION IF EXISTS public.review_identify(text, text, text);
--     CREATE OR REPLACE FUNCTION public.review_identify(p_token text, p_name text)
--      RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
--     DECLARE l_id uuid; v_id uuid; v_nome text := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
--     BEGIN
--       IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
--       SELECT id INTO l_id FROM review_links WHERE token = p_token AND active = true;
--       IF l_id IS NULL THEN RAISE EXCEPTION 'link inválido'; END IF;
--       IF NOT public.nome_visitante_valido(v_nome) THEN
--         RAISE EXCEPTION 'nome inválido: informe seu nome (pelo menos 2 letras)';
--       END IF;
--       IF (SELECT count(*) FROM review_viewers WHERE review_link_id = l_id AND first_seen > now() - interval '1 hour') >= 60 THEN
--         RAISE EXCEPTION 'muitas identificações neste link, tente mais tarde';
--       END IF;
--       INSERT INTO review_viewers (review_link_id, name) VALUES (l_id, v_nome) RETURNING id INTO v_id;
--       RETURN v_id;
--     END; $function$;
--     GRANT EXECUTE ON FUNCTION public.review_identify(text, text) TO anon, authenticated;
--     DROP FUNCTION IF EXISTS public.revisao_acessos_do_projeto(uuid);
--     -- e recriar revisao_acessos_do_projeto como em 2026121901_revisao_quem_acessou_so_admin.sql (sem a coluna email)
--     DROP INDEX IF EXISTS public.idx_review_viewers_email_lower;
--     DROP FUNCTION IF EXISTS public.email_visitante_valido(text);
--     -- opcional, descarta os e-mails coletados: ALTER TABLE public.review_viewers DROP COLUMN IF EXISTS email;

BEGIN;

-- ── 1. Coluna e índice ──────────────────────────────────────────────────────
ALTER TABLE public.review_viewers ADD COLUMN IF NOT EXISTS email text;

CREATE INDEX IF NOT EXISTS idx_review_viewers_email_lower
  ON public.review_viewers (lower(email)) WHERE email IS NOT NULL;

-- ── 2. Regra do e-mail (pura) ───────────────────────────────────────────────
-- Recebe o e-mail do jeito que veio; tira espaços das pontas e põe em minúsculas, como o app.
CREATE OR REPLACE FUNCTION public.email_visitante_valido(p_email text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $function$
DECLARE
  v_email   text := lower(regexp_replace(COALESCE(p_email, ''), '^\s+|\s+$', '', 'g'));
  v_local   text;
  v_dominio text;
  v_rotulos text[];
  v_rotulo  text;
BEGIN
  IF v_email = '' OR char_length(v_email) > 254 OR v_email ~ '\s' THEN RETURN false; END IF;
  IF char_length(v_email) - char_length(replace(v_email, '@', '')) <> 1 THEN RETURN false; END IF;

  v_local   := split_part(v_email, '@', 1);
  v_dominio := split_part(v_email, '@', 2);

  IF char_length(v_local) < 1 OR char_length(v_local) > 64 THEN RETURN false; END IF;
  IF v_local !~ '^[a-z0-9!#$%&''*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&''*+/=?^_`{|}~-]+)*$' THEN RETURN false; END IF;

  v_rotulos := string_to_array(v_dominio, '.');
  IF array_length(v_rotulos, 1) IS NULL OR array_length(v_rotulos, 1) < 2 THEN RETURN false; END IF;
  FOREACH v_rotulo IN ARRAY v_rotulos LOOP
    IF char_length(v_rotulo) < 1 OR char_length(v_rotulo) > 63 THEN RETURN false; END IF;
    IF v_rotulo !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$' THEN RETURN false; END IF;
  END LOOP;
  RETURN v_rotulos[array_length(v_rotulos, 1)] ~ '^([a-z]{2,}|xn--[a-z0-9-]{2,})$';
END; $function$;

-- Só review_identify (SECURITY DEFINER, dono postgres) chama.
REVOKE ALL ON FUNCTION public.email_visitante_valido(text) FROM PUBLIC, anon, authenticated;

-- ── 3. review_identify com p_email opcional ─────────────────────────────────
-- Remove a de 2 argumentos para a chamada de 2 argumentos não ficar ambígua; a nova (DEFAULT NULL) atende as duas formas.
DROP FUNCTION IF EXISTS public.review_identify(text, text);

CREATE OR REPLACE FUNCTION public.review_identify(p_token text, p_name text, p_email text DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  l_id uuid; v_id uuid;
  v_nome  text := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  v_email text := lower(regexp_replace(COALESCE(p_email, ''), '^\s+|\s+$', '', 'g'));
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT id INTO l_id FROM review_links WHERE token = p_token AND active = true;
  IF l_id IS NULL THEN RAISE EXCEPTION 'link inválido'; END IF;
  IF NOT public.nome_visitante_valido(v_nome) THEN
    RAISE EXCEPTION 'nome inválido: informe seu nome (pelo menos 2 letras)';
  END IF;
  -- E-mail é opcional AQUI (entrada automática de quem só tem o nome salvo, e página antiga); quando vem, tem que ser válido.
  IF v_email = '' THEN
    v_email := NULL;
  ELSIF NOT public.email_visitante_valido(v_email) THEN
    RAISE EXCEPTION 'e-mail inválido: informe um e-mail válido';
  END IF;
  IF (SELECT count(*) FROM review_viewers
      WHERE review_link_id = l_id AND first_seen > now() - interval '1 hour') >= 60 THEN
    RAISE EXCEPTION 'muitas identificações neste link, tente mais tarde';
  END IF;
  INSERT INTO review_viewers (review_link_id, name, email) VALUES (l_id, v_nome, v_email) RETURNING id INTO v_id;
  RETURN v_id;
END; $function$;

REVOKE ALL ON FUNCTION public.review_identify(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_identify(text, text, text) TO anon, authenticated, service_role;

-- ── 4. Acessos do projeto (só admin), agora com o e-mail ────────────────────
DROP FUNCTION IF EXISTS public.revisao_acessos_do_projeto(uuid);

CREATE FUNCTION public.revisao_acessos_do_projeto(p_project_id uuid)
RETURNS TABLE (grupo_id uuid, viewer_id uuid, nome text, email text, primeiro_acesso timestamptz, ultimo_acesso timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- ::text: o papel pode ser enum (user_role); comparar com '' direto dá 22P02.
  IF (SELECT public.get_user_role())::text IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT COALESCE(l.group_id, vv.group_id, vv.id), rv.id, rv.name, rv.email, rv.first_seen, rv.last_seen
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
