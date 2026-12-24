-- supabase/tests/test_freela_rls.sql
-- Teste de segurança do Acesso Freela.
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum.
-- Pré-requisito: 2026121000_freela_enum.sql, 2026121001_freela_rls_fundacao.sql e
-- 2026121002_freela_ajustes_portal.sql e 2026121501_freela_resolver_links.sql aplicadas
-- (e 2026121900_fornecedores_pessoa_empresa.sql, pelo cadastro público do visitante).
-- Aprovação de orçamento: também 2026122400_aprovacao_publica_por_token.sql e
-- 2026122401_revoga_aprovacao_orcamento_anon.sql (as duas).
-- Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_freela_rls.sql
-- (ou colar no SQL Editor). Qualquer problema interrompe com "FALHOU: ...".
-- No psql, o fim com sucesso mostra "TODOS OS TESTES PASSARAM"; no SQL Editor, terminar sem erro é passar.

BEGIN;

-- ============================================================================
-- FERRAMENTAS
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

-- A aprovação pelo link público recusa com mensagem própria (proposta fora de negociação).
CREATE FUNCTION pg_temp.deve_recusar(p_sql text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM LIKE '%não está mais disponível para aprovação%' THEN RETURN; END IF;
      RAISE EXCEPTION 'FALHOU: % (erro inesperado % %)', p_rotulo, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FALHOU: % (deveria ser recusado e passou)', p_rotulo;
END $$;

-- Monta a chamada de uma função com todos os argumentos nulos (a checagem vem antes de usá-los).
CREATE FUNCTION pg_temp.chamada_vazia(p_nome text) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.%I(%s)', p.proname,
           COALESCE((SELECT string_agg('NULL::' || format_type(a.tipo, NULL), ', ' ORDER BY a.n)
                     FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY AS a(tipo, n)), ''))
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_nome;
$$;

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
-- Logins: f1 = freela, f2 = outro freela, e1 = equipe (time), d1 = produção, c1 = cliente do portal
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-a000-0000000000f1', 'freela1@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000f2', 'freela2@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000e1', 'time@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000d1', 'producao@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000c1', 'cliente@teste.invalid');

-- O cliente do portal (c1) fica logado mas não tem cadastro em app_users, de propósito.
INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-a000-0000000000f1', 'Freela Um', 'freela1@teste.invalid', 'freela', 'ativo'),
  ('00000000-0000-4000-b000-0000000000f2', '00000000-0000-4000-a000-0000000000f2', 'Freela Dois', 'freela2@teste.invalid', 'freela', 'ativo'),
  ('00000000-0000-4000-b000-0000000000e1', '00000000-0000-4000-a000-0000000000e1', 'Pessoa Time', 'time@teste.invalid', 'time', 'ativo'),
  ('00000000-0000-4000-b000-0000000000d1', '00000000-0000-4000-a000-0000000000d1', 'Pessoa Producao', 'producao@teste.invalid', 'producao', 'ativo');

INSERT INTO public.clients (id, name) VALUES
  ('00000000-0000-4000-c000-00000000000a', 'Cliente Teste A'),
  ('00000000-0000-4000-c000-00000000000b', 'Cliente Teste B');
INSERT INTO public.client_contacts (client_id, name) VALUES ('00000000-0000-4000-c000-00000000000a', 'Contato');
INSERT INTO public.client_portals (client_id, token) VALUES ('00000000-0000-4000-c000-00000000000a', 'teste-freela-portal');

INSERT INTO public.budgets (id, code, project_name, category, client_id) VALUES
  ('00000000-0000-4000-9000-00000000000a', 'TESTE-FREELA-A', 'Orçamento A', 'filme', '00000000-0000-4000-c000-00000000000a'),
  ('00000000-0000-4000-9000-00000000000b', 'TESTE-FREELA-B', 'Orçamento B', 'filme', '00000000-0000-4000-c000-00000000000b');
INSERT INTO public.budget_versions (id, budget_id) VALUES
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-9000-00000000000a');
INSERT INTO public.budget_items (version_id, item_group, name) VALUES
  ('00000000-0000-4000-8000-00000000000a', 'equipe', 'Item');

INSERT INTO public.projects (id, name, client_id, budget_id, production_value, status) VALUES
  ('00000000-0000-4000-d000-00000000000a', 'Projeto Teste A', '00000000-0000-4000-c000-00000000000a', '00000000-0000-4000-9000-00000000000a', 12345, 'ativo'),
  ('00000000-0000-4000-d000-00000000000b', 'Projeto Teste B', '00000000-0000-4000-c000-00000000000b', '00000000-0000-4000-9000-00000000000b', 54321, 'ativo');

-- A tem duas tarefas (a segunda serve para testar o acesso por tarefa).
INSERT INTO public.project_tasks (id, project_id, titulo) VALUES
  ('00000000-0000-4000-e000-00000000000a', '00000000-0000-4000-d000-00000000000a', 'Tarefa A1'),
  ('00000000-0000-4000-e000-0000000000a2', '00000000-0000-4000-d000-00000000000a', 'Tarefa A2'),
  ('00000000-0000-4000-e000-00000000000b', '00000000-0000-4000-d000-00000000000b', 'Tarefa B1');

INSERT INTO public.video_versions (id, project_id, task_id, versao, file_name, drive_file_id, status) VALUES
  ('00000000-0000-4000-f000-00000000000a', '00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-e000-00000000000a', 1, 'video-a1.mp4', 'drive-teste-a1', 'EM_REVISAO_CLIENTE'),
  ('00000000-0000-4000-f000-0000000000a2', '00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-e000-0000000000a2', 1, 'video-a2.mp4', 'drive-teste-a2', 'EM_REVISAO_CLIENTE'),
  ('00000000-0000-4000-f000-00000000000b', '00000000-0000-4000-d000-00000000000b', '00000000-0000-4000-e000-00000000000b', 1, 'video-b1.mp4', 'drive-teste-b1', 'EM_REVISAO_CLIENTE');

INSERT INTO public.review_comments (id, video_version_id, author_name, is_team, timecode_ms, body) VALUES
  ('00000000-0000-4000-1000-0000000000a1', '00000000-0000-4000-f000-00000000000a', 'Equipe', true, 0, 'comentario da equipe A'),
  ('00000000-0000-4000-1000-0000000000a2', '00000000-0000-4000-f000-00000000000a', 'Cliente', false, 0, 'comentario do cliente A'),
  ('00000000-0000-4000-1000-0000000000b1', '00000000-0000-4000-f000-00000000000b', 'Equipe', true, 0, 'comentario da equipe B'),
  ('00000000-0000-4000-1000-0000000000b2', '00000000-0000-4000-f000-00000000000b', 'Cliente', false, 0, 'comentario do cliente B');

INSERT INTO public.review_links (video_version_id, group_id, token, active)
  SELECT id, group_id, 'teste-freela-review-a', true
  FROM public.video_versions WHERE id = '00000000-0000-4000-f000-00000000000a';

INSERT INTO public.project_diarias (project_id, nome, data) VALUES ('00000000-0000-4000-d000-00000000000a', 'Diária A', CURRENT_DATE);
INSERT INTO public.project_brutos (project_id, nome, url, drive_folder_id) VALUES
  ('00000000-0000-4000-d000-00000000000a', 'Bruto A', 'https://drive.google.com/drive/folders/teste-freela-1', 'teste-freela-pasta-1');
INSERT INTO public.ordens_do_dia (codigo, titulo, project_id, nota_cliente) VALUES
  ('TESTE-OD', 'OD A', '00000000-0000-4000-d000-00000000000a', 'nota interna do cliente');

INSERT INTO public.task_comments (task_id, user_id, content) VALUES
  ('00000000-0000-4000-e000-00000000000a', '00000000-0000-4000-b000-0000000000e1', 'comentário de tarefa');
INSERT INTO public.notifications (user_id, event_type, category, title) VALUES
  ('00000000-0000-4000-b000-0000000000e1', 'teste', 'sistema', 'Aviso da equipe');

INSERT INTO public.fornecedores (nome) VALUES ('Fornecedor Teste');
INSERT INTO public.nota_requests (fornecedor_id, descricao, data_servico, enviar_em, pagar_em)
  SELECT id, 'Nota', CURRENT_DATE, CURRENT_DATE, CURRENT_DATE FROM public.fornecedores WHERE nome = 'Fornecedor Teste';
INSERT INTO public.fixed_costs (name) VALUES ('Custo fixo teste');
INSERT INTO public.access_credentials DEFAULT VALUES;
INSERT INTO public.team_members (full_name) VALUES ('Membro Teste');
INSERT INTO public.wiki_spaces (id, name) VALUES ('00000000-0000-4000-7000-000000000001', 'Espaço teste');
INSERT INTO public.wiki_pages (space_id) VALUES ('00000000-0000-4000-7000-000000000001');

INSERT INTO public.categorias (id, nome) VALUES ('00000000-0000-4000-6000-000000000001', 'TESTE FREELA CATEGORIA');
INSERT INTO public.tipos_servico (id, categoria_id, nome) VALUES
  ('00000000-0000-4000-6000-000000000002', '00000000-0000-4000-6000-000000000001', 'TESTE FREELA TIPO');
INSERT INTO public.projetos_financeiro (cliente_id, project_id, nf_percent) VALUES
  ('00000000-0000-4000-c000-00000000000a', '00000000-0000-4000-d000-00000000000a', 0.1);
INSERT INTO public.lancamentos_financeiros (tipo, valor, data, descricao, cliente_id, categoria_id, tipo_servico_id) VALUES
  ('entrada', 100, CURRENT_DATE, 'teste', '00000000-0000-4000-c000-00000000000a',
   '00000000-0000-4000-6000-000000000001', '00000000-0000-4000-6000-000000000002');

-- O freela 1 vê só os vídeos do projeto A (sem comentários do cliente). O freela 2 tem o projeto B.
INSERT INTO public.freela_acessos (app_user_id, project_id, ver_videos) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000a', true),
  ('00000000-0000-4000-b000-0000000000f2', '00000000-0000-4000-d000-00000000000b', true);

-- A própria tabela de acessos recusa dados incoerentes.
DO $$
BEGIN
  BEGIN
    INSERT INTO public.freela_acessos (app_user_id, project_id)
    VALUES ('00000000-0000-4000-b000-0000000000e1', '00000000-0000-4000-d000-00000000000a');
    RAISE EXCEPTION 'FALHOU: aceitou acesso freela para usuário que não é freela';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.freela_acessos (app_user_id, project_id, task_id)
    VALUES ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-e000-00000000000b');
    RAISE EXCEPTION 'FALHOU: aceitou tarefa de outro projeto';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.freela_acessos (app_user_id, project_id)
    VALUES ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000a');
    RAISE EXCEPTION 'FALHOU: aceitou acesso duplicado ao projeto inteiro';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  -- Se algum destes zeros aparecer, os testes de "não enxerga nada" não provariam coisa alguma.
  PERFORM pg_temp.confere(pg_temp.conta(t) > 0, 'fixture sem linha em ' || t)
  FROM unnest(ARRAY['budgets','budget_versions','budget_items','clients','client_contacts','client_portals',
    'fornecedores','fixed_costs','nota_requests','projects','project_tasks','project_diarias','project_brutos',
    'ordens_do_dia','video_versions','review_links','review_comments','vw_rentabilidade','vw_resumo_mensal',
    'access_credentials','team_members','wiki_pages','app_users','freela_acessos']) AS t;
  RAISE NOTICE 'ok: dados de teste criados';
END $$;

-- ============================================================================
-- FREELA: não enxerga nem escreve nada direto
-- ============================================================================
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;

DO $$
DECLARE t text; r record; n bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY['budgets','budget_versions','budget_items','clients','client_contacts','client_portals',
    'fornecedores','fixed_costs','nota_requests','projects','project_tasks','project_diarias','project_brutos',
    'ordens_do_dia','video_versions','review_links','review_comments','vw_rentabilidade','vw_resumo_mensal',
    'access_credentials','team_members','wiki_pages']
  LOOP
    PERFORM pg_temp.confere(pg_temp.conta(t) = 0, 'freela enxerga linhas em ' || t);
  END LOOP;

  PERFORM pg_temp.confere((SELECT count(*) = 1 AND bool_and(auth_user_id = auth.uid()) FROM public.app_users),
    'freela deve ver só a própria linha de app_users');
  PERFORM pg_temp.confere((SELECT count(*) = 1 AND bool_and(app_user_id = public.current_app_user_id()) FROM public.freela_acessos),
    'freela deve ver só os próprios acessos');

  -- Varredura: nenhuma outra tabela ou view de public pode devolver linha.
  FOR r IN
    SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p')
      AND c.relname NOT IN ('app_users', 'freela_acessos')
      AND has_table_privilege('authenticated', c.oid, 'SELECT')
  LOOP
    n := pg_temp.conta(format('public.%I', r.relname));
    PERFORM pg_temp.confere(n = 0, format('freela enxerga %s linha(s) em %s', n, r.relname));
  END LOOP;
  RAISE NOTICE 'ok: freela não lê nenhuma tabela ou view';
END $$;

DO $$
DECLARE
  eu  constant text := quote_literal('00000000-0000-4000-b000-0000000000f1');
BEGIN
  PERFORM pg_temp.deve_negar($q$INSERT INTO public.projects (name) VALUES ('x')$q$, 'INSERT em projects');
  PERFORM pg_temp.nao_altera($q$UPDATE public.projects SET name = 'x'$q$, 'UPDATE em projects');
  PERFORM pg_temp.deve_negar(format($q$INSERT INTO public.review_comments (video_version_id, author_name, is_team, author_user_id, timecode_ms, body)
    VALUES ('00000000-0000-4000-f000-00000000000a', 'x', true, %s, 0, 'x')$q$, eu), 'INSERT em review_comments (equipe)');
  PERFORM pg_temp.deve_negar($q$INSERT INTO public.review_comments (video_version_id, author_name, is_team, timecode_ms, body)
    VALUES ('00000000-0000-4000-f000-00000000000a', 'x', false, 0, 'x')$q$, 'INSERT em review_comments (cliente)');
  PERFORM pg_temp.nao_altera($q$UPDATE public.review_comments SET body = 'x'$q$, 'UPDATE em review_comments');
  PERFORM pg_temp.deve_negar(format($q$INSERT INTO public.task_comments (task_id, user_id, content)
    VALUES ('00000000-0000-4000-e000-00000000000a', %s, 'x')$q$, eu), 'INSERT em task_comments');
  PERFORM pg_temp.nao_altera($q$UPDATE public.task_comments SET content = 'x'$q$, 'UPDATE em task_comments');
  PERFORM pg_temp.deve_negar(format($q$INSERT INTO public.notifications (user_id, event_type, category, title)
    VALUES (%s, 'x', 'sistema', 'x')$q$, quote_literal('00000000-0000-4000-b000-0000000000e1')), 'INSERT em notifications');
  PERFORM pg_temp.nao_altera($q$UPDATE public.notifications SET title = 'x'$q$, 'UPDATE em notifications');
  PERFORM pg_temp.deve_negar($q$INSERT INTO public.video_versions (project_id, versao, file_name, drive_file_id)
    VALUES ('00000000-0000-4000-d000-00000000000a', 9, 'x', 'x')$q$, 'INSERT em video_versions');
  PERFORM pg_temp.nao_altera($q$UPDATE public.video_versions SET file_name = 'x'$q$, 'UPDATE em video_versions');
  PERFORM pg_temp.deve_negar(format($q$INSERT INTO public.reimbursements (requester_id, description, amount, expense_date, payment_method)
    VALUES (%s, 'x', 1, CURRENT_DATE, (enum_range(NULL::public.payment_method))[1])$q$, eu), 'pedir reembolso');
  PERFORM pg_temp.deve_negar($q$INSERT INTO public.team_members (full_name, app_user_id)
    VALUES ('x', public.current_app_user_id())$q$, 'criar ficha de RH');
  PERFORM pg_temp.deve_negar(format($q$INSERT INTO public.freela_acessos (app_user_id, project_id, ver_videos)
    VALUES (%s, '00000000-0000-4000-d000-00000000000b', true)$q$, eu), 'dar acesso a si mesmo');
  PERFORM pg_temp.nao_altera($q$UPDATE public.freela_acessos SET pode_baixar = true, ver_comentarios_cliente = true$q$, 'ampliar o próprio acesso');
  PERFORM pg_temp.nao_altera($q$DELETE FROM public.freela_acessos$q$, 'apagar acessos');

  PERFORM pg_temp.deve_negar($q$UPDATE public.app_users SET role = 'admin' WHERE auth_user_id = auth.uid()$q$, 'virar admin');
  PERFORM pg_temp.deve_negar($q$UPDATE public.app_users SET custom_permissions = '{"financeiro_admin": true}' WHERE auth_user_id = auth.uid()$q$, 'dar permissão a si mesmo');
  PERFORM pg_temp.deve_negar($q$UPDATE public.app_users SET fornecedor_id = gen_random_uuid() WHERE auth_user_id = auth.uid()$q$, 'trocar o próprio vínculo de fornecedor');
  PERFORM pg_temp.deve_negar($q$UPDATE public.app_users SET revisor_fixo = true WHERE auth_user_id = auth.uid()$q$, 'virar revisor fixo');
  UPDATE public.app_users SET phone = '000' WHERE auth_user_id = auth.uid();
  PERFORM pg_temp.confere(FOUND, 'freela deve conseguir editar o próprio telefone');
  RAISE NOTICE 'ok: freela não escreve direto em nada que não seja o próprio perfil';
END $$;

-- ============================================================================
-- FREELA: funções internas, de link público e de cron são negadas
-- ============================================================================
DO $$
DECLARE f text;
BEGIN
  PERFORM pg_temp.deve_negar($q$SELECT public.definir_parcelamento('00000000-0000-4000-9000-00000000000a', 'a_vista')$q$, 'definir_parcelamento');
  PERFORM pg_temp.deve_negar($q$SELECT public.review_marcar_resolvido('00000000-0000-4000-1000-0000000000a1', true)$q$, 'review_marcar_resolvido');
  PERFORM pg_temp.deve_negar($q$SELECT public.aceitar_pedido_diaria(gen_random_uuid())$q$, 'aceitar_pedido_diaria');
  PERFORM pg_temp.deve_negar($q$SELECT * FROM public.birthdays_today()$q$, 'birthdays_today');
  PERFORM pg_temp.deve_negar($q$SELECT public.get_public_review('teste-freela-review-a')$q$, 'get_public_review');
  PERFORM pg_temp.deve_negar($q$SELECT public.aprovar_orcamento('00000000-0000-4000-9000-00000000000a')$q$, 'aprovar_orcamento');

  FOREACH f IN ARRAY ARRAY[
    -- (A) só equipe
    'adicionar_parcela_fee_mensal','definir_fee_mensal','definir_parcelamento','sincronizar_status_tarefa',
    'birthdays_today','birthdays_in_month','aceitar_pedido_diaria','review_marcar_resolvido','review_decide_interna',
    -- (B) visitante, triggers e cron
    'aprovar_orcamento','insert_budget_approval','aprovar_orcamento_publico','insert_budget_approval_publico',
    '_aprovar_orcamento_interno','_insert_budget_approval_interno','_proposta_aberta_por_token','create_notification','automacao_ativa','automacao_config',
    'fn_sync_cobranca_diaria',
    -- (C) só cron/service_role
    'check_task_deadlines','gerar_payables_custos_fixos','notify_client_comments','notify_prazo_amanha',
    'retry_pending_transcode','backfill_revisores_fixos','confirm_user_email',
    -- (D) link público
    'get_public_review','review_identify','review_add_comment','review_update_comment','review_delete_comment',
    'review_decide','get_client_portal_v2','portal_agenda','portal_capas','portal_pedir_diaria',
    'portal_cancelar_pedido','portal_pode_entrar','portal_visao_projetos','get_public_budget_by_token',
    'get_welcome_doc','get_boas_vindas_lumos','marcar_item_boas_vindas','get_nota_request','submit_nota',
    'nota_token_aberto','get_portfolio_video_publico','get_portfolio_selecao_publica'
  ]
  LOOP
    PERFORM pg_temp.deve_negar(pg_temp.chamada_vazia(f), 'freela executou ' || f);
  END LOOP;

  PERFORM public.track_presence();  -- não pode dar erro (o app chama sozinho)
  RAISE NOTICE 'ok: freela não executa funções internas, de link público nem de cron';
END $$;

-- ============================================================================
-- FREELA: as funções dele, no projeto A
-- ============================================================================
DO $$
DECLARE v jsonb; novo uuid; txt text;
BEGIN
  v := public.freela_meus_projetos();
  PERFORM pg_temp.confere(jsonb_array_length(v) = 1 AND v->0->>'id' = '00000000-0000-4000-d000-00000000000a',
    'freela_meus_projetos deve devolver só o projeto A');
  PERFORM pg_temp.confere(
    (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v->0) k) = ARRAY['client_name','code','id','marca','name',
      'pode_baixar','qtd_tarefas','qtd_videos','status','task_ids','ver_brutos','ver_comentarios_cliente','ver_diarias',
      'ver_ordem_do_dia','ver_tarefas','ver_videos'],
    'freela_meus_projetos devolveu chaves diferentes das combinadas (production_value/budget_id não podem sair)');

  v := public.freela_projeto_detalhe('00000000-0000-4000-d000-00000000000a');
  PERFORM pg_temp.confere((SELECT array_agg(k) FROM jsonb_object_keys(v) k) = ARRAY['videos'],
    'com só ver_videos, o detalhe deve trazer apenas o bloco videos');
  PERFORM pg_temp.confere(jsonb_array_length(v->'videos') = 2, 'projeto A tem 2 vídeos');

  v := public.freela_get_review('00000000-0000-4000-f000-00000000000a');
  txt := v::text;
  PERFORM pg_temp.confere(txt LIKE '%comentario da equipe A%', 'freela_get_review deve trazer o comentário da equipe');
  PERFORM pg_temp.confere(txt NOT LIKE '%comentario do cliente A%', 'freela_get_review não pode trazer o comentário do cliente');
  PERFORM pg_temp.confere(txt NOT LIKE '%drive-teste-a1%' AND NOT (v->'video') ? 'drive_file_id',
    'sem pode_baixar não pode sair o arquivo do Drive');
  PERFORM pg_temp.confere(txt NOT LIKE '%teste-freela-review-a%', 'o token do link de revisão não pode sair');

  novo := public.freela_add_comment('00000000-0000-4000-f000-00000000000a', 1500, 'comentario do freela',
                                    '[{"type":"draw","data":{"x":1}}]');
  PERFORM set_config('teste.comentario_freela', novo::text, true);
  v := public.freela_get_review('00000000-0000-4000-f000-00000000000a');
  PERFORM pg_temp.confere(v::text LIKE '%comentario do freela%', 'o comentário novo deve aparecer');

  BEGIN
    PERFORM public.freela_add_comment('00000000-0000-4000-f000-00000000000a', 0, '   ');
    RAISE EXCEPTION 'FALHOU: aceitou comentário vazio';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.freela_add_comment('00000000-0000-4000-f000-00000000000a', 0, repeat('x', 5001));
    RAISE EXCEPTION 'FALHOU: aceitou comentário gigante';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF;
  END;

  PERFORM public.freela_marcar_resolvido('00000000-0000-4000-1000-0000000000a1', true);
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_marcar_resolvido('00000000-0000-4000-1000-0000000000a2', true)$q$,
    'resolver comentário do cliente sem ver_comentarios_cliente');

  -- Nem no próprio comentário ele mexe por fora das funções.
  PERFORM pg_temp.nao_altera(format($q$UPDATE public.review_comments SET is_team = false WHERE id = %L$q$, novo), 'editar o próprio comentário direto');
  PERFORM pg_temp.nao_altera($q$UPDATE public.review_comments SET is_team = false$q$, 'editar comentários sem filtro');
  PERFORM pg_temp.nao_altera($q$DELETE FROM public.review_comments$q$, 'apagar comentários direto');
  RAISE NOTICE 'ok: funções do freela no projeto A';
END $$;

RESET ROLE;
DO $$
BEGIN
  PERFORM pg_temp.confere(
    (SELECT is_team AND author_tipo = 'freela' AND author_name = 'Freela Um'
            AND author_user_id = '00000000-0000-4000-b000-0000000000f1'
     FROM public.review_comments WHERE id = current_setting('teste.comentario_freela')::uuid),
    'comentário do freela deve ser gravado com is_team = true e author_tipo = freela');
  PERFORM pg_temp.confere(
    (SELECT count(*) = 1 FROM public.review_annotations WHERE comment_id = current_setting('teste.comentario_freela')::uuid),
    'a anotação do freela deve ser gravada');
  PERFORM pg_temp.confere(
    (SELECT resolved FROM public.review_comments WHERE id = '00000000-0000-4000-1000-0000000000a1'),
    'freela_marcar_resolvido deve resolver o comentário da equipe');
  PERFORM pg_temp.confere(
    (SELECT NOT resolved FROM public.review_comments WHERE id = '00000000-0000-4000-1000-0000000000a2'),
    'o comentário do cliente não pode ter mudado');
  PERFORM pg_temp.confere(
    (SELECT bool_and(author_tipo = CASE WHEN is_team THEN author_tipo ELSE 'cliente' END) FROM public.review_comments),
    'todo comentário de cliente deve estar marcado como cliente');
  RAISE NOTICE 'ok: gravação do comentário do freela';
END $$;

-- ============================================================================
-- FREELA: projeto B (sem acesso)
-- ============================================================================
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_projeto_detalhe('00000000-0000-4000-d000-00000000000b')$q$, 'detalhe do projeto B');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_get_review('00000000-0000-4000-f000-00000000000b')$q$, 'vídeo do projeto B');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_add_comment('00000000-0000-4000-f000-00000000000b', 0, 'x')$q$, 'comentar no projeto B');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_marcar_resolvido('00000000-0000-4000-1000-0000000000b1', true)$q$, 'resolver no projeto B');
  PERFORM pg_temp.confere(NOT EXISTS (SELECT 1 FROM public.freela_acesso_para('00000000-0000-4000-d000-00000000000b', NULL)),
    'freela_acesso_para não pode devolver nada do projeto B');
  RAISE NOTICE 'ok: projeto B fechado';
END $$;

-- ============================================================================
-- FREELA: todas as flags ligadas no projeto A
-- ============================================================================
RESET ROLE;
UPDATE public.freela_acessos SET ver_comentarios_cliente = true, ver_tarefas = true, ver_diarias = true,
  ver_brutos = true, ver_ordem_do_dia = true, pode_baixar = true
WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
DO $$
DECLARE v jsonb; txt text;
BEGIN
  v := public.freela_projeto_detalhe('00000000-0000-4000-d000-00000000000a');
  txt := v::text;
  PERFORM pg_temp.confere(v ?& ARRAY['tarefas','videos','diarias','brutos','ordens_do_dia'], 'com tudo ligado, os 5 blocos');
  PERFORM pg_temp.confere(jsonb_array_length(v->'tarefas') = 2 AND jsonb_array_length(v->'diarias') = 1
    AND jsonb_array_length(v->'brutos') = 1 AND jsonb_array_length(v->'ordens_do_dia') = 1, 'conteúdo dos blocos');
  PERFORM pg_temp.confere(txt !~ '(production_value|budget_id|google_event_id|nota_cliente|aprovacao|drive_folder_id|token|12345)',
    'o detalhe não pode trazer campo sensível');

  v := public.freela_get_review('00000000-0000-4000-f000-00000000000a');
  PERFORM pg_temp.confere(v::text LIKE '%comentario do cliente A%', 'com a flag, vê o comentário do cliente');
  PERFORM pg_temp.confere(v->'video'->>'drive_file_id' = 'drive-teste-a1', 'com pode_baixar, recebe o arquivo');
  PERFORM public.freela_marcar_resolvido('00000000-0000-4000-1000-0000000000a2', true);
  RAISE NOTICE 'ok: todas as flags';
END $$;

-- ============================================================================
-- FREELA: acesso só a uma tarefa
-- ============================================================================
RESET ROLE;
UPDATE public.freela_acessos SET task_id = '00000000-0000-4000-e000-00000000000a'
WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
DO $$
DECLARE v jsonb;
BEGIN
  v := public.freela_projeto_detalhe('00000000-0000-4000-d000-00000000000a');
  PERFORM pg_temp.confere(jsonb_array_length(v->'tarefas') = 1 AND v->'tarefas'->0->>'titulo' = 'Tarefa A1', 'só a tarefa liberada');
  PERFORM pg_temp.confere(jsonb_array_length(v->'videos') = 1 AND v->'videos'->0->>'file_name' = 'video-a1.mp4', 'só o vídeo da tarefa');
  PERFORM pg_temp.confere(NOT (v ?| ARRAY['diarias','brutos','ordens_do_dia']), 'acesso por tarefa não traz diárias, brutos nem OD');
  PERFORM public.freela_get_review('00000000-0000-4000-f000-00000000000a');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_get_review('00000000-0000-4000-f000-0000000000a2')$q$, 'vídeo de outra tarefa');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_add_comment('00000000-0000-4000-f000-0000000000a2', 0, 'x')$q$, 'comentar em outra tarefa');
  RAISE NOTICE 'ok: acesso por tarefa';
END $$;

-- ============================================================================
-- FREELA: acesso desligado, vencido e usuário inativo
-- ============================================================================
RESET ROLE;
UPDATE public.freela_acessos SET task_id = NULL, ativo = false WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';

CREATE FUNCTION pg_temp.tudo_fechado(p_caso text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.confere(public.freela_meus_projetos() = '[]'::jsonb, p_caso || ': meus_projetos deve vir vazio');
  PERFORM pg_temp.confere((SELECT count(*) = 0 FROM public.freela_acessos), p_caso || ': não deve ver a linha de acesso');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_projeto_detalhe('00000000-0000-4000-d000-00000000000a')$q$, p_caso || ': detalhe');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_get_review('00000000-0000-4000-f000-00000000000a')$q$, p_caso || ': vídeo');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_add_comment('00000000-0000-4000-f000-00000000000a', 0, 'x')$q$, p_caso || ': comentar');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_marcar_resolvido('00000000-0000-4000-1000-0000000000a1', false)$q$, p_caso || ': resolver');
END $$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.tudo_fechado('ativo = false');
RESET ROLE;
UPDATE public.freela_acessos SET ativo = true, valido_ate = now() - interval '1 day'
WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
SELECT pg_temp.tudo_fechado('acesso vencido');

RESET ROLE;
UPDATE public.freela_acessos SET valido_ate = NULL WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
UPDATE public.app_users SET status = 'inativo' WHERE id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_meus_projetos()$q$, 'freela inativo: meus_projetos');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_get_review('00000000-0000-4000-f000-00000000000a')$q$, 'freela inativo: vídeo');
  PERFORM pg_temp.deve_negar($q$SELECT public.aprovar_orcamento('00000000-0000-4000-9000-00000000000a')$q$, 'freela inativo: aprovar orçamento');
  PERFORM pg_temp.confere(pg_temp.conta('projects') = 0, 'freela inativo não lê projetos');
  RAISE NOTICE 'ok: acesso desligado, vencido e usuário inativo';
END $$;

-- ============================================================================
-- EQUIPE: nada pode ter sido perdido
-- ============================================================================
RESET ROLE;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000e1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.conta('projects') >= 2, 'time deve ler projects');
  PERFORM pg_temp.confere(pg_temp.conta('project_tasks') >= 3, 'time deve ler project_tasks');
  PERFORM pg_temp.confere(pg_temp.conta('video_versions') >= 3, 'time deve ler video_versions');
  PERFORM pg_temp.confere(pg_temp.conta('review_comments') >= 5, 'time deve ler review_comments');
  PERFORM pg_temp.confere(pg_temp.conta('budgets') >= 2, 'time deve ler budgets');
  PERFORM pg_temp.confere(pg_temp.conta('clients') >= 2, 'time deve ler clients');
  PERFORM pg_temp.confere(pg_temp.conta('fornecedores') >= 1, 'time deve ler fornecedores');
  PERFORM pg_temp.confere(pg_temp.conta('app_users') >= 4, 'time deve ver os colegas');
  PERFORM pg_temp.confere(pg_temp.conta('freela_acessos') >= 2, 'time deve ver os acessos dos freelas');

  INSERT INTO public.review_comments (video_version_id, author_name, author_user_id, is_team, timecode_ms, body)
  VALUES ('00000000-0000-4000-f000-00000000000a', 'Pessoa Time', public.current_app_user_id(), true, 0, 'novo da equipe');
  UPDATE public.review_comments SET body = 'novo da equipe (editado)' WHERE body = 'novo da equipe';
  PERFORM pg_temp.confere(FOUND, 'time deve editar o próprio comentário de vídeo');
  INSERT INTO public.task_comments (task_id, user_id, content)
  VALUES ('00000000-0000-4000-e000-00000000000a', public.current_app_user_id(), 'novo');
  INSERT INTO public.notifications (user_id, event_type, category, title)
  VALUES ('00000000-0000-4000-b000-0000000000d1', 'teste', 'sistema', 'x');
  UPDATE public.projects SET name = name WHERE id = '00000000-0000-4000-d000-00000000000a';
  PERFORM pg_temp.confere(FOUND, 'time deve editar projetos');
  UPDATE public.app_users SET revisor_fixo = revisor_fixo, phone = '111' WHERE auth_user_id = auth.uid();
  PERFORM pg_temp.confere(FOUND, 'time deve editar o próprio perfil');

  PERFORM * FROM public.birthdays_today();
  PERFORM * FROM public.birthdays_in_month(1);
  PERFORM public.review_marcar_resolvido('00000000-0000-4000-1000-0000000000b1', true);
  PERFORM public.sincronizar_status_tarefa('00000000-0000-4000-e000-00000000000a');
  PERFORM public.track_presence();
  PERFORM public.get_public_review('teste-freela-review-a');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_meus_projetos()$q$, 'equipe não usa as funções do freela');
  PERFORM pg_temp.deve_negar($q$SELECT public.check_task_deadlines()$q$, 'função de cron não é para usuário');
  RAISE NOTICE 'ok: equipe (time) continua com tudo';
END $$;

RESET ROLE;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000d1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(
    (SELECT count(*) = 1 FROM public.vw_rentabilidade WHERE project_id = '00000000-0000-4000-d000-00000000000a'),
    'produção deve continuar vendo a vw_rentabilidade');
  RAISE NOTICE 'ok: produção continua vendo a rentabilidade';
END $$;

-- ============================================================================
-- APROVAÇÃO DE ORÇAMENTO: propostas de teste (como postgres)
-- c1/c2 = em negociação (cliente logado / visitante); d1..d4 = fora de negociação; e1 = equipe
-- ============================================================================
RESET ROLE;
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('c1', 'em_negociacao'), ('c2', 'em_negociacao'),
    ('d1', 'rascunho'), ('d2', 'aprovado'), ('d3', 'reprovado'), ('d4', 'cancelado'),
    ('e1', 'rascunho')
  ) AS t(s, status)
  LOOP
    INSERT INTO public.budgets (id, code, project_name, category, client_id, status)
    VALUES (('00000000-0000-4000-9000-0000000000' || r.s)::uuid, 'TESTE-APROV-' || r.s, 'Aprovação ' || r.s, 'filme',
            '00000000-0000-4000-c000-00000000000a', r.status::public.budget_status);
    INSERT INTO public.budget_versions (id, budget_id, public_token)
    VALUES (('00000000-0000-4000-8000-0000000000' || r.s)::uuid,
            ('00000000-0000-4000-9000-0000000000' || r.s)::uuid,
            ('00000000-0000-4000-7000-0000000000' || r.s)::uuid);
    INSERT INTO public.budget_items (version_id, item_group, name, unit_cost, quantity)
    VALUES (('00000000-0000-4000-8000-0000000000' || r.s)::uuid, 'equipe', 'Item', 1000, 1);
    UPDATE public.budgets SET active_version_id = ('00000000-0000-4000-8000-0000000000' || r.s)::uuid
    WHERE id = ('00000000-0000-4000-9000-0000000000' || r.s)::uuid;
  END LOOP;
END $$;

-- ============================================================================
-- CLIENTE LOGADO NO PORTAL (tem login, não tem cadastro)
-- ============================================================================
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000c1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE v jsonb; quem uuid;
BEGIN
  PERFORM pg_temp.confere(pg_temp.conta('projects') = 0, 'cliente logado não lê projects direto');
  PERFORM pg_temp.confere(pg_temp.conta('budgets') = 0, 'cliente logado não lê budgets direto');
  PERFORM public.get_client_portal_v2('teste-freela-portal');
  PERFORM public.portal_pode_entrar('teste-freela-portal', 'cliente@teste.invalid');
  PERFORM public.get_public_review('teste-freela-review-a');
  quem := public.review_identify('teste-freela-review-a', 'Cliente Logado');
  PERFORM public.review_add_comment('teste-freela-review-a', quem, 0, 'ajuste do cliente logado', '[]');
  v := public.review_decide('teste-freela-review-a', quem, 'ajustes');
  PERFORM pg_temp.confere((v->>'ok')::boolean, 'cliente logado deve conseguir pedir ajustes: ' || v::text);
  -- orçamento: as funções antigas são só da equipe; o cliente responde pelo token do link
  PERFORM pg_temp.deve_negar($q$SELECT public.insert_budget_approval('00000000-0000-4000-8000-0000000000c1', true, 'Cliente Logado')$q$,
    'cliente logado: insert_budget_approval antiga');
  PERFORM pg_temp.deve_negar($q$SELECT public.aprovar_orcamento('00000000-0000-4000-9000-0000000000c1')$q$,
    'cliente logado: aprovar_orcamento antiga');
  PERFORM pg_temp.deve_negar($q$SELECT public._aprovar_orcamento_interno('00000000-0000-4000-9000-0000000000c1')$q$,
    'cliente logado: função interna de aprovação');
  PERFORM public.insert_budget_approval_publico('00000000-0000-4000-7000-0000000000c1', true, 'Cliente Logado');
  v := public.aprovar_orcamento_publico('00000000-0000-4000-7000-0000000000c1');
  PERFORM pg_temp.confere((v->>'ok')::boolean, 'cliente logado deve aprovar pelo link: ' || v::text);
  RAISE NOTICE 'ok: cliente logado no portal continua usando os links';
END $$;

-- ============================================================================
-- VISITANTE (anon): páginas públicas
-- ============================================================================
RESET ROLE;
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
DECLARE v jsonb; quem uuid; sufixo text;
BEGIN
  PERFORM pg_temp.confere(pg_temp.conta('budgets') = 0, 'visitante não lê budgets (e não pode dar erro)');
  PERFORM pg_temp.confere(pg_temp.conta('clients') = 0, 'visitante não lê clients');

  v := public.get_public_review('teste-freela-review-a');
  PERFORM pg_temp.confere(v IS NOT NULL AND v::text LIKE '%comentario do cliente A%', 'get_public_review deve funcionar');
  PERFORM pg_temp.confere(v::text NOT LIKE '%comentario do freela%' AND v::text NOT LIKE '%comentario da equipe A%',
    'página pública não pode mostrar comentário da equipe nem do freela');

  quem := public.review_identify('teste-freela-review-a', 'Visitante');
  PERFORM public.review_add_comment('teste-freela-review-a', quem, 0, 'comentario do visitante', '[]');
  v := public.review_decide('teste-freela-review-a', quem, 'aprovado');
  PERFORM pg_temp.confere((v->>'ok')::boolean, 'visitante deve conseguir aprovar o vídeo: ' || v::text);

  -- orçamento: visitante não chama as antigas nem as internas
  PERFORM pg_temp.deve_negar($q$SELECT public.insert_budget_approval('00000000-0000-4000-8000-0000000000c2', true, 'Visitante')$q$,
    'visitante: insert_budget_approval antiga');
  PERFORM pg_temp.deve_negar($q$SELECT public.aprovar_orcamento('00000000-0000-4000-9000-0000000000c2')$q$,
    'visitante: aprovar_orcamento antiga');
  PERFORM pg_temp.deve_negar($q$SELECT public._aprovar_orcamento_interno('00000000-0000-4000-9000-0000000000c2')$q$,
    'visitante: função interna de aprovação');
  PERFORM pg_temp.deve_negar($q$SELECT public._insert_budget_approval_interno('00000000-0000-4000-8000-0000000000c2', true, 'x', NULL)$q$,
    'visitante: função interna de resposta');

  -- fora de negociação (rascunho, aprovado, reprovado, cancelado), token inexistente ou vazio: recusa
  FOREACH sufixo IN ARRAY ARRAY['d1', 'd2', 'd3', 'd4', 'ff', NULL]
  LOOP
    PERFORM pg_temp.deve_recusar(format('SELECT public.aprovar_orcamento_publico(%L)', '00000000-0000-4000-7000-0000000000' || sufixo),
      'aprovar pelo link: ' || coalesce(sufixo, 'vazio'));
    PERFORM pg_temp.deve_recusar(format('SELECT public.insert_budget_approval_publico(%L, false)', '00000000-0000-4000-7000-0000000000' || sufixo),
      'responder pelo link: ' || coalesce(sufixo, 'vazio'));
  END LOOP;

  -- em negociação: registra a resposta e aprova; depois disso o mesmo link não aprova de novo
  PERFORM public.insert_budget_approval_publico('00000000-0000-4000-7000-0000000000c2', true, 'Visitante');
  v := public.aprovar_orcamento_publico('00000000-0000-4000-7000-0000000000c2');
  PERFORM pg_temp.confere((v->>'ok')::boolean AND (v->>'parcelas_criadas')::int = 1, 'visitante deve aprovar pelo link: ' || v::text);
  PERFORM pg_temp.deve_recusar($q$SELECT public.aprovar_orcamento_publico('00000000-0000-4000-7000-0000000000c2')$q$,
    'aprovar pela segunda vez');
  PERFORM public.portal_pode_entrar('teste-freela-portal', 'ninguem@teste.invalid');
  PERFORM public.nota_token_aberto('inexistente');
  PERFORM public.get_portfolio_video_publico('inexistente');
  PERFORM public.get_portfolio_selecao_publica('inexistente');
  INSERT INTO public.fornecedores (nome, origem, status_cadastro, cpf, rg, data_nascimento)
    VALUES ('Cadastro público teste', 'autocadastro', 'pendente', '52998224725', '1', '1990-01-01');
  RAISE NOTICE 'ok: visitante (links públicos) continua funcionando';
END $$;

RESET ROLE;
DO $$
BEGIN
  PERFORM pg_temp.confere(
    (SELECT author_tipo = 'cliente' FROM public.review_comments WHERE body = 'comentario do visitante'),
    'comentário novo de cliente deve nascer com author_tipo = cliente');
  PERFORM pg_temp.confere(
    (SELECT status = 'APROVADO' FROM public.video_versions WHERE id = '00000000-0000-4000-f000-00000000000a'),
    'a aprovação do visitante deve ter sido gravada');
  PERFORM pg_temp.confere(
    (SELECT count(*) = 2 FROM public.budgets
     WHERE id IN ('00000000-0000-4000-9000-0000000000c1', '00000000-0000-4000-9000-0000000000c2') AND status = 'aprovado'),
    'as propostas aprovadas pelo link devem ficar aprovadas');
  PERFORM pg_temp.confere(
    (SELECT count(*) = 2 FROM public.receivables
     WHERE budget_id IN ('00000000-0000-4000-9000-0000000000c1', '00000000-0000-4000-9000-0000000000c2') AND total_amount > 0),
    'aprovação pelo link gera a parcela');
  PERFORM pg_temp.confere(
    NOT EXISTS (SELECT 1 FROM public.receivables WHERE budget_id::text LIKE '00000000-0000-4000-9000-0000000000d_')
    AND NOT EXISTS (SELECT 1 FROM public.projects WHERE budget_id::text LIKE '00000000-0000-4000-9000-0000000000d_')
    AND NOT EXISTS (SELECT 1 FROM public.projetos_financeiro WHERE proposta_id::text LIKE '00000000-0000-4000-9000-0000000000d_')
    AND NOT EXISTS (SELECT 1 FROM public.budget_approvals WHERE version_id::text LIKE '00000000-0000-4000-8000-0000000000d_'),
    'proposta fora de negociação não pode gerar nada');
END $$;

-- ============================================================================
-- EQUIPE: continua aprovando por dentro do app, mesmo fora de "em negociação"
-- ============================================================================
RESET ROLE;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000e1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE v jsonb;
BEGIN
  PERFORM public.insert_budget_approval('00000000-0000-4000-8000-0000000000e1', true, 'Equipe');
  v := public.aprovar_orcamento('00000000-0000-4000-9000-0000000000e1');
  PERFORM pg_temp.confere((v->>'ok')::boolean, 'equipe deve continuar aprovando: ' || v::text);
  RAISE NOTICE 'ok: aprovação de orçamento (link só em negociação; antigas só para a equipe)';
END $$;

-- ============================================================================
-- ETAPA 2 (2026121002): ajustes do portal
-- ============================================================================
RESET ROLE;
UPDATE public.app_users SET status = 'ativo' WHERE id = '00000000-0000-4000-b000-0000000000f1';

-- Freela não recebe notificação interna; a equipe continua recebendo.
DO $$
BEGIN
  INSERT INTO public.notifications (user_id, event_type, category, title) VALUES
    ('00000000-0000-4000-b000-0000000000f1', 'video_novo', 'producao', 'etapa2 interna para freela'),
    ('00000000-0000-4000-b000-0000000000e1', 'video_novo', 'producao', 'etapa2 interna para time'),
    ('00000000-0000-4000-b000-0000000000f1', 'freela_aviso', 'sistema', 'etapa2 aviso do freela'),
    ('00000000-0000-4000-b000-0000000000f1', 'freelaXaviso', 'sistema', 'etapa2 prefixo errado');
  ASSERT NOT EXISTS (SELECT 1 FROM public.notifications WHERE title = 'etapa2 interna para freela'),
    'FALHOU: freela recebeu notificação interna';
  ASSERT EXISTS (SELECT 1 FROM public.notifications WHERE title = 'etapa2 interna para time'),
    'FALHOU: a notificação da equipe deixou de ser gravada';
  ASSERT EXISTS (SELECT 1 FROM public.notifications WHERE title = 'etapa2 aviso do freela'),
    'FALHOU: aviso freela_ deveria ser gravado';
  ASSERT NOT EXISTS (SELECT 1 FROM public.notifications WHERE title = 'etapa2 prefixo errado'),
    'FALHOU: o _ do prefixo freela_ tem de ser literal';
  RAISE NOTICE 'ok: freela não recebe notificação interna';
END $$;

-- Dados para a revisão e as contagens: uma segunda versão do vídeo A1, uma tarefa apagada e um
-- vídeo sem group_id. A coluna hoje é NOT NULL; soltamos só aqui (o ROLLBACK devolve).
INSERT INTO public.video_versions (id, project_id, task_id, group_id, versao, file_name, drive_file_id, status)
  SELECT '00000000-0000-4000-f000-0000000000a3', project_id, task_id, group_id, 2, 'video-a1-v2.mp4', 'drive-teste-a1v2', 'EM_REVISAO_CLIENTE'
  FROM public.video_versions WHERE id = '00000000-0000-4000-f000-00000000000a';
INSERT INTO public.project_tasks (project_id, titulo, deleted_at) VALUES
  ('00000000-0000-4000-d000-00000000000a', 'Tarefa apagada', now());
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE public.video_versions ALTER COLUMN group_id DROP NOT NULL;
UPDATE public.video_versions SET group_id = NULL WHERE id = '00000000-0000-4000-f000-0000000000a2';

SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;

CREATE FUNCTION pg_temp.confere_contagens(p_videos int, p_tarefas int, p_caso text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p jsonb; d jsonb;
BEGIN
  SELECT e INTO p FROM jsonb_array_elements(public.freela_meus_projetos()) e
  WHERE e->>'id' = '00000000-0000-4000-d000-00000000000a';
  d := public.freela_projeto_detalhe('00000000-0000-4000-d000-00000000000a');
  ASSERT (p->>'qtd_videos')::int = p_videos AND jsonb_array_length(COALESCE(d->'videos', '[]')) = p_videos,
    format('FALHOU: %s: qtd_videos = %s, detalhe = %s, esperado %s', p_caso, p->>'qtd_videos', jsonb_array_length(COALESCE(d->'videos', '[]')), p_videos);
  ASSERT (p->>'qtd_tarefas')::int = p_tarefas AND jsonb_array_length(COALESCE(d->'tarefas', '[]')) = p_tarefas,
    format('FALHOU: %s: qtd_tarefas = %s, detalhe = %s, esperado %s', p_caso, p->>'qtd_tarefas', jsonb_array_length(COALESCE(d->'tarefas', '[]')), p_tarefas);
END $$;

DO $$
DECLARE v jsonb;
BEGIN
  v := public.freela_get_review('00000000-0000-4000-f000-0000000000a2');
  ASSERT jsonb_array_length(v->'versoes') = 1 AND v->'versoes'->0->>'id' = '00000000-0000-4000-f000-0000000000a2',
    'FALHOU: vídeo com group_id nulo deve listar a própria versão: ' || (v->'versoes')::text;
  ASSERT v->'video'->>'project_id' = '00000000-0000-4000-d000-00000000000a'
     AND v->'video'->>'task_id' = '00000000-0000-4000-e000-0000000000a2'
     AND v->'video'->>'task_titulo' = 'Tarefa A2',
    'FALHOU: freela_get_review deve devolver projeto, tarefa e título da tarefa';

  v := public.freela_get_review('00000000-0000-4000-f000-00000000000a');
  ASSERT jsonb_array_length(v->'versoes') = 2 AND v->'versoes'->0->>'versao' = '2',
    'FALHOU: o vídeo A1 deve listar as duas versões, a mais nova primeiro';
  ASSERT (v::text) !~ '(production_value|budget_id|12345)', 'FALHOU: a revisão não pode trazer dado financeiro';

  PERFORM pg_temp.confere_contagens(2, 2, 'projeto inteiro');
  RAISE NOTICE 'ok: versões e contagens com o projeto inteiro';
END $$;

RESET ROLE;
UPDATE public.freela_acessos SET task_id = '00000000-0000-4000-e000-00000000000a'
WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
SELECT pg_temp.confere_contagens(1, 1, 'acesso a uma tarefa');

RESET ROLE;
UPDATE public.freela_acessos SET ver_videos = false, ver_tarefas = false
WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
SELECT pg_temp.confere_contagens(0, 0, 'sem ver vídeos nem tarefas');

-- Um login por fornecedor, e fornecedor_id só em freela.
-- ============================================================================
-- ETAPA 3 (2026121501): abrir pelo portal o link de revisão e o link de tarefa
-- ============================================================================
RESET ROLE;
-- Estado conhecido: f1 vê o projeto A inteiro (vídeos e tarefas); f2 só o projeto B.
UPDATE public.app_users SET status = 'ativo' WHERE id IN ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-b000-0000000000f2');
DELETE FROM public.freela_acessos WHERE app_user_id IN ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-b000-0000000000f2');
INSERT INTO public.freela_acessos (app_user_id, project_id, ver_videos, ver_tarefas) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000a', true, true),
  ('00000000-0000-4000-b000-0000000000f2', '00000000-0000-4000-d000-00000000000b', true, false);

-- Devolve o código do erro (ou 'ok') de uma chamada, para comparar sem depender do texto do driver.
CREATE FUNCTION pg_temp.erro_de(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE || ':' || SQLERRM;
END $$;

CREATE FUNCTION pg_temp.link(p_token text, p_versao int DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.freela_resolver_link_revisao(%L, %s)', p_token, COALESCE(p_versao::text, 'NULL'));
$$;

SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb;
BEGIN
  -- Freela com acesso: abre a versão MAIS NOVA do grupo (v2), e só devolve version_id e project_id.
  r := public.freela_resolver_link_revisao('teste-freela-review-a');
  PERFORM pg_temp.confere(r->>'version_id' = '00000000-0000-4000-f000-0000000000a3', 'link: deve abrir a versão mais nova (v2): ' || r::text);
  PERFORM pg_temp.confere(r->>'project_id' = '00000000-0000-4000-d000-00000000000a', 'link: project_id');
  PERFORM pg_temp.confere((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r) k) = ARRAY['project_id', 'version_id'],
    'link: só version_id e project_id, nada de token, arquivo ou status: ' || r::text);
  -- Versão pedida: vale se ele vê; versão que não existe cai na mais nova.
  r := public.freela_resolver_link_revisao('teste-freela-review-a', 1);
  PERFORM pg_temp.confere(r->>'version_id' = '00000000-0000-4000-f000-00000000000a', 'link: p_versao = 1');
  r := public.freela_resolver_link_revisao('teste-freela-review-a', 99);
  PERFORM pg_temp.confere(r->>'version_id' = '00000000-0000-4000-f000-0000000000a3', 'link: versão inexistente cai na mais nova');

  -- Token que não existe.
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('token-que-nao-existe')) LIKE 'P0002:link_invalido', 'link: token inexistente = link_invalido');

  -- Tarefa: com acesso ao projeto inteiro.
  r := public.freela_resolver_tarefa('00000000-0000-4000-e000-00000000000a');
  PERFORM pg_temp.confere(r = jsonb_build_object('project_id', '00000000-0000-4000-d000-00000000000a'), 'tarefa: project_id: ' || r::text);
  PERFORM pg_temp.confere(pg_temp.erro_de($q$SELECT public.freela_resolver_tarefa('00000000-0000-4000-e000-00000000000b')$q$) = '42501:sem_acesso', 'tarefa de outro projeto = sem_acesso');
  PERFORM pg_temp.confere(pg_temp.erro_de($q$SELECT public.freela_resolver_tarefa(gen_random_uuid())$q$) = '42501:sem_acesso', 'tarefa inexistente = sem_acesso (igual a sem acesso)');
  PERFORM pg_temp.confere(pg_temp.erro_de(format($q$SELECT public.freela_resolver_tarefa(%L)$q$,
    (SELECT id FROM public.project_tasks WHERE titulo = 'Tarefa apagada'))) = '42501:sem_acesso', 'tarefa apagada = sem_acesso');
  RAISE NOTICE 'ok: freela com acesso resolve link e tarefa';
END $$;

-- Outro freela (só o projeto B): o token existe e é válido, mas ele recebe o mesmo sem_acesso de sempre.
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f2');
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('teste-freela-review-a')) = '42501:sem_acesso', 'freela sem acesso ao projeto: sem_acesso');
  PERFORM pg_temp.confere(pg_temp.erro_de($q$SELECT public.freela_resolver_tarefa('00000000-0000-4000-e000-00000000000a')$q$) = '42501:sem_acesso', 'freela sem acesso: tarefa do projeto A');
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('token-que-nao-existe')) LIKE 'P0002:link_invalido', 'token inexistente continua link_invalido');
END $$;

-- Acesso por tarefa: só a tarefa A2 liberada, então o vídeo A1 (outra tarefa) não abre, mas o do A2 sim.
RESET ROLE;
DELETE FROM public.freela_acessos WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
INSERT INTO public.freela_acessos (app_user_id, project_id, task_id, ver_videos, ver_tarefas) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-e000-0000000000a2', true, true);
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('teste-freela-review-a')) = '42501:sem_acesso', 'acesso só à tarefa A2: o link do A1 dá sem_acesso');
  PERFORM pg_temp.confere(pg_temp.erro_de($q$SELECT public.freela_resolver_tarefa('00000000-0000-4000-e000-00000000000a')$q$) = '42501:sem_acesso', 'acesso só à A2: tarefa A1 = sem_acesso');
  PERFORM pg_temp.confere(public.freela_resolver_tarefa('00000000-0000-4000-e000-0000000000a2')->>'project_id' = '00000000-0000-4000-d000-00000000000a', 'acesso só à A2: a própria tarefa resolve');
END $$;

-- Sem ver_videos, vencido, desligado, link desativado, usuário inativo.
RESET ROLE;
DELETE FROM public.freela_acessos WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
INSERT INTO public.freela_acessos (app_user_id, project_id, ver_videos, ver_tarefas) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000a', false, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('teste-freela-review-a')) = '42501:sem_acesso', 'sem ver_videos: sem_acesso');
  PERFORM pg_temp.confere(public.freela_resolver_tarefa('00000000-0000-4000-e000-00000000000a') IS NOT NULL, 'sem ver_videos: a tarefa ainda resolve (qualquer acesso vale)');
END $$;
RESET ROLE;
UPDATE public.freela_acessos SET ver_videos = true, valido_ate = now() - interval '1 day' WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('teste-freela-review-a')) = '42501:sem_acesso', 'acesso vencido: sem_acesso');
  PERFORM pg_temp.confere(pg_temp.erro_de($q$SELECT public.freela_resolver_tarefa('00000000-0000-4000-e000-00000000000a')$q$) = '42501:sem_acesso', 'acesso vencido: tarefa');
END $$;
RESET ROLE;
UPDATE public.freela_acessos SET valido_ate = NULL, ativo = false WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('teste-freela-review-a')) = '42501:sem_acesso', 'ativo = false: sem_acesso');
END $$;
RESET ROLE;
UPDATE public.freela_acessos SET ativo = true WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1';
UPDATE public.review_links SET active = false WHERE token = 'teste-freela-review-a';
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('teste-freela-review-a')) LIKE 'P0002:link_invalido', 'link desativado: link_invalido');
END $$;
RESET ROLE;
UPDATE public.review_links SET active = true WHERE token = 'teste-freela-review-a';
UPDATE public.app_users SET status = 'inativo' WHERE id = '00000000-0000-4000-b000-0000000000f1';
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('teste-freela-review-a')) = '42501:sem_permissao', 'freela inativo: sem_permissao');
  PERFORM pg_temp.confere(pg_temp.erro_de($q$SELECT public.freela_resolver_tarefa('00000000-0000-4000-e000-00000000000a')$q$) = '42501:sem_permissao', 'freela inativo: tarefa');
END $$;
RESET ROLE;
UPDATE public.app_users SET status = 'ativo' WHERE id = '00000000-0000-4000-b000-0000000000f1';

-- Equipe (admin, produção, time) NÃO usa estas funções: sem_permissao.
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000e1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('teste-freela-review-a')) = '42501:sem_permissao', 'equipe (time): sem_permissao');
  PERFORM pg_temp.confere(pg_temp.erro_de($q$SELECT public.freela_resolver_tarefa('00000000-0000-4000-e000-00000000000a')$q$) = '42501:sem_permissao', 'equipe (time): tarefa');
END $$;
RESET ROLE;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000d1');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.erro_de(pg_temp.link('teste-freela-review-a')) = '42501:sem_permissao', 'produção: sem_permissao');
END $$;
RESET ROLE;

-- Visitante: sem EXECUTE.
SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
DO $$
BEGIN
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_resolver_link_revisao('teste-freela-review-a')$q$, 'anon não executa freela_resolver_link_revisao');
  PERFORM pg_temp.deve_negar($q$SELECT public.freela_resolver_tarefa('00000000-0000-4000-e000-00000000000a')$q$, 'anon não executa freela_resolver_tarefa');
  -- Além de negar a chamada, o privilégio em si tem de estar fechado (a guarda interna é a segunda trava).
  PERFORM pg_temp.confere(NOT has_function_privilege('anon', 'public.freela_resolver_link_revisao(text, int)', 'EXECUTE'), 'anon sem EXECUTE (link)');
  PERFORM pg_temp.confere(NOT has_function_privilege('anon', 'public.freela_resolver_tarefa(uuid)', 'EXECUTE'), 'anon sem EXECUTE (tarefa)');
  PERFORM pg_temp.confere(has_function_privilege('authenticated', 'public.freela_resolver_link_revisao(text, int)', 'EXECUTE'), 'authenticated com EXECUTE (link)');
  RAISE NOTICE 'ok: links de revisão e de tarefa no portal do freela';
END $$;
RESET ROLE;

RESET ROLE;
DO $$
DECLARE forn uuid; outro uuid;
BEGIN
  SELECT id INTO forn FROM public.fornecedores WHERE nome = 'Fornecedor Teste';
  INSERT INTO public.fornecedores (nome) VALUES ('Fornecedor Teste 2') RETURNING id INTO outro;
  UPDATE public.app_users SET fornecedor_id = forn WHERE id = '00000000-0000-4000-b000-0000000000f1';

  BEGIN
    UPDATE public.app_users SET fornecedor_id = forn WHERE id = '00000000-0000-4000-b000-0000000000f2';
    RAISE EXCEPTION 'FALHOU: dois logins para o mesmo fornecedor';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.app_users (full_name, email, role, status, fornecedor_id)
    VALUES ('Repetido', 'repetido@teste.invalid', 'freela', 'ativo', forn);
    RAISE EXCEPTION 'FALHOU: segundo app_users com o mesmo fornecedor_id';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.app_users SET fornecedor_id = outro WHERE id = '00000000-0000-4000-b000-0000000000e1';
    RAISE EXCEPTION 'FALHOU: aceitou fornecedor_id em usuário time';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RAISE NOTICE 'ok: um login por fornecedor, só para freela';
END $$;

SELECT 'TODOS OS TESTES PASSARAM' AS resultado;

ROLLBACK;
