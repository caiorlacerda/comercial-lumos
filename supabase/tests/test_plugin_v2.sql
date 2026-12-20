-- supabase/tests/test_plugin_v2.sql
-- Teste do plugin V2: respostas a comentários (review_comment_replies, freela_responder_comentario, 'respostas' em
-- freela_get_review) e o envio de nova versão (plugin_video_uploads, plugin_upload_gravar_nota).
--
-- Só num banco LOCAL (supabase db reset). Roda inteiro numa transação e desfaz tudo no fim (ROLLBACK).
-- Pré-requisito: 2026121001, 2026121002, 2026121500, 2026121905 e 2026122001 aplicadas.
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_plugin_v2.sql
-- Qualquer problema interrompe com "FALHOU: ...".

BEGIN;

-- ============================================================================
-- FERRAMENTAS (as mesmas de test_freela_rls.sql)
-- ============================================================================
CREATE FUNCTION pg_temp.confere(p_ok boolean, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_rotulo; END IF;
END $$;

CREATE FUNCTION pg_temp.conta(p_de text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE 'SELECT count(*) FROM ' || p_de INTO n;
  RETURN n;
END $$;

-- O comando tem de ser negado (erro 42501: RLS, permissão ou 'sem_permissao'/'sem_acesso').
CREATE FUNCTION pg_temp.deve_negar(p_sql text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION
    WHEN insufficient_privilege THEN RETURN;
    WHEN OTHERS THEN RAISE EXCEPTION 'FALHOU: % (erro inesperado % %)', p_rotulo, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FALHOU: % (deveria ser negado e passou)', p_rotulo;
END $$;

-- UPDATE/DELETE barrado por RLS não dá erro: simplesmente não alcança linha nenhuma.
CREATE FUNCTION pg_temp.nao_altera(p_sql text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege THEN RETURN;
  END;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU: % (alterou % linha[s])', p_rotulo, n; END IF;
END $$;

-- Simula quem está logado (NULL = visitante).
CREATE FUNCTION pg_temp.logar(p_auth uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_auth IS NULL THEN json_build_object('role', 'anon')
         ELSE json_build_object('sub', p_auth, 'role', 'authenticated') END::text, true);
END $$;

-- ============================================================================
-- DADOS DE TESTE (como postgres)
-- ============================================================================
-- f1 = freela com acesso ao projeto A, f2 = freela sem acesso, e1 e e2 = equipe.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-a000-0000000000f1', 'freela1@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000f2', 'freela2@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000e1', 'time1@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000e2', 'time2@teste.invalid');

INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-a000-0000000000f1', 'Freela Um', 'freela1@teste.invalid', 'freela', 'ativo'),
  ('00000000-0000-4000-b000-0000000000f2', '00000000-0000-4000-a000-0000000000f2', 'Freela Dois', 'freela2@teste.invalid', 'freela', 'ativo'),
  ('00000000-0000-4000-b000-0000000000e1', '00000000-0000-4000-a000-0000000000e1', 'Pessoa Time Um', 'time1@teste.invalid', 'time', 'ativo'),
  ('00000000-0000-4000-b000-0000000000e2', '00000000-0000-4000-a000-0000000000e2', 'Pessoa Time Dois', 'time2@teste.invalid', 'producao', 'ativo');

INSERT INTO public.clients (id, name) VALUES
  ('00000000-0000-4000-c000-00000000000a', 'Cliente Teste A'),
  ('00000000-0000-4000-c000-00000000000b', 'Cliente Teste B');
INSERT INTO public.budgets (id, code, project_name, category, client_id) VALUES
  ('00000000-0000-4000-9000-00000000000a', 'TESTE-V2-A', 'Orçamento A', 'filme', '00000000-0000-4000-c000-00000000000a'),
  ('00000000-0000-4000-9000-00000000000b', 'TESTE-V2-B', 'Orçamento B', 'filme', '00000000-0000-4000-c000-00000000000b');
INSERT INTO public.budget_versions (id, budget_id) VALUES
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-9000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-9000-00000000000b');
INSERT INTO public.budget_items (version_id, item_group, name) VALUES
  ('00000000-0000-4000-8000-00000000000a', 'equipe', 'Item'),
  ('00000000-0000-4000-8000-00000000000b', 'equipe', 'Item');

INSERT INTO public.projects (id, name, client_id, budget_id, production_value, status) VALUES
  ('00000000-0000-4000-d000-00000000000a', 'Projeto Teste A', '00000000-0000-4000-c000-00000000000a', '00000000-0000-4000-9000-00000000000a', 1000, 'ativo'),
  ('00000000-0000-4000-d000-00000000000b', 'Projeto Teste B', '00000000-0000-4000-c000-00000000000b', '00000000-0000-4000-9000-00000000000b', 2000, 'ativo');
INSERT INTO public.project_tasks (id, project_id, titulo) VALUES
  ('00000000-0000-4000-e000-00000000000a', '00000000-0000-4000-d000-00000000000a', 'Tarefa A1'),
  ('00000000-0000-4000-e000-00000000000b', '00000000-0000-4000-d000-00000000000b', 'Tarefa B1');
INSERT INTO public.video_versions (id, project_id, task_id, versao, file_name, drive_file_id, status) VALUES
  ('00000000-0000-4000-f000-00000000000a', '00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-e000-00000000000a', 1, 'filme-a.mp4', 'drive-v2-a', 'EM_REVISAO_INTERNA'),
  ('00000000-0000-4000-f000-00000000000b', '00000000-0000-4000-d000-00000000000b', '00000000-0000-4000-e000-00000000000b', 1, 'filme-b.mp4', 'drive-v2-b', 'EM_REVISAO_INTERNA');
INSERT INTO public.review_comments (id, video_version_id, author_name, is_team, timecode_ms, body) VALUES
  ('00000000-0000-4000-1000-0000000000a1', '00000000-0000-4000-f000-00000000000a', 'Equipe', true, 0, 'comentario da equipe A'),
  ('00000000-0000-4000-1000-0000000000a2', '00000000-0000-4000-f000-00000000000a', 'Cliente', false, 1000, 'comentario do cliente A'),
  ('00000000-0000-4000-1000-0000000000b1', '00000000-0000-4000-f000-00000000000b', 'Equipe', true, 0, 'comentario da equipe B');

-- O freela 1 só vê os vídeos do projeto A (sem comentários do cliente por enquanto).
INSERT INTO public.freela_acessos (app_user_id, project_id, ver_videos) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000a', true);

-- ============================================================================
-- EQUIPE: escreve respostas como ela mesma e como equipe
-- ============================================================================
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000e1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  e1  constant text := quote_literal('00000000-0000-4000-b000-0000000000e1');
  e2  constant text := quote_literal('00000000-0000-4000-b000-0000000000e2');
BEGIN
  -- created_at explícito: tudo roda numa transação e now() seria igual para todas (a ordem ficaria ao acaso).
  INSERT INTO public.review_comment_replies (id, comment_id, author_name, author_user_id, author_tipo, is_team, body, created_at)
  VALUES ('00000000-0000-4000-2000-0000000000a1', '00000000-0000-4000-1000-0000000000a1', 'Pessoa Time Um',
          '00000000-0000-4000-b000-0000000000e1', 'equipe', true, 'resposta da equipe ao comentario da equipe', now() - interval '1 hour');
  INSERT INTO public.review_comment_replies (id, comment_id, author_name, author_user_id, author_tipo, is_team, body, created_at)
  VALUES ('00000000-0000-4000-2000-0000000000a2', '00000000-0000-4000-1000-0000000000a2', 'Pessoa Time Um',
          '00000000-0000-4000-b000-0000000000e1', 'equipe', true, 'resposta da equipe ao comentario do cliente', now() - interval '50 minutes');

  PERFORM pg_temp.confere(pg_temp.conta('public.review_comment_replies') = 2, 'a equipe lê as respostas');

  -- Só como ela mesma e como equipe.
  PERFORM pg_temp.deve_negar(format($q$INSERT INTO public.review_comment_replies (comment_id, author_name, author_user_id, author_tipo, is_team, body)
    VALUES ('00000000-0000-4000-1000-0000000000a1', 'x', %s, 'equipe', true, 'x')$q$, e2), 'escrever em nome de outra pessoa');
  PERFORM pg_temp.deve_negar(format($q$INSERT INTO public.review_comment_replies (comment_id, author_name, author_user_id, author_tipo, is_team, body)
    VALUES ('00000000-0000-4000-1000-0000000000a1', 'x', %s, 'freela', true, 'x')$q$, e1), 'equipe se passar por freela');
  PERFORM pg_temp.deve_negar(format($q$INSERT INTO public.review_comment_replies (comment_id, author_name, author_user_id, author_tipo, is_team, body)
    VALUES ('00000000-0000-4000-1000-0000000000a1', 'x', %s, 'cliente', false, 'x')$q$, e1), 'equipe se passar por cliente');
  PERFORM pg_temp.deve_negar(format($q$INSERT INTO public.review_comment_replies (comment_id, author_name, author_user_id, author_tipo, is_team, body)
    VALUES ('00000000-0000-4000-1000-0000000000a1', 'x', %s, 'equipe', false, 'x')$q$, e1), 'is_team falso');

  -- Corpo vazio e gigante caem na CHECK da tabela (a política deixa passar: o autor é ele mesmo).
  BEGIN
    INSERT INTO public.review_comment_replies (comment_id, author_name, author_user_id, author_tipo, is_team, body)
    VALUES ('00000000-0000-4000-1000-0000000000a1', 'x', '00000000-0000-4000-b000-0000000000e1', 'equipe', true, '   ');
    RAISE EXCEPTION 'FALHOU: aceitou resposta só com espaços';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.review_comment_replies (comment_id, author_name, author_user_id, author_tipo, is_team, body)
    VALUES ('00000000-0000-4000-1000-0000000000a1', 'x', '00000000-0000-4000-b000-0000000000e1', 'equipe', true, repeat('x', 5001));
    RAISE EXCEPTION 'FALHOU: aceitou resposta com mais de 5000 caracteres';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Editar e apagar: só a própria.
  UPDATE public.review_comment_replies SET body = 'editada' WHERE id = '00000000-0000-4000-2000-0000000000a1';
  PERFORM pg_temp.confere(FOUND, 'o autor edita a própria resposta');
  PERFORM pg_temp.deve_negar(format($q$UPDATE public.review_comment_replies SET author_user_id = %s WHERE id = '00000000-0000-4000-2000-0000000000a1'$q$, e2),
    'passar a resposta para outra pessoa');
  RAISE NOTICE 'ok: equipe escreve e edita as próprias respostas';
END $$;

SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000e2');
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.conta('public.review_comment_replies') = 2, 'outra pessoa da equipe também lê');
  PERFORM pg_temp.nao_altera($q$UPDATE public.review_comment_replies SET body = 'x'$q$, 'editar resposta dos outros');
  PERFORM pg_temp.nao_altera($q$DELETE FROM public.review_comment_replies$q$, 'apagar resposta dos outros');
  RAISE NOTICE 'ok: equipe não mexe na resposta de outra pessoa';
END $$;

-- ============================================================================
-- VISITANTE (anon): nada
-- ============================================================================
RESET ROLE;
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
BEGIN
  PERFORM pg_temp.deve_negar($q$SELECT count(*) FROM public.review_comment_replies$q$, 'anon lê respostas');
  PERFORM pg_temp.deve_negar($q$SELECT count(*) FROM public.plugin_video_uploads$q$, 'anon lê plugin_video_uploads');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_responder_comentario('00000000-0000-4000-1000-0000000000a1', 'x')$q$, 'anon responde como freela');
  RAISE NOTICE 'ok: anon não chega às respostas nem aos envios';
END $$;

-- ============================================================================
-- FREELA 1: não lê a tabela, não escreve direto, responde só pela função
-- ============================================================================
RESET ROLE;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb; v jsonb; txt text;
BEGIN
  PERFORM pg_temp.confere(pg_temp.conta('public.review_comment_replies') = 0, 'o freela não pode ler review_comment_replies direto');
  PERFORM pg_temp.deve_negar($q$INSERT INTO public.review_comment_replies (comment_id, author_name, author_user_id, author_tipo, is_team, body)
    VALUES ('00000000-0000-4000-1000-0000000000a1', 'Freela Um', '00000000-0000-4000-b000-0000000000f1', 'freela', true, 'x')$q$,
    'o freela escrever direto na tabela');
  PERFORM pg_temp.nao_altera($q$UPDATE public.review_comment_replies SET body = 'x'$q$, 'o freela editar respostas');
  PERFORM pg_temp.nao_altera($q$DELETE FROM public.review_comment_replies$q$, 'o freela apagar respostas');
  PERFORM pg_temp.deve_negar($q$SELECT count(*) FROM public.plugin_video_uploads$q$, 'o freela ler plugin_video_uploads');

  -- Comentário da equipe, vídeo com acesso: pode.
  r := public.freela_responder_comentario('00000000-0000-4000-1000-0000000000a1', '  resposta do freela  ');
  PERFORM pg_temp.confere(r->>'body' = 'resposta do freela' AND r->>'author_tipo' = 'freela' AND (r->>'is_team')::boolean
    AND r->>'author_name' = 'Freela Um' AND r ? 'id' AND r ? 'created_at', 'resposta do freela: formato e dados');
  PERFORM pg_temp.confere((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r) k) = ARRAY['author_name','author_tipo','body','created_at','id','is_team'],
    'a função devolve exatamente os 6 campos combinados');

  -- Comentário do cliente sem ver_comentarios_cliente: barrado. Vídeo de outro projeto: barrado.
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_responder_comentario('00000000-0000-4000-1000-0000000000a2', 'x')$q$, 'responder comentário do cliente sem a flag');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_responder_comentario('00000000-0000-4000-1000-0000000000b1', 'x')$q$, 'responder em vídeo sem acesso');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_responder_comentario(gen_random_uuid(), 'x')$q$, 'responder comentário inexistente');

  -- Texto: vazio e gigante.
  BEGIN
    PERFORM public.freela_responder_comentario('00000000-0000-4000-1000-0000000000a1', '   ');
    RAISE EXCEPTION 'FALHOU: aceitou resposta vazia';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.freela_responder_comentario('00000000-0000-4000-1000-0000000000a1', repeat('x', 5001));
    RAISE EXCEPTION 'FALHOU: aceitou resposta gigante';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF;
  END;

  -- freela_get_review: 'respostas' em cada comentário, sem o comentário do cliente nem a resposta dele.
  v := public.freela_get_review('00000000-0000-4000-f000-00000000000a');
  txt := v::text;
  PERFORM pg_temp.confere(jsonb_array_length(v->'comentarios') = 1, 'sem a flag, só o comentário da equipe');
  PERFORM pg_temp.confere(v->'comentarios'->0 ? 'respostas' AND jsonb_array_length(v->'comentarios'->0->'respostas') = 2,
    'o comentário da equipe traz as 2 respostas (equipe e freela)');
  PERFORM pg_temp.confere(v->'comentarios'->0->'respostas'->0->>'body' = 'editada'
    AND v->'comentarios'->0->'respostas'->1->>'body' = 'resposta do freela', 'respostas em ordem de created_at');
  PERFORM pg_temp.confere(txt NOT LIKE '%comentario do cliente A%' AND txt NOT LIKE '%resposta da equipe ao comentario do cliente%',
    'o freela sem a flag não vê o comentário do cliente nem as respostas dele');
  PERFORM pg_temp.confere(v ?& ARRAY['video','pode_baixar','versoes','comentarios']
    AND v->'comentarios'->0 ?& ARRAY['id','author_name','author_tipo','timecode_ms','body','resolved','created_at','edited_at','review_annotations'],
    'freela_get_review mantém tudo o que já devolvia');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_get_review('00000000-0000-4000-f000-00000000000b')$q$, 'get_review do projeto B');
  RAISE NOTICE 'ok: freela responde pela função e lê as respostas só pela freela_get_review';
END $$;

-- Com ver_comentarios_cliente: agora responde o comentário do cliente e vê as respostas dele.
RESET ROLE;
UPDATE public.freela_acessos SET ver_comentarios_cliente = true
WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb; v jsonb;
BEGIN
  r := public.freela_responder_comentario('00000000-0000-4000-1000-0000000000a2', 'freela respondendo o cliente');
  PERFORM pg_temp.confere(r->>'author_tipo' = 'freela', 'com a flag, responde o comentário do cliente');
  v := public.freela_get_review('00000000-0000-4000-f000-00000000000a');
  PERFORM pg_temp.confere(jsonb_array_length(v->'comentarios') = 2, 'com a flag, vê os dois comentários');
  PERFORM pg_temp.confere(jsonb_array_length(v->'comentarios'->1->'respostas') = 2, 'o comentário do cliente traz as 2 respostas');
  RAISE NOTICE 'ok: flag do cliente libera a resposta';
END $$;

-- ============================================================================
-- FREELA 2 (sem acesso a nada): barrado
-- ============================================================================
RESET ROLE;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f2');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_responder_comentario('00000000-0000-4000-1000-0000000000a1', 'x')$q$, 'freela sem acesso responde');
  PERFORM pg_temp.confere(pg_temp.conta('public.review_comment_replies') = 0, 'freela sem acesso não lê respostas');
  RAISE NOTICE 'ok: freela sem acesso barrado';
END $$;

-- A equipe não usa a função do freela.
RESET ROLE;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000e1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_responder_comentario('00000000-0000-4000-1000-0000000000a1', 'x')$q$, 'equipe usa a função do freela');
  RAISE NOTICE 'ok: freela_responder_comentario é só do freela';
END $$;
RESET ROLE;

-- ============================================================================
-- CASCATA: apagar o comentário apaga as respostas
-- ============================================================================
DO $$
BEGIN
  PERFORM pg_temp.confere((SELECT count(*) FROM public.review_comment_replies WHERE comment_id = '00000000-0000-4000-1000-0000000000a2') = 2,
    'fixture: 2 respostas no comentário do cliente');
  DELETE FROM public.review_comments WHERE id = '00000000-0000-4000-1000-0000000000a2';
  PERFORM pg_temp.confere((SELECT count(*) FROM public.review_comment_replies WHERE comment_id = '00000000-0000-4000-1000-0000000000a2') = 0,
    'apagar o comentário deve apagar as respostas (ON DELETE CASCADE)');
  RAISE NOTICE 'ok: cascata';
END $$;

-- ============================================================================
-- ENVIO PELO PLUGIN: tabela fechada e nota gravada uma única vez
-- ============================================================================
DO $$
DECLARE
  s uuid; up uuid; c1 uuid; c2 uuid; n int;
BEGIN
  IF has_table_privilege('anon', 'public.plugin_video_uploads', 'SELECT') OR has_table_privilege('authenticated', 'public.plugin_video_uploads', 'SELECT')
     OR has_table_privilege('authenticated', 'public.plugin_video_uploads', 'INSERT') OR has_table_privilege('authenticated', 'public.plugin_video_uploads', 'UPDATE') THEN
    RAISE EXCEPTION 'FALHOU: anon/authenticated com acesso a plugin_video_uploads';
  END IF;
  IF has_table_privilege('anon', 'public.review_comment_replies', 'SELECT') OR has_table_privilege('anon', 'public.review_comment_replies', 'INSERT') THEN
    RAISE EXCEPTION 'FALHOU: anon com acesso a review_comment_replies';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plugin_video_uploads') THEN
    RAISE EXCEPTION 'FALHOU: plugin_video_uploads não pode ter policy';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.plugin_video_uploads'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.review_comment_replies'::regclass) THEN
    RAISE EXCEPTION 'FALHOU: RLS precisa estar ligado nas duas tabelas novas';
  END IF;
  IF has_function_privilege('anon', 'public.plugin_upload_gravar_nota(uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.plugin_upload_gravar_nota(uuid,uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.plugin_upload_gravar_nota(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALHOU: plugin_upload_gravar_nota só pode ser do service_role';
  END IF;
  IF has_function_privilege('anon', 'public.freela_responder_comentario(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.freela_responder_comentario(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALHOU: freela_responder_comentario: anon não, authenticated sim';
  END IF;

  INSERT INTO public.plugin_sessions (token_hash, user_kind, app_user_id, expires_at)
  VALUES (repeat('d', 64), 'freela', '00000000-0000-4000-b000-0000000000f1', now() + interval '1 day') RETURNING id INTO s;

  INSERT INTO public.plugin_video_uploads
    (plugin_session_id, app_user_id, source_version_id, project_id, task_id, file_name_final, mime_type, size_bytes, upload_url, nota, user_kind)
  VALUES (s, '00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-f000-00000000000a', '00000000-0000-4000-d000-00000000000a',
          '00000000-0000-4000-e000-00000000000a', 'filme-a_v02.mp4', 'video/mp4', 1234, 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fake', 'nota do envio', 'freela')
  RETURNING id INTO up;

  -- A nota é inválida se passar de 2000 caracteres; o tamanho precisa ser positivo.
  BEGIN
    UPDATE public.plugin_video_uploads SET nota = repeat('n', 2001) WHERE id = up;
    RAISE EXCEPTION 'FALHOU: aceitou nota com mais de 2000 caracteres';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.plugin_video_uploads SET size_bytes = 0 WHERE id = up;
    RAISE EXCEPTION 'FALHOU: aceitou tamanho zero';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Versão registrada (simula o drive-watch): o gatilho autolink define grupo e número.
  -- Primeira chamada grava; a segunda (e a terceira, com outro texto) não duplica.
  c1 := public.plugin_upload_gravar_nota(up, '00000000-0000-4000-f000-00000000000a', NULL);
  c2 := public.plugin_upload_gravar_nota(up, '00000000-0000-4000-f000-00000000000a', 'outro texto');
  IF c1 IS NULL OR c2 IS NOT NULL THEN RAISE EXCEPTION 'FALHOU: a nota deve ser gravada uma única vez (% / %)', c1, c2; END IF;
  SELECT count(*) INTO n FROM public.review_comments
    WHERE video_version_id = '00000000-0000-4000-f000-00000000000a' AND body = 'nota do envio'
      AND timecode_ms = 0 AND is_team AND author_tipo = 'freela' AND author_name = 'Freela Um'
      AND author_user_id = '00000000-0000-4000-b000-0000000000f1';
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: comentário da nota com campos errados ou duplicado (%)', n; END IF;
  IF (SELECT nota_gravada_at IS NULL OR version_id IS DISTINCT FROM '00000000-0000-4000-f000-00000000000a'::uuid
        FROM public.plugin_video_uploads WHERE id = up) THEN
    RAISE EXCEPTION 'FALHOU: nota_gravada_at e version_id precisam ficar marcados';
  END IF;

  -- Sem nota: nada é criado. Versão de outro projeto: recusada.
  UPDATE public.plugin_video_uploads SET nota = NULL, nota_gravada_at = NULL WHERE id = up;
  IF public.plugin_upload_gravar_nota(up, '00000000-0000-4000-f000-00000000000a', NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'FALHOU: criou comentário sem nota';
  END IF;
  IF public.plugin_upload_gravar_nota(up, '00000000-0000-4000-f000-00000000000b', 'x') IS NOT NULL THEN
    RAISE EXCEPTION 'FALHOU: gravou nota em versão de outro projeto';
  END IF;

  -- A sessão apagada leva o envio junto (e o usuário apagado também).
  DELETE FROM public.plugin_sessions WHERE id = s;
  IF EXISTS (SELECT 1 FROM public.plugin_video_uploads WHERE id = up) THEN
    RAISE EXCEPTION 'FALHOU: apagar a sessão deveria apagar o envio';
  END IF;
  RAISE NOTICE 'ok: plugin_video_uploads fechada, nota uma única vez';
END $$;

SELECT 'OK: plugin_v2' AS resultado;
ROLLBACK;
