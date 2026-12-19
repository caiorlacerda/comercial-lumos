-- 2026121903_revisao_validar_nome_visitante.sql
--
-- Valida o nome do visitante na revisão pública (/revisao/:token) também no servidor.
--
-- POR QUE
--   A tela só conferia "não vazio" e review_identify aceitava qualquer coisa de 1 a 80 caracteres. Resultado em
--   produção: cerca de 19% dos acessos entram como "A" (só para pular a etapa), e o navegador lembrava esse "A".
--   O app (PR "Revisão: validar o nome do visitante") agora barra isso na tela e descarta o nome inválido que já estava
--   salvo no navegador; esta migration aplica a MESMA regra essencial no servidor, para que quem chamar a função
--   direto (ou usar uma versão antiga da página aberta) também seja barrado.
--
-- A REGRA (espelha src/lib/validarNomeVisitante.ts — se mudar uma, mude a outra)
--   - tira espaços das pontas e colapsa os do meio; de 1 a 80 caracteres;
--   - precisa ter pelo menos uma palavra com 2 letras ou mais que não seja a mesma letra repetida ("aa", "xxx"):
--     barra "A", "\", "123", "...", "A B";
--   - a entrada INTEIRA não pode ser um placeholder óbvio, sem acento, caixa ou pontuação: oi, ola, ok, sim, nao, asdf,
--     qwer, zxcv, abc, abcd, cliente, anonimo, nome, usuario, ninguem, teste, test. "Caio Teste" e "Robô de Testes"
--     passam: só barra quando o placeholder é a entrada toda.
--   - recusa com erro legível: 'nome inválido: informe seu nome (pelo menos 2 letras)'.
--
-- O QUE FAZ
--   1. Cria public.nome_visitante_valido(text): função pura (IMMUTABLE), usada só por review_identify.
--   2. Recria public.review_identify com a validação. Todo o resto é idêntico ao que está em produção
--      (2026121001): bloqueio de freela logado, token ativo, limite de 60 identificações/hora por link, INSERT, retorno.
--      O nome gravado agora sai com os espaços normalizados.
--
-- O QUE NÃO FAZ
--   - NÃO altera nem apaga nenhum registro de public.review_viewers (os "A" antigos continuam lá, só histórico).
--   - Não mexe em permissões (CREATE OR REPLACE mantém os GRANTs de review_identify) nem em policies.
--
-- Idempotente. Aplicar manualmente (SQL Editor) depois do OK do Caio. Não usar `supabase db push`.
-- Antes de aplicar, a página antiga continua funcionando (só não valida); depois de aplicar, uma página antiga que
-- mande um nome inválido recebe o erro e cai na mensagem genérica "Não foi possível entrar".
--
-- ROLLBACK (volta ao comportamento anterior; não perde dado):
--     CREATE OR REPLACE FUNCTION public.review_identify(p_token text, p_name text)
--      RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
--     DECLARE l_id uuid; v_id uuid; v_nome text := trim(COALESCE(p_name, ''));
--     BEGIN
--       IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
--       SELECT id INTO l_id FROM review_links WHERE token = p_token AND active = true;
--       IF l_id IS NULL THEN RAISE EXCEPTION 'link inválido'; END IF;
--       IF char_length(v_nome) < 1 OR char_length(v_nome) > 80 THEN RAISE EXCEPTION 'nome inválido'; END IF;
--       IF (SELECT count(*) FROM review_viewers WHERE review_link_id = l_id AND first_seen > now() - interval '1 hour') >= 60 THEN
--         RAISE EXCEPTION 'muitas identificações neste link, tente mais tarde';
--       END IF;
--       INSERT INTO review_viewers (review_link_id, name) VALUES (l_id, v_nome) RETURNING id INTO v_id;
--       RETURN v_id;
--     END; $function$;
--     DROP FUNCTION IF EXISTS public.nome_visitante_valido(text);

BEGIN;

CREATE OR REPLACE FUNCTION public.nome_visitante_valido(p_nome text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $function$
DECLARE
  -- Letras: latinas (com acentos e extensões) e as demais escritas; fora ficam pontuação geral e símbolos.
  c_letra constant text := 'A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u0370-\u1FFF\u2C00-\uD7FF';
  c_com   constant text := 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÝÇÑáàâãäéèêëíìîïóòôõöúùûüýÿçñ';
  c_sem   constant text := 'AAAAAEEEEIIIIOOOOOUUUUYCNaaaaaeeeeiiiiooooouuuuyycn';
  v_nome    text := regexp_replace(btrim(COALESCE(p_nome, '')), '\s+', ' ', 'g');
  v_palavra text;
  v_letras  text;
  v_chave   text;
BEGIN
  IF char_length(v_nome) < 1 OR char_length(v_nome) > 80 THEN RETURN false; END IF;

  -- Alguma palavra com 2+ letras que não seja a mesma letra repetida?
  FOREACH v_palavra IN ARRAY string_to_array(v_nome, ' ') LOOP
    v_letras := lower(translate(regexp_replace(v_palavra, '[^' || c_letra || ']', '', 'g'), c_com, c_sem));
    IF char_length(v_letras) >= 2 AND v_letras !~ '^(.)\1+$' THEN
      -- A entrada inteira, sem acento, caixa e pontuação, é um placeholder óbvio?
      v_chave := btrim(regexp_replace(
                   regexp_replace(lower(translate(v_nome, c_com, c_sem)), '[^' || c_letra || ' ]', '', 'g'),
                   ' +', ' ', 'g'));
      RETURN v_chave <> ALL (ARRAY['oi','ola','ok','sim','nao','asdf','qwer','zxcv','abc','abcd',
                                   'cliente','anonimo','nome','usuario','ninguem','teste','test']);
    END IF;
  END LOOP;
  RETURN false;
END; $function$;

-- Só review_identify (SECURITY DEFINER, dono postgres) chama; ninguém precisa executar direto.
REVOKE ALL ON FUNCTION public.nome_visitante_valido(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.review_identify(p_token text, p_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l_id uuid; v_id uuid; v_nome text := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT id INTO l_id FROM review_links WHERE token = p_token AND active = true;
  IF l_id IS NULL THEN RAISE EXCEPTION 'link inválido'; END IF;
  IF NOT public.nome_visitante_valido(v_nome) THEN
    RAISE EXCEPTION 'nome inválido: informe seu nome (pelo menos 2 letras)';
  END IF;
  IF (SELECT count(*) FROM review_viewers
      WHERE review_link_id = l_id AND first_seen > now() - interval '1 hour') >= 60 THEN
    RAISE EXCEPTION 'muitas identificações neste link, tente mais tarde';
  END IF;
  INSERT INTO review_viewers (review_link_id, name) VALUES (l_id, v_nome) RETURNING id INTO v_id;
  RETURN v_id;
END; $function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
