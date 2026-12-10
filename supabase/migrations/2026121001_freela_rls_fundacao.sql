-- 2026121001_freela_rls_fundacao.sql
-- ACESSO FREELA (2 de 2): fundação e blindagem.
--
-- Regra: NEGAÇÃO POR PADRÃO. Um usuário com role = 'freela' não lê nem escreve nada além do que for
-- liberado em freela_acessos, e só pelas funções freela_*. A equipe interna não perde nenhum acesso.
--
-- Até aqui várias políticas aceitavam "qualquer pessoa logada". Isso inclui o freela (e o cliente
-- que entra no portal por link no e-mail). Agora elas exigem EQUIPE INTERNA ATIVA.
--
-- Seções:
--   1) identidade (app_users.fornecedor_id e proteção da própria linha)
--   2) funções de permissão
--   3) políticas abertas → equipe interna
--   4) review_comments (quem é o autor)
--   5) views
--   6) funções SECURITY DEFINER que já existiam
--   7) tabela freela_acessos
--   8) funções do freela
--   9) conferência final (desfaz tudo se sobrar política aberta)
--
-- Os corpos da seção 6 foram copiados de produção em 10/12/2026; só a checagem foi acrescentada.
--
-- Rodar à mão no SQL Editor do Supabase, DEPOIS de 2026121000_freela_enum.sql. Seguro rodar mais de uma vez.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid = 'public.user_role'::regtype AND enumlabel = 'freela') THEN
    RAISE EXCEPTION 'Abortado: aplique antes 2026121000_freela_enum.sql (falta o papel freela).';
  END IF;
END $$;

-- ============================================================================
-- 1) IDENTIDADE
-- ============================================================================
-- Os freelas já existem em fornecedores; este é o vínculo entre o login e o cadastro.
ALTER TABLE public.app_users
  ADD COLUMN IF NOT EXISTS fornecedor_id uuid REFERENCES public.fornecedores(id) ON DELETE SET NULL;

-- Mesma função de 2026102802, agora cobrindo fornecedor_id (senão o freela trocaria o próprio
-- vínculo) e revisor_fixo quando quem edita é freela (revisor fixo entra sozinho nas tarefas de
-- todo vídeo novo e passa a receber os avisos delas).
CREATE OR REPLACE FUNCTION public.app_users_protege_acesso()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- Só vigia quem chega pela API do app.
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF public.get_user_role() = 'admin' THEN
    RETURN NEW;
  END IF;

  IF NEW.role               IS DISTINCT FROM OLD.role
  OR NEW.status             IS DISTINCT FROM OLD.status
  OR NEW.custom_permissions IS DISTINCT FROM OLD.custom_permissions
  OR NEW.hidden             IS DISTINCT FROM OLD.hidden
  OR NEW.auth_user_id       IS DISTINCT FROM OLD.auth_user_id
  OR NEW.email              IS DISTINCT FROM OLD.email
  OR NEW.invited_by         IS DISTINCT FROM OLD.invited_by
  OR NEW.joined_at          IS DISTINCT FROM OLD.joined_at
  OR NEW.fornecedor_id      IS DISTINCT FROM OLD.fornecedor_id
  OR (OLD.role::text = 'freela' AND NEW.revisor_fixo IS DISTINCT FROM OLD.revisor_fixo)
  THEN
    RAISE EXCEPTION 'Só administradores podem alterar cargo, status e permissões.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END; $$;

-- ============================================================================
-- 2) FUNÇÕES DE PERMISSÃO
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_equipe_interna()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND COALESCE(u.role::text, '') <> 'freela'
  );
$$;
-- anon precisa executar: várias políticas valem para o papel 'public' e, sem a permissão, a consulta
-- de um visitante daria erro em vez de voltar vazia. Para ele a resposta é sempre false.
REVOKE ALL ON FUNCTION public.is_equipe_interna() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_equipe_interna() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_freela()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND u.role::text = 'freela'
  );
$$;
REVOKE ALL ON FUNCTION public.is_freela() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_freela() TO authenticated;

-- Quem tem cadastro na plataforma mas não é equipe ativa (freela, inativo, pendente).
-- Diferente de "logado que não é da equipe": o CLIENTE que entra no portal também fica logado, não
-- tem cadastro em app_users, e precisa continuar passando pelas funções que o portal usa.
CREATE OR REPLACE FUNCTION public.is_cadastro_sem_acesso()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.app_users u WHERE u.auth_user_id = auth.uid())
     AND NOT public.is_equipe_interna();
$$;
REVOKE ALL ON FUNCTION public.is_cadastro_sem_acesso() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_cadastro_sem_acesso() TO authenticated;

-- is_team() passa a excluir o freela. Protege de uma vez as tabelas, os buckets e as funções do
-- portal que já dependem dela.
CREATE OR REPLACE FUNCTION public.is_team()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND COALESCE(u.role::text, '') <> 'freela'
  );
$$;

-- As funções abaixo aceitam custom_permissions: o freela nunca pode ganhar acesso por elas.
CREATE OR REPLACE FUNCTION public.pode_ver_financeiro()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text <> 'freela'
      AND (u.role = 'admin' OR u.custom_permissions ->> 'financeiro_admin' = 'true')
  );
$$;

CREATE OR REPLACE FUNCTION public.pode_portfolio()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text <> 'freela'
      AND CASE
            -- Chave presente em custom_permissions vence o padrão do papel (liberar e bloquear).
            WHEN jsonb_exists(COALESCE(u.custom_permissions, '{}'::jsonb), 'portfolio')
              THEN (u.custom_permissions ->> 'portfolio')::boolean
            ELSE u.role IN ('admin', 'producao')
          END
  );
$$;

CREATE OR REPLACE FUNCTION public.pode_editar_cronograma()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text <> 'freela'
      AND CASE
            WHEN jsonb_exists(COALESCE(u.custom_permissions, '{}'::jsonb), 'cronograma_editar')
              THEN u.custom_permissions ->> 'cronograma_editar' = 'true'
            ELSE u.role IN ('admin', 'producao')
          END
  );
$$;

CREATE OR REPLACE FUNCTION public.pode_fechar_agenda()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text <> 'freela'
      AND CASE
            -- Chave presente em custom_permissions vence o padrão do papel,
            -- pra liberar (true) e pra bloquear (false). Mesma ordem do can().
            WHEN jsonb_exists(COALESCE(u.custom_permissions, '{}'::jsonb), 'fechar_agenda')
              THEN u.custom_permissions ->> 'fechar_agenda' = 'true'
            ELSE u.role IN ('admin', 'producao')
          END
  );
$$;

CREATE OR REPLACE FUNCTION public.pode_editar_welcome_doc()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text <> 'freela'
      AND u.role IN ('admin', 'atendimento')
  );
$$;

CREATE OR REPLACE FUNCTION public.pode_configurar_automacoes()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.auth_user_id = auth.uid()
      AND u.status = 'ativo'
      AND u.role::text <> 'freela'
      AND u.role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.tem_acesso_socios_todo()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.socios_todo_acesso a
    JOIN public.app_users u ON u.id = a.user_id
    WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND u.role::text <> 'freela'
  );
$$;

CREATE OR REPLACE FUNCTION public.pendencias_pessoais_dono_atual()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id
  FROM public.app_users u
  WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND u.role::text <> 'freela'
  LIMIT 1;
$$;

-- ============================================================================
-- 3) POLÍTICAS ABERTAS → EQUIPE INTERNA
-- ============================================================================
-- ALTER POLICY mantém nome, comando e papéis. Política que não existir é só avisada; a conferência
-- da seção 9 aborta tudo se alguma ficar aberta.
DO $$
DECLARE
  alvo   record;
  v_cmd  text;
  v_expr constant text := '(SELECT public.is_equipe_interna())';
  n      integer := 0;
BEGIN
  FOR alvo IN
    SELECT * FROM (VALUES
      ('activity_log', 'authenticated_insert_activity_log'),
      ('agenda_bloqueios', 'time le bloqueios'),
      ('agenda_semana_fechada', 'time le semana fechada'),
      ('app_users', 'app_users_select_all_authenticated'),
      ('automacoes', 'time le automacoes'),
      ('briefing_templates', 'Authenticated full access'),
      ('budget_activity', 'autenticados podem inserir'),
      ('budget_activity', 'autenticados podem ler'),
      ('budget_items', 'Allow full access to authenticated users'),
      ('budget_items', 'Authenticated full access'),
      ('budget_versions', 'Allow full access to authenticated users'),
      ('budget_versions', 'Authenticated full access'),
      ('budgets', 'Allow full access to authenticated users'),
      ('budgets', 'Authenticated full access'),
      ('categorias', 'select_categorias'),
      ('client_boas_vindas_itens', 'authenticated read boas vindas'),
      ('client_colors', 'authenticated delete client colors'),
      ('client_colors', 'authenticated insert client colors'),
      ('client_colors', 'authenticated read client colors'),
      ('client_colors', 'authenticated update client colors'),
      ('client_contacts', 'Authenticated full access'),
      ('client_locations', 'client_locations_all'),
      ('client_portals', 'manage_client_portals'),
      ('client_welcome_doc_itens', 'time le itens do welcome doc'),
      ('client_welcome_doc_templates', 'time le templates'),
      ('client_welcome_docs', 'time le welcome docs'),
      ('clients', 'Allow full access to authenticated users'),
      ('clients', 'Authenticated full access'),
      ('config_financeiro', 'select_config_financeiro'),
      ('diaria_members', 'diaria_members_all'),
      ('diaria_pedidos', 'time le e escreve pedidos'),
      ('drive_sync_log', 'authenticated read drive log'),
      ('edicoes_cronograma', 'select_edicoes'),
      ('editores', 'select_editores'),
      ('equipment', 'equipment_all'),
      ('equipment_list_templates', 'equip_templates_all'),
      ('equipment_maintenance', 'equip_maint_all'),
      ('equipment_reservations', 'equip_res_all'),
      ('fixed_costs', 'authenticated full access'),
      ('fornecedor_servicos', 'Authenticated full access to fornecedor_servicos'),
      ('fornecedores', 'Authenticated full access to fornecedores'),
      ('game_state', 'public read'),
      ('game_state', 'public update'),
      ('item_catalog', 'Allow full access to authenticated users'),
      ('item_catalog', 'Authenticated full access'),
      ('memoria_state', 'public read'),
      ('memoria_state', 'public update'),
      ('mural_posts', 'mural read'),
      ('nota_requests', 'nota_requests all'),
      ('notifications', 'authenticated can insert notifications'),
      ('ordens_do_dia', 'Authenticated full access to ordens_do_dia'),
      ('producao_todos', 'auth full access producao_todos'),
      ('project_briefings', 'briefings_all'),
      ('project_diarias', 'diarias_all'),
      ('project_equipment', 'project_equipment_all'),
      ('project_escopo', 'select_escopo'),
      ('project_members', 'project_members_all'),
      ('project_portals', 'manage_project_portals'),
      ('project_roteiros', 'project_roteiros_all'),
      ('project_stage_checks', 'stage_checks_all'),
      ('project_task_lists', 'select_task_lists'),
      ('project_task_tags', 'manage_ptt'),
      ('project_task_tags', 'read_ptt'),
      ('project_task_templates', 'select_templates'),
      ('project_tasks', 'manage_tasks'),
      ('project_tasks', 'select_tasks'),
      ('projects', 'authenticated full access'),
      ('review_annotations', 'auth manage review_annotations'),
      ('review_comment_mentions', 'review_mentions_equipe'),
      ('review_comments', 'insert_review_comments'),
      ('review_comments', 'select_review_comments'),
      ('review_links', 'auth manage review_links'),
      ('review_viewers', 'auth read review_viewers'),
      ('roleta_state', 'public read'),
      ('roleta_state', 'public update'),
      ('task_activity', 'read_task_activity'),
      ('task_collaborators', 'manage_task_collaborators'),
      ('task_comment_mentions', 'insert_mentions'),
      ('task_comment_mentions', 'select_mentions'),
      ('task_comments', 'select_task_comments'),
      ('task_tags', 'manage_task_tags'),
      ('task_tags', 'read_task_tags'),
      ('task_tipos', 'read_task_tipos'),
      ('tipos_servico', 'select_tipos_servico'),
      ('video_versions', 'authenticated read video versions'),
      ('video_versions', 'authenticated update video versions'),
      ('wiki_pages', 'wiki_pages_all'),
      ('wiki_spaces', 'wiki_spaces_all')
    ) AS t(tabela, politica)
  LOOP
    SELECT p.cmd INTO v_cmd FROM pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = alvo.tabela AND p.policyname = alvo.politica;

    IF v_cmd IS NULL THEN
      RAISE WARNING 'política não encontrada: %.%', alvo.tabela, alvo.politica;
      CONTINUE;
    END IF;

    IF v_cmd IN ('SELECT', 'DELETE') THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', alvo.politica, alvo.tabela, v_expr);
    ELSIF v_cmd = 'INSERT' THEN
      EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)', alvo.politica, alvo.tabela, v_expr);
    ELSE  -- UPDATE e ALL
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s) WITH CHECK (%s)', alvo.politica, alvo.tabela, v_expr, v_expr);
    END IF;
    n := n + 1;
  END LOOP;
  RAISE NOTICE '% políticas fechadas para a equipe interna', n;
END $$;

-- Políticas "da própria linha" que deixariam o freela escrever. Aqui, se o nome não existir, o
-- ALTER dá erro e nada é aplicado: melhor parar do que deixar a porta aberta sem avisar.
ALTER POLICY "insert_task_comments" ON public.task_comments
  WITH CHECK (user_id = (SELECT u.id FROM public.app_users u WHERE u.auth_user_id = auth.uid())
              AND (SELECT public.is_equipe_interna()));
ALTER POLICY "update_task_comments" ON public.task_comments
  USING ((user_id = (SELECT u.id FROM public.app_users u WHERE u.auth_user_id = auth.uid())
          OR public.get_user_role() = 'admin')
         AND (SELECT public.is_equipe_interna()));
ALTER POLICY "delete_task_comments" ON public.task_comments
  USING ((user_id = (SELECT u.id FROM public.app_users u WHERE u.auth_user_id = auth.uid())
          OR public.get_user_role() = 'admin')
         AND (SELECT public.is_equipe_interna()));

ALTER POLICY "reimbursements_create" ON public.reimbursements
  WITH CHECK (requester_id = (SELECT u.id FROM public.app_users u WHERE u.auth_user_id = auth.uid())
              AND (SELECT public.is_equipe_interna()));

ALTER POLICY "tm_insert_own" ON public.team_members
  WITH CHECK (app_user_id = public.current_app_user_id() AND (SELECT public.is_equipe_interna()));
ALTER POLICY "tm_update_own" ON public.team_members
  USING (app_user_id = public.current_app_user_id() AND (SELECT public.is_equipe_interna()))
  WITH CHECK (app_user_id = public.current_app_user_id() AND (SELECT public.is_equipe_interna()));

-- O freela é "autor" dos próprios comentários de vídeo. Sem isto ele poderia editar a linha direto
-- (inclusive virar is_team = false, ou mudar o comentário de vídeo).
ALTER POLICY "update_own_review_comments" ON public.review_comments
  USING (author_user_id = (SELECT u.id FROM public.app_users u WHERE u.auth_user_id = auth.uid())
         AND (SELECT public.is_equipe_interna()))
  WITH CHECK (author_user_id = (SELECT u.id FROM public.app_users u WHERE u.auth_user_id = auth.uid())
              AND (SELECT public.is_equipe_interna()));
ALTER POLICY "delete_own_review_comments" ON public.review_comments
  USING (author_user_id = (SELECT u.id FROM public.app_users u WHERE u.auth_user_id = auth.uid())
         AND (SELECT public.is_equipe_interna()));

-- Inserção direta é só comentário da equipe. O do cliente entra por review_add_comment (token).
ALTER POLICY "insert_review_comments" ON public.review_comments
  WITH CHECK ((SELECT public.is_equipe_interna()) AND is_team = true);

-- A leitura do log comparava app_users.id com auth.uid() (são ids diferentes): ninguém lia.
ALTER POLICY "admin_read_activity_log" ON public.activity_log
  USING (public.get_user_role() = 'admin');

-- ============================================================================
-- 4) REVIEW_COMMENTS: QUEM ESCREVEU
-- ============================================================================
ALTER TABLE public.review_comments
  ADD COLUMN IF NOT EXISTS author_tipo text NOT NULL DEFAULT 'equipe'
  CHECK (author_tipo IN ('equipe', 'cliente', 'freela'));

UPDATE public.review_comments SET author_tipo = 'cliente' WHERE is_team = false AND author_tipo <> 'cliente';

-- review_add_comment (do cliente) não informa author_tipo; sem isto o comentário novo do cliente
-- nasceria marcado como 'equipe'.
CREATE OR REPLACE FUNCTION public.review_comments_define_autor()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.is_team = false THEN
    NEW.author_tipo := 'cliente';
  ELSIF NEW.author_tipo = 'cliente' THEN
    NEW.author_tipo := 'equipe';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.review_comments_define_autor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_comments_define_autor() TO authenticated;

DROP TRIGGER IF EXISTS trg_review_comments_define_autor ON public.review_comments;
CREATE TRIGGER trg_review_comments_define_autor
  BEFORE INSERT ON public.review_comments
  FOR EACH ROW EXECUTE FUNCTION public.review_comments_define_autor();

-- ============================================================================
-- 5) VIEWS (rodavam como dono e ignoravam o RLS)
-- ============================================================================
ALTER VIEW public.activity_log_with_profile SET (security_invoker = true);
ALTER VIEW public.client_welcome_doc_progresso SET (security_invoker = true);
ALTER VIEW public.vw_resumo_mensal SET (security_invoker = true);

-- vw_rentabilidade continua rodando como dono (lê receivables, que é só admin, e a Gestão de
-- Produção precisa ver os mesmos números). Ganha um filtro externo. A definição interna é a atual,
-- sem mudança. service_role e SQL Editor continuam enxergando, como o filtro interno já permitia.
CREATE OR REPLACE VIEW public.vw_rentabilidade WITH (security_barrier = true) AS
SELECT base.id, base.proposta_id, base.project_id, base.cliente_id, base.categoria_id, base.tipo_servico_id,
       base.icp, base.valor_vendido, base.nf_percent, base.custos_total, base.data_recebimento_negociada,
       base.status_titulo, base.data_recebido, base.origem, base.pendente_preenchimento, base.created_at,
       base.encerrado_em, base.encerrado_por, base.updated_at, base.valor_nf, base.receita_liquida,
       base.lucro_operacional, base.lucro_liquido, base.margem, base.vencido, base.valor_vendido_gravado,
       base.venda_origem
FROM (
 SELECT p.id,
    p.proposta_id,
    p.project_id,
    p.cliente_id,
    p.categoria_id,
    p.tipo_servico_id,
    p.icp,
    v.venda AS valor_vendido,
    p.nf_percent,
    p.custos_total,
    p.data_recebimento_negociada,
    p.status_titulo,
    p.data_recebido,
    p.origem,
    p.pendente_preenchimento,
    p.created_at,
    p.encerrado_em,
    p.encerrado_por,
    p.updated_at,
    round(v.venda * p.nf_percent, 2) AS valor_nf,
    round(v.venda * (1::numeric - p.nf_percent), 2) AS receita_liquida,
    round(v.venda - p.custos_total, 2) AS lucro_operacional,
    round(v.venda * (1::numeric - p.nf_percent) - p.custos_total, 2) AS lucro_liquido,
        CASE
            WHEN v.venda > 0::numeric THEN round((v.venda * (1::numeric - p.nf_percent) - p.custos_total) / v.venda, 4)
            ELSE 0::numeric
        END AS margem,
    p.status_titulo <> 'pagamento_recebido'::status_titulo AND p.data_recebimento_negociada < CURRENT_DATE AS vencido,
    p.valor_vendido AS valor_vendido_gravado,
    v.origem AS venda_origem
   FROM projetos_financeiro p
     LEFT JOIN LATERAL ( SELECT sum(COALESCE(r.valor_previsto, r.total_amount)) AS soma
           FROM receivables r
          WHERE r.budget_id = p.proposta_id AND r.status <> 'cancelado'::receivable_status) pa ON true
     CROSS JOIN LATERAL ( SELECT round(COALESCE(NULLIF(pa.soma, 0::numeric), p.valor_vendido, 0::numeric), 2)::numeric(12,2) AS venda,
                CASE
                    WHEN COALESCE(pa.soma, 0::numeric) > 0::numeric THEN 'parcelas'::text
                    ELSE 'gravado'::text
                END AS origem) v
  WHERE (get_user_role()::text = ANY (ARRAY['admin'::text, 'producao'::text])) OR (COALESCE(auth.role(), ''::text) = ANY (ARRAY[''::text, 'service_role'::text]))
) base
WHERE (SELECT public.is_equipe_interna()) OR COALESCE(auth.role(), '') IN ('', 'service_role');

-- ============================================================================
-- 6) FUNÇÕES SECURITY DEFINER QUE JÁ EXISTIAM
-- ============================================================================

-- ----------------------------------------------------------------------------
-- (A) Só equipe interna
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adicionar_parcela_fee_mensal(p_budget_id uuid, p_mes date, p_valor numeric, p_eh_adendo boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b      RECORD;
  v_prox int;
  v_mes  date := date_trunc('month', p_mes)::date;
  v_desc text;
BEGIN
  -- Acesso Freela: só equipe interna.
  IF NOT public.is_equipe_interna() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF COALESCE(p_valor, 0) <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'valor_invalido');
  END IF;

  SELECT id, project_name, client_id, active_version_id INTO b FROM budgets WHERE id = p_budget_id;
  IF b IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'orcamento_nao_encontrado'); END IF;

  SELECT COALESCE(max(parcela_numero), 0) + 1 INTO v_prox FROM receivables WHERE budget_id = p_budget_id;
  v_desc := b.project_name || ' · ' || to_char(v_mes, 'MM/YYYY') || CASE WHEN p_eh_adendo THEN ' · Adendo' ELSE '' END;

  INSERT INTO receivables (budget_id, budget_version_id, project_id, description, client_id,
                           total_amount, due_date, status, parcela_numero, parcela_total, origem)
  VALUES (b.id, b.active_version_id, (SELECT id FROM projects WHERE budget_id = b.id), v_desc, b.client_id,
          p_valor, v_mes, 'aguardando', v_prox, v_prox, 'fee_mensal');

  UPDATE receivables SET parcela_total = v_prox WHERE budget_id = p_budget_id AND origem = 'fee_mensal';

  UPDATE projetos_financeiro
  SET valor_vendido = (SELECT COALESCE(sum(total_amount), 0) FROM receivables WHERE budget_id = p_budget_id AND status <> 'cancelado'),
      updated_at = now()
  WHERE proposta_id = p_budget_id;

  RETURN jsonb_build_object('ok', true);
END; $function$;
CREATE OR REPLACE FUNCTION public.definir_fee_mensal(p_budget_id uuid, p_inicio date, p_fim date, p_valor numeric, p_adendos jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b RECORD;
  v_criadas int;
BEGIN
  -- Acesso Freela: só equipe interna.
  IF NOT public.is_equipe_interna() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF p_inicio IS NULL OR p_fim IS NULL OR p_fim < p_inicio THEN
    RETURN jsonb_build_object('ok', false, 'error', 'periodo_invalido');
  END IF;
  IF COALESCE(p_valor, 0) <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'valor_invalido');
  END IF;

  SELECT id, project_name, client_id, active_version_id INTO b FROM budgets WHERE id = p_budget_id;
  IF b IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'orcamento_nao_encontrado'); END IF;

  -- some com as parcelas ainda intocadas; o que teve recebimento permanece
  -- (mesma regra de ouro do definir_parcelamento)
  DELETE FROM receivables
  WHERE budget_id = p_budget_id AND COALESCE(received_amount, 0) = 0 AND status <> 'cancelado';

  v_criadas := public.gerar_parcelas_fee_mensal(
    b.id, b.active_version_id, (SELECT id FROM projects WHERE budget_id = b.id), b.client_id,
    b.project_name, p_inicio, p_fim, p_valor, p_adendos
  );

  IF v_criadas = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nada_gerado');
  END IF;

  UPDATE projetos_financeiro
  SET valor_vendido = (SELECT COALESCE(sum(total_amount), 0) FROM receivables WHERE budget_id = p_budget_id AND status <> 'cancelado'),
      updated_at = now()
  WHERE proposta_id = p_budget_id;

  UPDATE budget_versions
  SET payment_plan = 'fee_mensal',
      fee_mensal_inicio = p_inicio, fee_mensal_fim = p_fim,
      fee_mensal_valor = p_valor, fee_mensal_adendos = COALESCE(p_adendos, '[]'::jsonb)
  WHERE id = b.active_version_id;

  RETURN jsonb_build_object('ok', true, 'parcelas_criadas', v_criadas);
END; $function$;
CREATE OR REPLACE FUNCTION public.definir_parcelamento(p_budget_id uuid, p_plan text, p_days integer DEFAULT 30, p_entry_pct numeric DEFAULT 50, p_base date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b RECORD;
  v_total numeric;
  v_recebido numeric;
  v_saldo numeric;
  v_entrada numeric;
  v_base date := COALESCE(p_base, CURRENT_DATE);
  v_prox int;
  v_criadas int := 0;
BEGIN
  -- Acesso Freela: só equipe interna.
  IF NOT public.is_equipe_interna() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF p_plan NOT IN ('a_vista', 'entrada_saldo') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'plano_invalido');
  END IF;

  SELECT id, project_name, client_id, active_version_id INTO b FROM budgets WHERE id = p_budget_id;
  IF b IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'orcamento_nao_encontrado'); END IF;

  SELECT COALESCE(valor_vendido, 0) INTO v_total FROM projetos_financeiro WHERE proposta_id = p_budget_id;
  IF COALESCE(v_total, 0) <= 0 THEN
    SELECT COALESCE(sum(total_amount), 0) INTO v_total FROM receivables
    WHERE budget_id = p_budget_id AND status <> 'cancelado';
  END IF;

  SELECT COALESCE(sum(received_amount), 0) INTO v_recebido FROM receivables
  WHERE budget_id = p_budget_id AND status <> 'cancelado';

  v_saldo := GREATEST(COALESCE(v_total, 0) - COALESCE(v_recebido, 0), 0);
  IF v_saldo <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nada_em_aberto');
  END IF;

  -- some com as parcelas ainda intocadas; o que teve recebimento permanece
  DELETE FROM receivables
  WHERE budget_id = p_budget_id AND COALESCE(received_amount, 0) = 0 AND status <> 'cancelado';

  SELECT COALESCE(max(parcela_numero), 0) INTO v_prox FROM receivables WHERE budget_id = p_budget_id;

  IF p_plan = 'entrada_saldo' THEN
    v_entrada := round(v_saldo * COALESCE(p_entry_pct, 50) / 100, 2);
    INSERT INTO receivables (budget_id, budget_version_id, project_id, description, client_id,
                             total_amount, due_date, status, parcela_numero, parcela_total, origem)
    VALUES
      (b.id, b.active_version_id, (SELECT id FROM projects WHERE budget_id = b.id),
       b.project_name || ' · entrada', b.client_id, v_entrada, v_base, 'aguardando',
       v_prox + 1, v_prox + 2, 'proposta'),
      (b.id, b.active_version_id, (SELECT id FROM projects WHERE budget_id = b.id),
       b.project_name || ' · saldo', b.client_id, v_saldo - v_entrada,
       v_base + COALESCE(p_days, 30), 'aguardando', v_prox + 2, v_prox + 2, 'proposta');
    v_criadas := 2;
  ELSE
    INSERT INTO receivables (budget_id, budget_version_id, project_id, description, client_id,
                             total_amount, due_date, status, parcela_numero, parcela_total, origem)
    VALUES (b.id, b.active_version_id, (SELECT id FROM projects WHERE budget_id = b.id),
            b.project_name, b.client_id, v_saldo, v_base + COALESCE(p_days, 30),
            'aguardando', v_prox + 1, v_prox + 1, 'proposta');
    v_criadas := 1;
  END IF;

  -- guarda a condição na proposta, pra ficar registrado e sair no PDF
  UPDATE budget_versions
  SET payment_plan = p_plan, payment_days = COALESCE(p_days, 30),
      payment_entry_pct = CASE WHEN p_plan = 'entrada_saldo' THEN COALESCE(p_entry_pct, 50) END
  WHERE id = b.active_version_id;

  RETURN jsonb_build_object('ok', true, 'parcelas_criadas', v_criadas,
                            'saldo_distribuido', v_saldo, 'ja_recebido', v_recebido);
END; $function$;
CREATE OR REPLACE FUNCTION public.aceitar_pedido_diaria(p_pedido_id uuid, p_confirmar boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_p      RECORD;
  v_eu     uuid;
  v_dono   text;
  v_diaria uuid;
BEGIN
  -- Acesso Freela: só equipe interna.
  IF NOT public.is_equipe_interna() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT id INTO v_eu FROM app_users WHERE auth_user_id = auth.uid() AND status = 'ativo';
  IF v_eu IS NULL THEN RETURN jsonb_build_object('error','sem_permissao'); END IF;

  -- Trava a linha: dois cliques simultâneos não podem os dois passar pelo
  -- IF abaixo e criar duas diárias pro mesmo pedido.
  SELECT * INTO v_p FROM diaria_pedidos WHERE id = p_pedido_id AND estado = 'pendente' FOR UPDATE;
  IF v_p IS NULL THEN RETURN jsonb_build_object('error','nao_encontrado'); END IF;

  -- Dia que ficou ocupado entre o pedido e a resposta: avisa em vez de recusar
  -- sozinha. Duas equipes no mesmo dia acontece, e quem decide é gente.
  SELECT string_agg(DISTINCT pr.name, ', ') INTO v_dono
  FROM project_diarias pd JOIN projects pr ON pr.id = pd.project_id
  WHERE pd.data = v_p.data_desejada;
  IF v_dono IS NOT NULL AND NOT p_confirmar THEN
    RETURN jsonb_build_object('error','dia_ocupado','ocupado_por', v_dono);
  END IF;

  INSERT INTO project_diarias (project_id, nome, data, duracao_horas, local, descricao, created_by)
  VALUES (v_p.project_id,
          'Gravação pedida pelo cliente',
          v_p.data_desejada, v_p.duracao_horas, v_p.local, v_p.descricao, v_eu)
  RETURNING id INTO v_diaria;

  UPDATE diaria_pedidos
  SET estado = 'aceito', diaria_id = v_diaria, respondido_por = v_eu, respondido_em = now()
  WHERE id = p_pedido_id AND estado = 'pendente';

  RETURN jsonb_build_object('ok', true, 'diaria_id', v_diaria);
END; $function$;
CREATE OR REPLACE FUNCTION public.review_marcar_resolvido(p_comment_id uuid, p_resolvido boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user record;
BEGIN
  -- Acesso Freela: só equipe interna.
  IF NOT public.is_equipe_interna() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT id, full_name INTO v_user
  FROM app_users WHERE auth_user_id = auth.uid() AND status = 'ativo';
  IF v_user.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sem_permissao');
  END IF;

  UPDATE review_comments SET resolved = p_resolvido WHERE id = p_comment_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'comentario_nao_encontrado');
  END IF;

  RETURN jsonb_build_object('ok', true, 'resolved', p_resolvido, 'por', v_user.full_name);
END; $function$;
CREATE OR REPLACE FUNCTION public.review_decide_interna(p_token text, p_viewer_id uuid, p_decision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_link      RECORD;
  v_version   RECORD;
  v_name      text;
  v_status    text;
  v_task      uuid;
  v_admin     RECORD;
BEGIN
  -- Acesso Freela: só equipe interna.
  IF NOT public.is_equipe_interna() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF p_decision NOT IN ('aprovado', 'ajustes') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'decisao_invalida');
  END IF;

  SELECT * INTO v_link FROM review_links WHERE token = p_token AND active = true;
  IF v_link IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'link_invalido'); END IF;

  SELECT * INTO v_version
  FROM video_versions
  WHERE COALESCE(group_id, id) = COALESCE(v_link.group_id, v_link.video_version_id)
  ORDER BY versao DESC LIMIT 1;
  IF v_version IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'video_nao_encontrado'); END IF;

  -- Só vale na fase interna.
  IF v_version.status NOT IN ('EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nao_esta_em_revisao_interna');
  END IF;

  SELECT name INTO v_name FROM review_viewers WHERE id = p_viewer_id;
  v_name   := COALESCE(v_name, 'Time Lumos');
  v_status := CASE WHEN p_decision = 'aprovado' THEN 'EM_REVISAO_CLIENTE' ELSE 'ALTERACOES_INTERNAS' END;
  v_task   := v_version.task_id;

  -- Aprovação interna zera qualquer decisão antiga de cliente: o vídeo chega
  -- limpo na fase do cliente.
  UPDATE video_versions
  SET status = v_status,
      client_decision = NULL,
      client_decided_by = NULL,
      client_decided_at = NULL,
      updated_at = now()
  WHERE id = v_version.id;

  IF v_task IS NOT NULL THEN
    UPDATE project_tasks
    SET status = CASE WHEN p_decision = 'aprovado' THEN 'revisao_cliente' ELSE 'alteracoes' END
    WHERE id = v_task;
  END IF;

  FOR v_admin IN
    SELECT DISTINCT u.id
    FROM app_users u
    WHERE u.status = 'ativo'
      AND (
        u.role IN ('admin', 'atendimento')
        OR u.id = (SELECT responsavel_id FROM project_tasks WHERE id = v_task)
        OR u.id IN (SELECT user_id FROM task_collaborators WHERE task_id = v_task)
      )
  LOOP
    INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, data)
    VALUES (
      v_admin.id,
      'comentarios_cliente_video', 'producao', 'normal',
      CASE WHEN p_decision = 'aprovado' THEN 'Revisão interna aprovou ✓' ELSE 'Revisão interna pediu alterações' END,
      v_name || CASE WHEN p_decision = 'aprovado'
        THEN ' aprovou "' || v_version.file_name || '" — pronto pra enviar ao cliente.'
        ELSE ' pediu alterações em "' || v_version.file_name || '".' END,
      '/producao/projetos?projectId=' || v_version.project_id::text,
      jsonb_build_object('video_version_id', v_version.id, 'decision', p_decision, 'interna', true)
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'status', v_status, 'by', v_name, 'interna', true);
END; $function$;
CREATE OR REPLACE FUNCTION public.birthdays_today()
 RETURNS TABLE(id uuid, app_user_id uuid, full_name text, photo_url text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  -- Acesso Freela: só equipe interna.
  IF NOT public.is_equipe_interna() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT tm.id, tm.app_user_id, tm.full_name, COALESCE(au.avatar_url, tm.photo_url)
  FROM public.team_members tm
  LEFT JOIN public.app_users au ON au.id = tm.app_user_id
  WHERE tm.birth_date IS NOT NULL
    AND EXTRACT(MONTH FROM tm.birth_date) = EXTRACT(MONTH FROM (now() AT TIME ZONE 'America/Sao_Paulo'))
    AND EXTRACT(DAY   FROM tm.birth_date) = EXTRACT(DAY   FROM (now() AT TIME ZONE 'America/Sao_Paulo'));
END;
$function$;
CREATE OR REPLACE FUNCTION public.birthdays_in_month(p_month integer)
 RETURNS TABLE(full_name text, day integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  -- Acesso Freela: só equipe interna.
  IF NOT public.is_equipe_interna() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT tm.full_name, EXTRACT(DAY FROM tm.birth_date)::int
  FROM public.team_members tm
  WHERE tm.birth_date IS NOT NULL
    AND EXTRACT(MONTH FROM tm.birth_date) = p_month
  ORDER BY EXTRACT(DAY FROM tm.birth_date), tm.full_name;
END;
$function$;
-- Presença: para quem não é equipe, só não registra (o app chama sozinho a cada minuto).
CREATE OR REPLACE FUNCTION public.track_presence()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid;
BEGIN
  IF NOT public.is_equipe_interna() THEN RETURN; END IF;
  SELECT id INTO v_uid FROM app_users WHERE auth_user_id = auth.uid() AND status = 'ativo';
  IF v_uid IS NULL THEN RETURN; END IF;

  INSERT INTO presence_daily (user_id, day, minutes, last_ping_at)
  VALUES (v_uid, current_date, 1, now())
  ON CONFLICT (user_id, day) DO UPDATE SET
    minutes = presence_daily.minutes
      + CASE WHEN now() - presence_daily.last_ping_at >= interval '50 seconds' THEN 1 ELSE 0 END,
    last_ping_at = CASE WHEN now() - presence_daily.last_ping_at >= interval '50 seconds' THEN now() ELSE presence_daily.last_ping_at END;
END; $function$;
-- sincronizar_status_tarefa também roda DENTRO de review_decide (cliente aprovando ou pedindo ajuste,
-- sem login). Exigir equipe aqui quebraria a aprovação do cliente.
CREATE OR REPLACE FUNCTION public.sincronizar_status_tarefa(p_task_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE novo text;
BEGIN
  -- Acesso Freela: barra quem tem cadastro e não é equipe. Visitante e cliente do portal passam.
  IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF p_task_id IS NULL THEN RETURN NULL; END IF;
  novo := public.status_tarefa_pelos_videos(p_task_id);
  IF novo IS NULL THEN RETURN NULL; END IF;
  UPDATE project_tasks SET status = novo
  WHERE id = p_task_id AND status IS DISTINCT FROM novo;
  RETURN novo;
END; $function$;

-- ----------------------------------------------------------------------------
-- (B) Chamadas por visitante, por trigger ou por outras funções (anon continua)
-- ----------------------------------------------------------------------------
-- aprovar_orcamento e insert_budget_approval: usadas pela página pública /aprovar/:token.
CREATE OR REPLACE FUNCTION public.aprovar_orcamento(p_budget_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b RECORD;
  v_versao RECORD;
  v_custo numeric := 0;
  v_total numeric := 0;
  v_denom numeric;
  v_project uuid;
  v_nf numeric;
  v_cat uuid;
  v_plan text;
  v_dias int;
  v_entrada_pct numeric;
  v_entrada numeric;
  v_criadas int := 0;
  v_adendo jsonb;
BEGIN
  -- Acesso Freela: barra quem tem cadastro e não é equipe. Visitante e cliente do portal passam.
  IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT id, project_name, code, client_id, category, active_version_id, status
    INTO b FROM budgets WHERE id = p_budget_id;
  IF b IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'orcamento_nao_encontrado'); END IF;
  IF b.active_version_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'sem_versao_ativa'); END IF;

  SELECT * INTO v_versao FROM budget_versions WHERE id = b.active_version_id;
  v_plan := v_versao.payment_plan;
  IF v_plan = 'fee_mensal' AND (
    v_versao.fee_mensal_inicio IS NULL OR v_versao.fee_mensal_fim IS NULL
    OR v_versao.fee_mensal_valor IS NULL OR v_versao.fee_mensal_valor <= 0
    OR v_versao.fee_mensal_fim < v_versao.fee_mensal_inicio
  ) THEN
    -- fee mensal marcado mas ainda sem os números: trata como "a definir",
    -- igual a uma proposta sem nenhum plano de pagamento escolhido ainda.
    -- Nunca deixa o dinheiro sumir do radar só porque faltou preencher.
    v_plan := NULL;
  END IF;

  IF v_plan = 'fee_mensal' THEN
    -- fee mensal: o valor vendido é a soma do cronograma (fixo × meses +
    -- adendos) — é o que foi contratado de verdade, não a fórmula de
    -- margem (que não se aplica a um valor fixo recorrente).
    IF EXISTS (SELECT 1 FROM receivables WHERE budget_id = p_budget_id AND origem = 'fee_mensal') THEN
      -- Já existe cronograma real (aprovação anterior, ou o Financeiro
      -- configurou/estendeu depois) — usa a soma de verdade, nunca
      -- recalcula da proposta, pra não desfazer extensão/adendo que o
      -- Financeiro já tiver feito.
      SELECT COALESCE(sum(total_amount), 0) INTO v_total
      FROM receivables WHERE budget_id = p_budget_id AND origem = 'fee_mensal' AND status <> 'cancelado';
    ELSE
      v_total := COALESCE(v_versao.fee_mensal_valor, 0) * GREATEST(
        (extract(year from v_versao.fee_mensal_fim)::int - extract(year from v_versao.fee_mensal_inicio)::int) * 12
        + (extract(month from v_versao.fee_mensal_fim)::int - extract(month from v_versao.fee_mensal_inicio)::int) + 1,
        0);
      FOR v_adendo IN SELECT * FROM jsonb_array_elements(COALESCE(v_versao.fee_mensal_adendos, '[]'::jsonb))
      LOOP
        IF NOT (v_adendo->>'mes' ~ '^\d{4}-\d{2}$') OR COALESCE((v_adendo->>'valor')::numeric, 0) <= 0 THEN
          CONTINUE;
        END IF;
        v_total := v_total + COALESCE((v_adendo->>'valor')::numeric, 0);
      END LOOP;
    END IF;
  ELSE
    -- valor de venda pela mesma fórmula do app:
    -- conta antiga: custo / (1 - margem) - desconto.
    -- conta nova (imposto_reajusta_preco): custo / (1 - margem - imposto) - desconto.
    SELECT COALESCE(sum(unit_cost * quantity), 0) INTO v_custo
    FROM budget_items WHERE version_id = b.active_version_id;
    IF v_custo > 0 THEN
      IF COALESCE(v_versao.imposto_reajusta_preco, false) THEN
        v_denom := GREATEST(1 - COALESCE(v_versao.margin_pct, 0) - COALESCE(v_versao.nf_pct, 0), 0.05);
      ELSE
        v_denom := GREATEST(1 - COALESCE(v_versao.margin_pct, 0), 0.05);
      END IF;
      -- Em centavos: a parcela e o valor_vendido nascem iguais (antes a parcela guardava casas longas, ex.: 6000,004528).
      v_total := round(GREATEST(v_custo / v_denom - COALESCE(v_versao.discount_value, 0), 0), 2);
    END IF;
  END IF;

  -- projeto (idempotente)
  SELECT id INTO v_project FROM projects WHERE budget_id = p_budget_id;
  IF v_project IS NULL THEN
    INSERT INTO projects (name, code, budget_id, client_id)
    VALUES (b.project_name, b.code, b.id, b.client_id)
    RETURNING id INTO v_project;
  ELSIF b.code IS NOT NULL THEN
    UPDATE projects SET code = b.code
    WHERE id = v_project AND (code IS NULL OR code IN ('', '----'));
  END IF;

  -- parcelas conforme a condição de pagamento da proposta.
  -- Condição pode não estar definida ainda (acontece: fecha o projeto e o
  -- combinado de pagamento vem depois). Nesse caso nasce UMA parcela com o
  -- valor cheio e SEM vencimento, marcada como "a definir": o dinheiro não
  -- some do radar, e o financeiro define o parcelamento quando souber.
  v_dias := COALESCE(v_versao.payment_days, 30);
  v_entrada_pct := COALESCE(v_versao.payment_entry_pct, 50);

  -- O gatilho legado budgets_approval_trigger (só existe em produção) cria, ao gravar status='aprovado', uma parcela
  -- PLACEHOLDER de R$ 0 ("o front atualiza com o valor real"), e o front não atualiza mais. Como as parcelas só nascem
  -- quando NÃO existe nenhuma, esse R$ 0 ficava para sempre (#279, #286, #287, #292: R$ 40.147,80 fora do A Receber).
  -- Apaga só esse placeholder: aguardando, zerado, nada recebido e sem número de parcela. Nunca toca em parcela real.
  IF v_total > 0 THEN
    DELETE FROM receivables
    WHERE budget_id = p_budget_id AND status = 'aguardando'
      AND COALESCE(total_amount, 0) = 0 AND COALESCE(received_amount, 0) = 0 AND parcela_numero IS NULL;
  END IF;

  IF v_total > 0 AND NOT EXISTS (SELECT 1 FROM receivables WHERE budget_id = p_budget_id) THEN
    IF v_plan = 'fee_mensal' THEN
      v_criadas := public.gerar_parcelas_fee_mensal(
        b.id, b.active_version_id, v_project, b.client_id, b.project_name,
        v_versao.fee_mensal_inicio, v_versao.fee_mensal_fim,
        v_versao.fee_mensal_valor, v_versao.fee_mensal_adendos
      );
      IF v_criadas = 0 THEN
        -- fee mensal mal configurado (datas/valor faltando): não deixa o
        -- dinheiro sumir do radar, nasce "a definir" igual ao plano nulo.
        INSERT INTO receivables (budget_id, budget_version_id, project_id, description, client_id,
                                 total_amount, due_date, status, parcela_numero, parcela_total, origem)
        VALUES (b.id, b.active_version_id, v_project, b.project_name, b.client_id,
                v_total, NULL, 'aguardando', 1, 1, 'proposta');
        v_criadas := 1;
      END IF;
    ELSIF v_plan IS NULL THEN
      INSERT INTO receivables (budget_id, budget_version_id, project_id, description, client_id,
                               total_amount, due_date, status, parcela_numero, parcela_total, origem)
      VALUES (b.id, b.active_version_id, v_project, b.project_name, b.client_id,
              v_total, NULL, 'aguardando', 1, 1, 'proposta');
      v_criadas := 1;
    ELSIF v_plan = 'entrada_saldo' THEN
      v_entrada := round(v_total * v_entrada_pct / 100, 2);
      INSERT INTO receivables (budget_id, budget_version_id, project_id, description, client_id,
                               total_amount, due_date, status, parcela_numero, parcela_total, origem)
      VALUES
        (b.id, b.active_version_id, v_project, b.project_name || ' · entrada', b.client_id,
         v_entrada, CURRENT_DATE, 'aguardando', 1, 2, 'proposta'),
        (b.id, b.active_version_id, v_project, b.project_name || ' · saldo', b.client_id,
         v_total - v_entrada, CURRENT_DATE + v_dias, 'aguardando', 2, 2, 'proposta');
      v_criadas := 2;
    ELSE
      INSERT INTO receivables (budget_id, budget_version_id, project_id, description, client_id,
                               total_amount, due_date, status, parcela_numero, parcela_total, origem)
      VALUES (b.id, b.active_version_id, v_project, b.project_name, b.client_id,
              v_total, CURRENT_DATE + v_dias, 'aguardando', 1, 1, 'proposta');
      v_criadas := 1;
    END IF;
  END IF;

  -- registro financeiro do projeto
  SELECT nf_percent INTO v_nf FROM config_financeiro WHERE id = 1;
  SELECT id INTO v_cat FROM categorias
  WHERE lower(nome) = lower(b.category::text) LIMIT 1;

  IF EXISTS (SELECT 1 FROM projetos_financeiro WHERE proposta_id = p_budget_id) THEN
    UPDATE projetos_financeiro
    -- Já existem parcelas? Então o vendido é o que foi contratado (a soma delas), nunca o preço ao vivo da proposta.
    -- Antes, cada salvamento de um orçamento aprovado reescrevia valor_vendido com o preço atual sem tocar nas parcelas.
    SET project_id = v_project,
        valor_vendido = COALESCE(
          (SELECT NULLIF(sum(COALESCE(r.valor_previsto, r.total_amount)), 0)
             FROM receivables r WHERE r.budget_id = p_budget_id AND r.status <> 'cancelado'),
          v_total),
        updated_at = now()
    WHERE proposta_id = p_budget_id;
  ELSE
    INSERT INTO projetos_financeiro (proposta_id, project_id, cliente_id, categoria_id,
                                     valor_vendido, nf_percent, custos_total, status_titulo,
                                     origem, pendente_preenchimento)
    VALUES (p_budget_id, v_project, b.client_id, v_cat, v_total, COALESCE(v_nf, 0.18), 0,
            'emitir_nf', 'auto_aprovacao', true);
  END IF;

  -- o orçamento fica aprovado no mesmo movimento
  UPDATE budgets SET status = 'aprovado' WHERE id = p_budget_id AND status IS DISTINCT FROM 'aprovado';

  RETURN jsonb_build_object('ok', true, 'project_id', v_project,
                            'valor', v_total, 'parcelas_criadas', v_criadas);
END; $function$;
CREATE OR REPLACE FUNCTION public.insert_budget_approval(p_version_id uuid, p_approved boolean, p_approver_name text DEFAULT NULL::text, p_approver_notes text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  -- Acesso Freela: barra quem tem cadastro e não é equipe. Visitante e cliente do portal passam.
  IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  INSERT INTO budget_approvals (version_id, approved, approver_name, approver_notes)
  VALUES (p_version_id, p_approved, p_approver_name, p_approver_notes);
END;
$function$;
-- Estas três rodam por dentro do portal do cliente e de triggers disparados por ele
-- (get_client_portal_v2, pedido de diária, decisão sobre o vídeo): o cliente logado precisa passar.
CREATE OR REPLACE FUNCTION public.fn_sync_cobranca_diaria(p_project_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_projeto text;
  m RECORD;
BEGIN
  -- Acesso Freela: barra quem tem cadastro e não é equipe. Visitante e cliente do portal passam.
  IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF p_project_id IS NULL THEN RETURN; END IF;
  SELECT name INTO v_projeto FROM projects WHERE id = p_project_id;

  -- Quem saiu da escala de todas as diárias: cobrança agendada cancela.
  UPDATE nota_requests nr SET status = 'cancelada', updated_at = now()
  WHERE nr.project_id = p_project_id AND nr.origem = 'diaria' AND nr.status = 'agendada'
    AND NOT EXISTS (
      SELECT 1 FROM diaria_members dm
      JOIN project_diarias d ON d.id = dm.diaria_id
      WHERE d.project_id = p_project_id AND dm.freela_id = nr.fornecedor_id
    );

  -- Cada fornecedor escalado: âncora na última diária DELE com data.
  FOR m IN
    SELECT dm.freela_id,
           max(d.data) AS ultima,
           (array_agg(dm.funcao ORDER BY d.data DESC NULLS LAST) FILTER (WHERE NULLIF(trim(dm.funcao), '') IS NOT NULL))[1] AS funcao
    FROM diaria_members dm
    JOIN project_diarias d ON d.id = dm.diaria_id
    WHERE d.project_id = p_project_id AND dm.freela_id IS NOT NULL
    GROUP BY dm.freela_id
  LOOP
    IF m.ultima IS NULL THEN
      -- só diárias sem data: nada pra cobrar ainda
      UPDATE nota_requests SET status = 'cancelada', updated_at = now()
      WHERE fornecedor_id = m.freela_id AND project_id = p_project_id
        AND origem = 'diaria' AND status = 'agendada';
      CONTINUE;
    END IF;

    UPDATE nota_requests
    SET data_servico = m.ultima,
        enviar_em    = m.ultima + 28,
        pagar_em     = m.ultima + 35,
        updated_at   = now()
    WHERE fornecedor_id = m.freela_id AND project_id = p_project_id
      AND origem = 'diaria' AND status = 'agendada'
      AND data_servico IS DISTINCT FROM m.ultima;

    IF NOT EXISTS (
      SELECT 1 FROM nota_requests
      WHERE fornecedor_id = m.freela_id AND project_id = p_project_id
        AND status IN ('agendada', 'email_enviado')
    ) AND NOT EXISTS (
      SELECT 1 FROM nota_requests
      WHERE fornecedor_id = m.freela_id AND project_id = p_project_id
        AND status IN ('nota_recebida', 'paga') AND data_servico >= m.ultima
    ) THEN
      INSERT INTO nota_requests
        (fornecedor_id, project_id, descricao, valor, data_servico, enviar_em, pagar_em, origem)
      VALUES (
        m.freela_id, p_project_id,
        COALESCE(m.funcao, 'Diárias de produção') || COALESCE(' · ' || v_projeto, ''),
        NULL, m.ultima, m.ultima + 28, m.ultima + 35, 'diaria'
      );
    END IF;
  END LOOP;
END; $function$;
CREATE OR REPLACE FUNCTION public.automacao_ativa(p_chave text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v boolean;
BEGIN
  -- Acesso Freela: barra quem tem cadastro e não é equipe. Visitante e cliente do portal passam.
  IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
BEGIN
  SELECT ativa INTO v FROM automacoes WHERE chave = p_chave;
  -- Chave que não está na tabela é tratada como ligada (regra 2).
  RETURN COALESCE(v, true);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'automacao_ativa(%) falhou, seguindo como ligada: %', p_chave, SQLERRM;
  RETURN true;
END;
END; $function$;
CREATE OR REPLACE FUNCTION public.automacao_config(p_chave text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  -- Acesso Freela: barra quem tem cadastro e não é equipe. Visitante e cliente do portal passam.
  IF public.is_cadastro_sem_acesso() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
BEGIN
  SELECT config INTO v FROM automacoes WHERE chave = p_chave;
  RETURN COALESCE(v, '{}'::jsonb);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'automacao_config(%) falhou, seguindo sem ajuste: %', p_chave, SQLERRM;
  RETURN '{}'::jsonb;
END;
END; $function$;
-- Ninguém chama create_notification por dentro: aqui vale a regra estrita.
CREATE OR REPLACE FUNCTION public.create_notification(p_user_id uuid, p_event_type text, p_category text, p_title text, p_body text DEFAULT NULL::text, p_link text DEFAULT NULL::text, p_priority text DEFAULT 'normal'::text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_pref boolean;
  v_id uuid;
BEGIN
  -- Acesso Freela: logado, só equipe interna.
  IF auth.uid() IS NOT NULL AND NOT public.is_equipe_interna() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT in_app INTO v_pref
  FROM notification_preferences
  WHERE user_id = p_user_id AND event_type = p_event_type;

  IF v_pref IS FALSE THEN
    RETURN NULL;
  END IF;

  INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, data)
  VALUES (p_user_id, p_event_type, p_category, p_priority, p_title, p_body, p_link, p_data)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

-- ----------------------------------------------------------------------------
-- (C) Só cron ou service_role
-- ----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.check_task_deadlines() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_task_deadlines() TO service_role;
REVOKE EXECUTE ON FUNCTION public.gerar_payables_custos_fixos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gerar_payables_custos_fixos() TO service_role;
REVOKE EXECUTE ON FUNCTION public.notify_client_comments() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_client_comments() TO service_role;
REVOKE EXECUTE ON FUNCTION public.notify_prazo_amanha() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_prazo_amanha() TO service_role;
REVOKE EXECUTE ON FUNCTION public.retry_pending_transcode() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retry_pending_transcode() TO service_role;
REVOKE EXECUTE ON FUNCTION public.backfill_revisores_fixos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_revisores_fixos() TO service_role;
REVOKE EXECUTE ON FUNCTION public.confirm_user_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_user_email(text) TO service_role;

-- ----------------------------------------------------------------------------
-- (D) Funções de link público: freela logado não usa (visitante e cliente seguem iguais)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_review(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l record; g uuid; v record; v_versoes jsonb; result jsonb;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM review_links WHERE token = p_token AND active = true;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','invalid'); END IF;
  g := COALESCE(l.group_id, (SELECT group_id FROM video_versions WHERE id = l.video_version_id));

  SELECT vv.*, p.name AS project_name, t.titulo AS task_title INTO v
  FROM video_versions vv JOIN projects p ON p.id = vv.project_id
  LEFT JOIN project_tasks t ON t.id = vv.task_id
  WHERE vv.group_id = g ORDER BY vv.versao DESC LIMIT 1;
  IF v.id IS NULL THEN RETURN jsonb_build_object('error','invalid'); END IF;

  -- Fase interna: o cliente não vê nada, nem o nome do arquivo.
  IF v.status IN ('EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS') THEN
    RETURN jsonb_build_object('error', 'em_revisao_interna');
  END IF;

  -- Uma lista só, usada pelo seletor de versões E pelo histórico. Antes o
  -- histórico era montado por conta própria; duas consultas contando a mesma
  -- história é como nasce divergência.
  SELECT jsonb_agg(x ORDER BY (x->>'versao')::int DESC) INTO v_versoes
  FROM (
    SELECT jsonb_build_object(
      'id', vv2.id, 'versao', vv2.versao, 'file_name', vv2.file_name,
      'created_at', vv2.created_at, 'status', vv2.status,
      'width', vv2.width, 'height', vv2.height, 'duration_ms', vv2.duration_ms,
      'size_bytes', vv2.size_bytes, 'mime_type', vv2.mime_type,
      'stream_hls', vv2.stream_hls, 'stream_status', vv2.stream_status,
      'comments', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', c.id, 'author_name', c.author_name, 'is_team', c.is_team, 'viewer_id', c.viewer_id,
          'timecode_ms', c.timecode_ms, 'body', c.body, 'resolved', c.resolved,
          'created_at', c.created_at, 'edited_at', c.edited_at,
          'annotations', COALESCE((SELECT jsonb_agg(jsonb_build_object('type', a.type, 'data', a.data))
                                   FROM review_annotations a WHERE a.comment_id = c.id), '[]'::jsonb)
        ) ORDER BY c.timecode_ms)
        FROM review_comments c
        WHERE c.video_version_id = vv2.id AND c.is_team = false
      ), '[]'::jsonb)
    ) AS x
    FROM video_versions vv2
    WHERE vv2.group_id = g
      AND (
        vv2.status NOT IN ('EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS')
        OR EXISTS (SELECT 1 FROM review_comments c2
                   WHERE c2.video_version_id = vv2.id AND c2.is_team = false)
      )
  ) t;
  v_versoes := COALESCE(v_versoes, '[]'::jsonb);

  SELECT jsonb_build_object(
    'link', jsonb_build_object('token', l.token, 'watermark', l.watermark, 'allow_download', l.allow_download),
    'video', jsonb_build_object(
      'id', v.id, 'versao', v.versao, 'file_name', v.file_name, 'status', v.status,
      'project_name', v.project_name, 'task_title', v.task_title, 'width', v.width, 'height', v.height,
      'duration_ms', v.duration_ms, 'size_bytes', v.size_bytes, 'mime_type', v.mime_type,
      'fps', v.fps, 'created_at', v.created_at,
      'client_decision', v.client_decision, 'client_decided_by', v.client_decided_by,
      'client_decided_at', v.client_decided_at,
      'stream_hls', v.stream_hls, 'stream_status', v.stream_status),
    'versoes', v_versoes,
    'comments', COALESCE((
      SELECT e->'comments' FROM jsonb_array_elements(v_versoes) e
      WHERE (e->>'id') = v.id::text
    ), '[]'::jsonb),

    -- Histórico: o que o cliente pediu nas outras versões. Continua saindo daqui
    -- porque a página ainda o mostra em bloco, agrupado por versão.
    'historico', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'versao', (e->>'versao')::int,
        'criada_em', e->>'created_at',
        'comments', e->'comments'
      ) ORDER BY (e->>'versao')::int DESC)
      FROM jsonb_array_elements(v_versoes) e
      WHERE (e->>'id') <> v.id::text AND jsonb_array_length(e->'comments') > 0
    ), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END; $function$;
CREATE OR REPLACE FUNCTION public.review_identify(p_token text, p_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l_id uuid; v_id uuid; v_nome text := trim(COALESCE(p_name, ''));
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT id INTO l_id FROM review_links WHERE token = p_token AND active = true;
  IF l_id IS NULL THEN RAISE EXCEPTION 'link inválido'; END IF;
  IF char_length(v_nome) < 1 OR char_length(v_nome) > 80 THEN RAISE EXCEPTION 'nome inválido'; END IF;
  IF (SELECT count(*) FROM review_viewers
      WHERE review_link_id = l_id AND first_seen > now() - interval '1 hour') >= 60 THEN
    RAISE EXCEPTION 'muitas identificações neste link, tente mais tarde';
  END IF;
  INSERT INTO review_viewers (review_link_id, name) VALUES (l_id, v_nome) RETURNING id INTO v_id;
  RETURN v_id;
END; $function$;
CREATE OR REPLACE FUNCTION public.review_add_comment(p_token text, p_viewer_id uuid, p_timecode_ms integer, p_body text, p_annotations jsonb DEFAULT '[]'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l record; g uuid; vv_id uuid; vv_status text; c_id uuid; a jsonb; v_viewer uuid;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM review_links WHERE token = p_token AND active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'link inválido'; END IF;
  g := COALESCE(l.group_id, (SELECT group_id FROM video_versions WHERE id = l.video_version_id));
  SELECT id, status INTO vv_id, vv_status FROM video_versions WHERE group_id = g ORDER BY versao DESC LIMIT 1;
  IF vv_id IS NULL THEN RAISE EXCEPTION 'sem versão'; END IF;

  IF vv_status IN ('EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS') THEN
    RAISE EXCEPTION 'vídeo em revisão interna';
  END IF;
  IF char_length(COALESCE(p_body, '')) > 4000 THEN RAISE EXCEPTION 'comentário longo demais'; END IF;
  IF jsonb_typeof(COALESCE(p_annotations, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(COALESCE(p_annotations, '[]'::jsonb)) > 50
     OR pg_column_size(COALESCE(p_annotations, '[]'::jsonb)) > 200000 THEN
    RAISE EXCEPTION 'anotações inválidas';
  END IF;

  SELECT id INTO v_viewer FROM review_viewers WHERE id = p_viewer_id AND review_link_id = l.id;

  IF (SELECT count(*) FROM review_comments
      WHERE video_version_id = vv_id AND is_team = false AND created_at > now() - interval '10 minutes') >= 600
     OR (v_viewer IS NOT NULL AND (SELECT count(*) FROM review_comments
      WHERE viewer_id = v_viewer AND created_at > now() - interval '10 minutes') >= 200) THEN
    RAISE EXCEPTION 'muitos comentários em pouco tempo, tente de novo em alguns minutos';
  END IF;

  INSERT INTO review_comments (video_version_id, viewer_id, author_name, is_team, timecode_ms, body)
  SELECT vv_id, v_viewer, COALESCE(rv.name, 'Cliente'), false, GREATEST(p_timecode_ms, 0), COALESCE(p_body, '')
  FROM (SELECT name FROM review_viewers WHERE id = v_viewer) rv
  RETURNING id INTO c_id;

  IF c_id IS NULL THEN
    INSERT INTO review_comments (video_version_id, author_name, timecode_ms, body)
    VALUES (vv_id, 'Cliente', GREATEST(p_timecode_ms, 0), COALESCE(p_body, '')) RETURNING id INTO c_id;
  END IF;

  FOR a IN SELECT * FROM jsonb_array_elements(COALESCE(p_annotations, '[]'::jsonb)) LOOP
    INSERT INTO review_annotations (comment_id, type, data)
    VALUES (c_id, COALESCE(a->>'type','draw'), COALESCE(a->'data','{}'::jsonb));
  END LOOP;
  RETURN c_id;
END; $function$;
CREATE OR REPLACE FUNCTION public.review_update_comment(p_token text, p_viewer_id uuid, p_comment_id uuid, p_body text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l record; n integer;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF p_viewer_id IS NULL THEN RAISE EXCEPTION 'sem identificação'; END IF;
  IF char_length(COALESCE(p_body, '')) > 4000 THEN RAISE EXCEPTION 'comentário longo demais'; END IF;
  SELECT * INTO l FROM review_links WHERE token = p_token AND active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'link inválido'; END IF;

  UPDATE review_comments
  SET body = COALESCE(p_body, ''), edited_at = now()
  WHERE id = p_comment_id
    AND viewer_id = p_viewer_id
    AND is_team = false;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'comentário não é seu'; END IF;
  RETURN true;
END; $function$;
CREATE OR REPLACE FUNCTION public.review_delete_comment(p_token text, p_viewer_id uuid, p_comment_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE l record; n integer;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF p_viewer_id IS NULL THEN RAISE EXCEPTION 'sem identificação'; END IF;
  SELECT * INTO l FROM review_links WHERE token = p_token AND active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'link inválido'; END IF;

  DELETE FROM review_comments
  WHERE id = p_comment_id AND viewer_id = p_viewer_id AND is_team = false;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'comentário não é seu'; END IF;
  RETURN true;
END; $function$;
CREATE OR REPLACE FUNCTION public.review_decide(p_token text, p_viewer_id uuid, p_decision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_link      RECORD;
  v_version   RECORD;
  v_name      text;
  v_status    text;
  v_task      uuid;
  v_proj      uuid;
  v_file      text;
  v_admin     RECORD;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF p_decision NOT IN ('aprovado', 'ajustes') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'decisao_invalida');
  END IF;

  SELECT * INTO v_link FROM review_links WHERE token = p_token AND active = true;
  IF v_link IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'link_invalido'); END IF;

  SELECT * INTO v_version
  FROM video_versions
  WHERE COALESCE(group_id, id) = COALESCE(v_link.group_id, v_link.video_version_id)
  ORDER BY versao DESC LIMIT 1;
  IF v_version IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'video_nao_encontrado'); END IF;

  IF v_version.status IN ('EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'em_revisao_interna');
  END IF;

  SELECT name INTO v_name FROM review_viewers WHERE id = p_viewer_id AND review_link_id = v_link.id;
  v_name   := COALESCE(v_name, 'Cliente');
  v_status := CASE WHEN p_decision = 'aprovado' THEN 'APROVADO' ELSE 'ALTERACOES_CLIENTE' END;
  v_task   := v_version.task_id;
  v_proj   := v_version.project_id;
  v_file   := v_version.file_name;

  UPDATE video_versions
  SET status = v_status,
      client_decision = p_decision,
      client_decided_by = v_name,
      client_decided_at = now(),
      updated_at = now()
  WHERE id = v_version.id;

  PERFORM public.sincronizar_status_tarefa(v_task);

  FOR v_admin IN
    SELECT DISTINCT u.id
    FROM app_users u
    WHERE u.status = 'ativo'
      AND (
        u.role IN ('admin', 'atendimento')
        OR u.id = (SELECT responsavel_id FROM project_tasks WHERE id = v_task)
        OR u.id IN (SELECT user_id FROM task_collaborators WHERE task_id = v_task)
      )
  LOOP
    INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, data)
    VALUES (
      v_admin.id,
      CASE WHEN p_decision = 'aprovado' THEN 'video_aprovado_cliente' ELSE 'video_ajustes_cliente' END,
      'producao',
      'high',
      CASE WHEN p_decision = 'aprovado' THEN 'Cliente aprovou um vídeo 🎉' ELSE 'Cliente pediu ajustes' END,
      v_name || CASE WHEN p_decision = 'aprovado' THEN ' aprovou "' ELSE ' pediu ajustes em "' END || COALESCE(v_file, 'vídeo') || '".',
      '/producao/projetos?projectId=' || COALESCE(v_proj::text, '') || '&tab=entregas',
      jsonb_build_object('video_version_id', v_version.id, 'project_id', v_proj, 'decision', p_decision)
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'status', v_status, 'by', v_name);
END; $function$;
CREATE OR REPLACE FUNCTION public.get_client_portal_v2(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_portal    RECORD;
  v_client    RECORD;
  v_client_id uuid;
  v_abrir     uuid := NULL;
  v_avisar    boolean := false;
  v_fin       jsonb := NULL;
  v_result    jsonb;
  u           RECORD;
  v_email     text;
  v_pessoa_id    uuid := NULL;
  v_pessoa_nome  text := NULL;
  v_pessoa_email text := NULL;
  v_restrito     boolean := false;
  c_visiveis  text[] := ARRAY['EM_REVISAO_CLIENTE', 'ALTERACOES_CLIENTE', 'APROVADO'];
  c_mes       date := date_trunc('month', current_date)::date;
  b_escopo     boolean;
  b_cronograma boolean;
  b_arquivos   boolean;
  b_atividade  boolean;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_portal FROM client_portals WHERE token = p_token AND active = true;

  IF v_portal IS NULL THEN RETURN jsonb_build_object('error', 'invalid'); END IF;

  b_escopo     := COALESCE((v_portal.blocks ->> 'escopo')::boolean, true);
  b_cronograma := COALESCE((v_portal.blocks ->> 'cronograma')::boolean, true);
  b_arquivos   := COALESCE((v_portal.blocks ->> 'arquivos')::boolean, true);
  b_atividade  := COALESCE((v_portal.blocks ->> 'atividade')::boolean, true);

  SELECT id, name INTO v_client FROM clients WHERE id = v_portal.client_id;
  IF v_client IS NULL THEN RETURN jsonb_build_object('error', 'invalid'); END IF;

  IF v_portal.exige_login THEN
    v_email := lower(COALESCE(auth.jwt() ->> 'email', ''));
    IF v_email = '' THEN
      RETURN jsonb_build_object('error', 'precisa_login',
                                'cliente', jsonb_build_object('nome', v_client.name));
    END IF;
    SELECT id, nome, email INTO v_pessoa_id, v_pessoa_nome, v_pessoa_email
    FROM client_users
    WHERE client_id = v_client.id AND lower(email) = v_email AND ativo;
    IF v_pessoa_id IS NULL THEN
      RETURN jsonb_build_object('error', 'sem_acesso',
                                'cliente', jsonb_build_object('nome', v_client.name));
    END IF;
    UPDATE client_users SET auth_user_id = auth.uid(), last_login_at = now()
    WHERE id = v_pessoa_id;
    v_restrito := EXISTS (SELECT 1 FROM client_user_projects WHERE client_user_id = v_pessoa_id);
  END IF;

  v_avisar := public.automacao_ativa('cliente_abriu_portal_avisa')
              AND (v_portal.last_opened_at IS NULL
                   OR v_portal.last_opened_at < now() - interval '60 minutes');
  IF v_avisar THEN
    FOR u IN
      SELECT DISTINCT a.id FROM app_users a
      WHERE a.status = 'ativo'
        AND (a.role IN ('admin', 'atendimento') OR a.id = ANY(v_portal.contact_user_ids))
    LOOP
      INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, data)
      VALUES (
        u.id, 'cliente_abriu_link', 'producao', 'normal',
        'Cliente abriu o portal 👀',
        COALESCE(v_pessoa_nome, v_pessoa_email, v_client.name) || ' abriu o portal.',
        '/producao',
        jsonb_build_object('client_portal_id', v_portal.id, 'client_id', v_client.id)
      );
    END LOOP;
  END IF;
  UPDATE client_portals
  SET last_opened_at = now(), opened_count = opened_count + 1
  WHERE id = v_portal.id
    AND (last_opened_at IS NULL OR last_opened_at < now() - interval '30 minutes');

  INSERT INTO review_links (video_version_id, group_id)
  SELECT DISTINCT ON (vv.group_id) vv.id, vv.group_id
  FROM video_versions vv
  JOIN projects p ON p.id = vv.project_id
  WHERE p.client_id = v_client.id
    AND vv.status = ANY(c_visiveis)
    AND NOT EXISTS (SELECT 1 FROM review_links rl WHERE rl.group_id = vv.group_id AND rl.active = true)
  ORDER BY vv.group_id, vv.versao DESC;

  IF v_portal.show_financeiro THEN
    SELECT jsonb_build_object(
      'em_dia', NOT EXISTS (
        SELECT 1 FROM receivables r
        JOIN projects p ON p.budget_id = r.budget_id
        WHERE p.client_id = v_client.id
          AND r.status NOT IN ('recebido', 'cancelado')
          AND r.due_date IS NOT NULL AND r.due_date < current_date
          AND (NOT v_restrito OR p.id IN (
                SELECT cup.project_id FROM client_user_projects cup WHERE cup.client_user_id = v_pessoa_id))
      ),
      'proximo_vencimento', (
        SELECT MIN(r.due_date) FROM receivables r
        JOIN projects p ON p.budget_id = r.budget_id
        WHERE p.client_id = v_client.id
          AND r.status NOT IN ('recebido', 'cancelado')
          AND r.due_date IS NOT NULL AND r.due_date >= current_date
          AND (NOT v_restrito OR p.id IN (
                SELECT cup.project_id FROM client_user_projects cup WHERE cup.client_user_id = v_pessoa_id))
      )
    ) INTO v_fin;
  END IF;

  SELECT jsonb_build_object(
    'cliente', jsonb_build_object('nome', v_client.name),
    'portal', jsonb_build_object('show_financeiro', v_portal.show_financeiro,
                                 'blocks', v_portal.blocks,
                                 'exige_login', v_portal.exige_login),
    'voce', CASE WHEN v_pessoa_id IS NULL THEN NULL ELSE
      jsonb_build_object('nome', COALESCE(v_pessoa_nome, split_part(v_pessoa_email, '@', 1)),
                         'email', v_pessoa_email) END,
    'abrir_projeto', v_abrir,
    'projetos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'nome', p.name, 'code', p.code, 'status', p.status,
        'data_inicio', p.data_inicio, 'data_fim', p.data_fim,
        'entregas', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'file_name', e.file_name, 'versao', e.versao, 'status', e.status,
            'largura', e.width, 'altura', e.height,
            'client_decision', e.client_decision,
            'client_decided_by', e.client_decided_by,
            'client_decided_at', e.client_decided_at,
            'entregue_em', COALESCE(e.entregue_em, e.uploaded_at, e.created_at),
            'review_token', (
              SELECT rl.token FROM review_links rl
              WHERE rl.group_id = e.group_id AND rl.active = true
              ORDER BY rl.created_at DESC LIMIT 1
            ),
            'allow_download', COALESCE((
              SELECT rl.allow_download FROM review_links rl
              WHERE rl.group_id = e.group_id AND rl.active = true
              ORDER BY rl.created_at DESC LIMIT 1
            ), false)
          ) ORDER BY COALESCE(e.entregue_em, e.created_at) DESC)
          FROM (
            SELECT DISTINCT ON (vv.group_id) vv.*
            FROM video_versions vv
            WHERE vv.project_id = p.id AND vv.status = ANY(c_visiveis)
            ORDER BY vv.group_id, vv.versao DESC
          ) e
        ), '[]'::jsonb),
        'cronograma', CASE WHEN NOT b_cronograma THEN '[]'::jsonb ELSE COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'etapa', c.etapa, 'n', c.n, 'inicio', c.inicio, 'fim', c.fim, 'prazo_cliente', c.prazo))
          FROM (
            SELECT CASE WHEN status = 'revisao_interna' THEN 'em_progresso' ELSE status END AS etapa,
                   count(*) AS n, min(data_inicio) AS inicio,
                   max(data_fim) AS fim, min(data_entrega_cliente) AS prazo
            FROM project_tasks
            WHERE project_id = p.id AND deleted_at IS NULL
              AND status IN ('roteiro', 'captacao', 'em_progresso', 'revisao_interna',
                             'revisao_cliente', 'alteracoes', 'concluido', 'entregue')
            GROUP BY 1
          ) c
        ), '[]'::jsonb) END,
        'stages', CASE WHEN NOT b_cronograma THEN '{}'::jsonb ELSE (
          SELECT COALESCE(jsonb_object_agg(s.etapa, s.n), '{}'::jsonb)
          FROM (
            SELECT CASE WHEN status = 'revisao_interna' THEN 'em_progresso' ELSE status END AS etapa,
                   count(*) AS n
            FROM project_tasks
            WHERE project_id = p.id AND deleted_at IS NULL
              AND status IN ('roteiro', 'captacao', 'em_progresso', 'revisao_interna',
                             'revisao_cliente', 'alteracoes', 'concluido', 'entregue')
            GROUP BY 1
          ) s
        ) END,
        'escopo', CASE WHEN NOT b_escopo THEN '[]'::jsonb ELSE COALESCE((
          SELECT jsonb_agg(jsonb_build_object('rotulo', x.rotulo, 'meta', x.meta, 'realizado', x.realizado))
          FROM escopo_do_mes(p.id, c_mes) x
          WHERE x.periodo = 'mes'
        ), '[]'::jsonb) END,
        'arquivos', CASE WHEN NOT b_arquivos THEN '[]'::jsonb ELSE COALESCE((
          SELECT jsonb_agg(jsonb_build_object('name', d.name, 'url', d.url, 'kind', d.kind) ORDER BY d.created_at DESC)
          FROM project_documents d
          WHERE d.project_id = p.id AND d.tag = 'entrega'
        ), '[]'::jsonb) END
      ) ORDER BY (p.status = 'concluido'), p.created_at DESC)
      FROM projects p
      WHERE p.client_id = v_client.id
        AND p.portal_visivel
        AND (p.status <> 'concluido' OR p.updated_at > now() - interval '90 days')
        AND (NOT v_restrito OR p.id IN (
              SELECT cup.project_id FROM client_user_projects cup
              WHERE cup.client_user_id = v_pessoa_id))
    ), '[]'::jsonb),
    'contatos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'nome', a.full_name,
        'email', a.email,
        'cargo', COALESCE(NULLIF(a.job_title, ''), tm.role_title),
        'foto', COALESCE(NULLIF(a.avatar_url, ''), tm.photo_url),
        'whatsapp', COALESCE(NULLIF(tm.whatsapp, ''), NULLIF(a.phone, '')),
        'slack', NULLIF(tm.slack, '')
      ) ORDER BY array_position(v_portal.contact_user_ids, a.id))
      FROM app_users a
      LEFT JOIN team_members tm ON tm.app_user_id = a.id
      WHERE a.id = ANY(v_portal.contact_user_ids) AND a.status = 'ativo'
    ), '[]'::jsonb),
    'financeiro', v_fin,
    'atividade', CASE WHEN NOT b_atividade THEN '[]'::jsonb ELSE COALESCE((
      SELECT jsonb_agg(t.x ORDER BY (t.x->>'quando') DESC)
      FROM (
        SELECT raw.x FROM (
          SELECT jsonb_build_object('tipo', 'decisao', 'projeto', p.name,
            'file_name', vv.file_name, 'decisao', vv.client_decision,
            'quem', vv.client_decided_by, 'quando', vv.client_decided_at) AS x
          FROM video_versions vv JOIN projects p ON p.id = vv.project_id
          WHERE p.client_id = v_client.id AND p.portal_visivel
            AND vv.status = ANY(c_visiveis) AND vv.client_decided_at IS NOT NULL
            AND (NOT v_restrito OR p.id IN (
                  SELECT cup.project_id FROM client_user_projects cup
                  WHERE cup.client_user_id = v_pessoa_id))
          UNION ALL
          SELECT jsonb_build_object('tipo', 'entrega', 'projeto', p.name,
            'file_name', vv.file_name, 'versao', vv.versao,
            'quando', COALESCE(vv.entregue_em, vv.uploaded_at, vv.created_at))
          FROM video_versions vv JOIN projects p ON p.id = vv.project_id
          WHERE p.client_id = v_client.id AND p.portal_visivel
            AND vv.status = ANY(c_visiveis)
            AND (NOT v_restrito OR p.id IN (
                  SELECT cup.project_id FROM client_user_projects cup
                  WHERE cup.client_user_id = v_pessoa_id))
        ) raw
        ORDER BY (raw.x->>'quando') DESC NULLS LAST
        LIMIT 12
      ) t
    ), '[]'::jsonb) END
  ) INTO v_result;

  RETURN v_result;
END; $function$;
CREATE OR REPLACE FUNCTION public.portal_agenda(p_token text, p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_portal RECORD;
  v_email  text;
  v_pessoa uuid := NULL;
  v_ok     boolean;
  v_ini    date := current_date;
  v_fim    date := current_date + 90;
  v_cedo   date;
  v_client_id uuid;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_portal FROM client_portals WHERE token = p_token AND active = true;

  -- Token antigo de projeto: o portal do cliente aceita, então a agenda também
  -- aceita. Mesma escada de get_client_portal_v2.
  IF v_portal IS NULL THEN
    SELECT pr.client_id INTO v_client_id
    FROM project_portals pp JOIN projects pr ON pr.id = pp.project_id
    WHERE pp.token = p_token AND pp.active = true;
    IF v_client_id IS NULL THEN RETURN jsonb_build_object('error','invalid'); END IF;
    SELECT * INTO v_portal FROM client_portals WHERE client_id = v_client_id AND active = true;
    IF v_portal IS NULL THEN
      INSERT INTO client_portals (client_id) VALUES (v_client_id) RETURNING * INTO v_portal;
    END IF;
  END IF;

  IF v_portal.exige_login THEN
    v_email := lower(COALESCE(auth.jwt() ->> 'email', ''));
    SELECT id INTO v_pessoa FROM client_users
    WHERE client_id = v_portal.client_id AND lower(email) = v_email AND ativo;
    IF v_pessoa IS NULL THEN RETURN jsonb_build_object('error','sem_acesso'); END IF;
  END IF;

  -- O projeto precisa ser do cliente, estar visível, e estar liberado pra esta
  -- pessoa quando ela tem projetos marcados.
  SELECT EXISTS (
    SELECT 1 FROM projects p
    WHERE p.id = p_project_id AND p.client_id = v_portal.client_id AND p.portal_visivel
      AND (v_pessoa IS NULL
           OR NOT EXISTS (SELECT 1 FROM client_user_projects WHERE client_user_id = v_pessoa)
           OR p.id IN (SELECT project_id FROM client_user_projects WHERE client_user_id = v_pessoa))
  ) INTO v_ok;
  IF NOT v_ok THEN RETURN jsonb_build_object('error','sem_acesso'); END IF;

  -- Piso de 2 dias: portal configurado com antecedência 0 ou 1 nunca deixa
  -- pedir para amanhã.
  v_cedo := current_date + GREATEST(v_portal.antecedencia_dias, 2);

  RETURN jsonb_build_object(
    'antecedencia_dias', v_portal.antecedencia_dias,
    'dias', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'data', d.dia::date,
        'estado', CASE
          WHEN b.data IS NOT NULL THEN 'bloqueado'
          WHEN EXISTS (SELECT 1 FROM project_diarias pd WHERE pd.data = d.dia::date) THEN 'ocupado'
          WHEN f.dia_semana IS NOT NULL THEN 'bloqueado'
          WHEN d.dia < v_cedo THEN 'cedo'
          ELSE 'livre'
        END
      ) ORDER BY d.dia)
      FROM generate_series(v_ini, v_fim, interval '1 day') AS d(dia)
      LEFT JOIN agenda_bloqueios b ON b.data = d.dia::date
      LEFT JOIN agenda_semana_fechada f ON f.dia_semana = EXTRACT(DOW FROM d.dia)::int
    ), '[]'::jsonb),
    -- Cada gravação com o que o cartão da tela abre: duração, descrição, a
    -- equipe daquele dia e agora a ordem do dia. A equipe só existe aqui
    -- quando o portal do cliente está autorizado; senão a lista sai vazia do
    -- banco, e não há o que esconder na tela. De cada pessoa vai só nome e
    -- função.
    'agendadas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pd.id, 'nome', pd.nome, 'data', pd.data, 'hora_inicio', pd.hora_inicio,
        'hora_fim', pd.hora_fim, 'local', pd.local,
        'duracao_horas', pd.duracao_horas, 'descricao', pd.descricao,
        'equipe', CASE WHEN v_portal.mostrar_equipe THEN COALESCE((
          SELECT jsonb_agg(jsonb_build_object('nome', e.nome, 'funcao', e.funcao) ORDER BY e.nome)
          FROM (
            SELECT COALESCE(u.full_name, fo.nome) AS nome,
                   NULLIF(btrim(dm.funcao), '')   AS funcao
            FROM diaria_members dm
            LEFT JOIN app_users u   ON u.id  = dm.user_id
            LEFT JOIN fornecedores fo ON fo.id = dm.freela_id
            WHERE dm.diaria_id = pd.id
          ) e
          WHERE e.nome IS NOT NULL
        ), '[]'::jsonb) ELSE '[]'::jsonb END,
        -- A ordem do dia daquela diária, e só se estiver aprovada. Três
        -- chaves, montadas uma a uma: nada de devolver a linha inteira nem o
        -- jsonb cru de `ponto_encontro`, que pode ter mais coisa dentro.
        'ordem', (
          SELECT jsonb_build_object(
            'ponto_encontro', CASE
              WHEN NULLIF(btrim(COALESCE(od.ponto_encontro->>'nome', '')), '') IS NULL
               AND NULLIF(btrim(COALESCE(od.ponto_encontro->>'endereco', '')), '') IS NULL
              THEN NULL
              ELSE jsonb_build_object(
                'nome',     NULLIF(btrim(COALESCE(od.ponto_encontro->>'nome', '')), ''),
                'endereco', NULLIF(btrim(COALESCE(od.ponto_encontro->>'endereco', '')), ''))
            END,
            -- O minuto a minuto na ordem em que foi escrito, com hora e o que
            -- acontece. Linha sem nada dos dois não vira linha na tela dele.
            'cronograma', COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                       'hora',      NULLIF(btrim(COALESCE(m.item->>'inicio', '')), ''),
                       'descricao', NULLIF(btrim(COALESCE(m.item->>'descricao', '')), ''))
                     ORDER BY m.ord)
              FROM jsonb_array_elements(
                     CASE WHEN jsonb_typeof(od.plano_acao) = 'array' THEN od.plano_acao ELSE '[]'::jsonb END
                   ) WITH ORDINALITY AS m(item, ord)
              WHERE NULLIF(btrim(COALESCE(m.item->>'inicio', '')), '') IS NOT NULL
                 OR NULLIF(btrim(COALESCE(m.item->>'descricao', '')), '') IS NOT NULL
            ), '[]'::jsonb),
            'nota_cliente', NULLIF(btrim(COALESCE(od.nota_cliente, '')), '')
          )
          FROM ordens_do_dia od
          WHERE od.diaria_id = pd.id AND od.aprovacao = 'aprovada'
          ORDER BY od.updated_at DESC NULLS LAST, od.created_at DESC NULLS LAST
          LIMIT 1
        )
      ) ORDER BY pd.data)
      FROM project_diarias pd
      WHERE pd.project_id = p_project_id AND pd.data IS NOT NULL
        AND pd.data >= current_date - 30
    ), '[]'::jsonb),
    'pacote', (
      SELECT jsonb_build_object('meta', x.meta, 'realizado', x.realizado)
      FROM escopo_do_mes(p_project_id, date_trunc('month', current_date)::date) x
      WHERE x.chave = 'diarias' AND x.periodo = 'mes' LIMIT 1
    ),
    'pacotes', COALESCE((
      SELECT jsonb_object_agg(to_char(m.mes, 'YYYY-MM'),
               jsonb_build_object('meta', x.meta, 'realizado', x.realizado))
      FROM generate_series(date_trunc('month', v_ini::timestamp),
                           date_trunc('month', v_fim::timestamp),
                           interval '1 month') AS m(mes)
      CROSS JOIN LATERAL (
        SELECT e.meta, e.realizado
        FROM escopo_do_mes(p_project_id, m.mes::date) e
        WHERE e.chave = 'diarias' AND e.periodo = 'mes' LIMIT 1
      ) x
    ), '{}'::jsonb),
    'pedidos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', q.id, 'data_desejada', q.data_desejada, 'estado', q.estado,
        'motivo_recusa', q.motivo_recusa, 'fora_do_pacote', q.fora_do_pacote,
        'descricao', q.descricao) ORDER BY q.data_desejada)
      FROM diaria_pedidos q
      WHERE q.project_id = p_project_id
        AND (q.estado = 'pendente' OR q.respondido_em > now() - interval '30 days')
    ), '[]'::jsonb)
  );
END; $function$;
CREATE OR REPLACE FUNCTION public.portal_capas(p_token text, p_review_tokens text[])
 RETURNS TABLE(review_token text, capa text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_client   uuid;
  v_login    boolean := false;
  v_pessoa   uuid;
  v_restrito boolean := false;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT cp.client_id, cp.exige_login INTO v_client, v_login
  FROM client_portals cp WHERE cp.token = p_token AND cp.active;

  IF v_client IS NULL THEN
    SELECT pr.client_id INTO v_client
    FROM project_portals pp JOIN projects pr ON pr.id = pp.project_id
    WHERE pp.token = p_token AND pp.active;
  END IF;

  IF v_client IS NULL THEN RETURN; END IF;

  IF v_login THEN
    SELECT cu.id INTO v_pessoa FROM client_users cu
    WHERE cu.client_id = v_client AND cu.ativo
      AND lower(cu.email) = lower(COALESCE(auth.jwt() ->> 'email', ''));
    IF v_pessoa IS NULL THEN RETURN; END IF;
    v_restrito := EXISTS (SELECT 1 FROM client_user_projects WHERE client_user_id = v_pessoa);
  END IF;

  RETURN QUERY
  SELECT rl.token, v.thumb_url
  FROM review_links rl
  JOIN LATERAL (
    SELECT vv.* FROM video_versions vv
    WHERE COALESCE(vv.group_id, vv.id) = COALESCE(rl.group_id, rl.video_version_id)
    ORDER BY vv.versao DESC LIMIT 1
  ) v ON true
  JOIN projects p ON p.id = v.project_id
  WHERE rl.active
    AND rl.token = ANY(p_review_tokens)
    AND p.client_id = v_client
    AND p.portal_visivel
    AND v.status IN ('EM_REVISAO_CLIENTE', 'ALTERACOES_CLIENTE', 'APROVADO')
    AND v.thumb_url IS NOT NULL
    AND (NOT v_restrito OR p.id IN (
          SELECT cup.project_id FROM client_user_projects cup WHERE cup.client_user_id = v_pessoa));
END; $function$;
CREATE OR REPLACE FUNCTION public.portal_pedir_diaria(p_token text, p_project_id uuid, p_data date, p_duracao numeric, p_local text, p_descricao text, p_nome text, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_portal RECORD;
  v_pessoa uuid := NULL;
  v_email  text;
  v_nome   text;
  v_ok     boolean;
  v_fora   boolean := false;
  v_meta   int;
  v_feito  bigint;
  v_id     uuid;
  v_client_id uuid;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF p_data IS NULL OR p_data > current_date + 365 THEN
    RETURN jsonb_build_object('error','data_invalida');
  END IF;
  IF p_duracao IS NOT NULL AND (p_duracao < 0.5 OR p_duracao > 24) THEN
    RETURN jsonb_build_object('error','duracao_invalida');
  END IF;
  IF char_length(COALESCE(p_nome,'')) > 80 OR char_length(COALESCE(p_email,'')) > 120
     OR char_length(COALESCE(p_local,'')) > 200 OR char_length(COALESCE(p_descricao,'')) > 2000 THEN
    RETURN jsonb_build_object('error','texto_longo');
  END IF;

  SELECT * INTO v_portal FROM client_portals WHERE token = p_token AND active = true;

  IF v_portal IS NULL THEN
    SELECT pr.client_id INTO v_client_id
    FROM project_portals pp JOIN projects pr ON pr.id = pp.project_id
    WHERE pp.token = p_token AND pp.active = true;
    IF v_client_id IS NULL THEN RETURN jsonb_build_object('error','invalid'); END IF;
    SELECT * INTO v_portal FROM client_portals WHERE client_id = v_client_id AND active = true;
    IF v_portal IS NULL THEN
      INSERT INTO client_portals (client_id) VALUES (v_client_id) RETURNING * INTO v_portal;
    END IF;
  END IF;

  IF v_portal.exige_login THEN
    v_email := lower(COALESCE(auth.jwt() ->> 'email',''));
    SELECT id, nome, email INTO v_pessoa, v_nome, v_email FROM client_users
    WHERE client_id = v_portal.client_id AND lower(email) = v_email AND ativo;
    IF v_pessoa IS NULL THEN RETURN jsonb_build_object('error','sem_acesso'); END IF;
    v_nome := COALESCE(v_nome, split_part(v_email, '@', 1));
  ELSE
    v_nome  := NULLIF(btrim(p_nome), '');
    v_email := lower(NULLIF(btrim(p_email), ''));
    IF v_nome IS NULL OR v_email IS NULL THEN RETURN jsonb_build_object('error','sem_nome'); END IF;
    IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
      RETURN jsonb_build_object('error','email_invalido');
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM projects p
    WHERE p.id = p_project_id AND p.client_id = v_portal.client_id AND p.portal_visivel
      AND (v_pessoa IS NULL
           OR NOT EXISTS (SELECT 1 FROM client_user_projects WHERE client_user_id = v_pessoa)
           OR p.id IN (SELECT project_id FROM client_user_projects WHERE client_user_id = v_pessoa))
  ) INTO v_ok;
  IF NOT v_ok THEN RETURN jsonb_build_object('error','sem_acesso'); END IF;

  IF (SELECT count(*) FROM diaria_pedidos WHERE client_id = v_portal.client_id AND estado = 'pendente') >= 30 THEN
    RETURN jsonb_build_object('error','muitos_pedidos');
  END IF;

  IF p_data < current_date + GREATEST(v_portal.antecedencia_dias, 2) THEN
    RETURN jsonb_build_object('error','cedo');
  END IF;
  IF EXISTS (SELECT 1 FROM agenda_bloqueios WHERE data = p_data) THEN
    RETURN jsonb_build_object('error','dia_bloqueado');
  END IF;
  IF EXISTS (SELECT 1 FROM project_diarias WHERE data = p_data) THEN
    RETURN jsonb_build_object('error','dia_ocupado');
  END IF;
  IF EXISTS (SELECT 1 FROM agenda_semana_fechada WHERE dia_semana = EXTRACT(DOW FROM p_data)::int) THEN
    RETURN jsonb_build_object('error','dia_semana_fechado');
  END IF;
  IF EXISTS (SELECT 1 FROM diaria_pedidos
             WHERE client_id = v_portal.client_id AND data_desejada = p_data AND estado = 'pendente') THEN
    RETURN jsonb_build_object('error','repetido');
  END IF;
  IF btrim(COALESCE(p_descricao,'')) = '' THEN
    RETURN jsonb_build_object('error','sem_descricao');
  END IF;

  SELECT x.meta, x.realizado INTO v_meta, v_feito
  FROM escopo_do_mes(p_project_id, date_trunc('month', p_data)::date) x
  WHERE x.chave = 'diarias' AND x.periodo = 'mes' LIMIT 1;
  IF v_meta IS NOT NULL AND v_feito >= v_meta THEN v_fora := true; END IF;

  INSERT INTO diaria_pedidos (project_id, client_id, client_user_id, nome, email,
    data_desejada, duracao_horas, local, descricao, fora_do_pacote)
  VALUES (p_project_id, v_portal.client_id, v_pessoa, v_nome, v_email,
    p_data, COALESCE(p_duracao, 10), NULLIF(btrim(p_local),''), btrim(p_descricao), v_fora)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'fora_do_pacote', v_fora);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('error','repetido');
END; $function$;
CREATE OR REPLACE FUNCTION public.portal_cancelar_pedido(p_token text, p_pedido_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_portal RECORD;
  v_pessoa uuid := NULL;
  v_email  text;
  v_p      RECORD;
  v_n      int;
  v_client_id uuid;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_portal FROM client_portals WHERE token = p_token AND active = true;

  IF v_portal IS NULL THEN
    SELECT pr.client_id INTO v_client_id
    FROM project_portals pp JOIN projects pr ON pr.id = pp.project_id
    WHERE pp.token = p_token AND pp.active = true;
    IF v_client_id IS NULL THEN RETURN jsonb_build_object('error','invalid'); END IF;
    SELECT * INTO v_portal FROM client_portals WHERE client_id = v_client_id AND active = true;
    IF v_portal IS NULL THEN
      INSERT INTO client_portals (client_id) VALUES (v_client_id) RETURNING * INTO v_portal;
    END IF;
  END IF;

  IF v_portal.exige_login THEN
    v_email := lower(COALESCE(auth.jwt() ->> 'email', ''));
    SELECT id INTO v_pessoa FROM client_users
    WHERE client_id = v_portal.client_id AND lower(email) = v_email AND ativo;
    IF v_pessoa IS NULL THEN RETURN jsonb_build_object('error','sem_acesso'); END IF;
  END IF;

  SELECT * INTO v_p FROM diaria_pedidos
  WHERE id = p_pedido_id AND client_id = v_portal.client_id AND estado = 'pendente';
  IF v_p IS NULL THEN RETURN jsonb_build_object('error','nao_encontrado'); END IF;

  IF v_pessoa IS NOT NULL AND v_p.client_user_id IS DISTINCT FROM v_pessoa THEN
    RETURN jsonb_build_object('error','sem_acesso');
  END IF;

  UPDATE diaria_pedidos SET estado = 'cancelado'
  WHERE id = p_pedido_id AND client_id = v_portal.client_id AND estado = 'pendente';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RETURN jsonb_build_object('error','nao_encontrado'); END IF;
  RETURN jsonb_build_object('ok', true);
END; $function$;
CREATE OR REPLACE FUNCTION public.portal_visao_projetos(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ctx RECORD;
  v_res jsonb;
  v_prazo integer;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_ctx FROM public.portal_contexto(p_token);
  IF v_ctx.o_erro IS NOT NULL THEN RETURN jsonb_build_object('error', v_ctx.o_erro); END IF;

  SELECT cp.prazo_revisao_dias INTO v_prazo FROM client_portals cp WHERE cp.token = p_token AND cp.active;

  SELECT jsonb_build_object(
    'projetos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'saude', CASE WHEN s.exibida IS NULL THEN NULL ELSE jsonb_build_object('estado', s.exibida) END,
        'pendencias', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('id', pe.id, 'texto', pe.texto, 'prazo', pe.prazo)
                           ORDER BY pe.prazo NULLS LAST, pe.created_at)
          FROM portal_pendencias pe WHERE pe.project_id = p.id AND pe.client_id = p.client_id AND pe.concluida_em IS NULL
        ), '[]'::jsonb),
        'equipe', CASE WHEN NOT v_ctx.o_mostrar_equipe THEN '[]'::jsonb ELSE COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'nome', a.full_name,
            'funcao', COALESCE(NULLIF(a.job_title, ''), tm.role_title),
            'foto', COALESCE(NULLIF(a.avatar_url, ''), tm.photo_url)
          ) ORDER BY e.ordem)
          FROM project_portal_equipe e
          JOIN app_users a ON a.id = e.app_user_id AND a.status = 'ativo' AND NOT a.hidden
          LEFT JOIN team_members tm ON tm.app_user_id = a.id
          WHERE e.project_id = p.id
        ), '[]'::jsonb) END,
        'revisoes', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
                   'review_token', rt.token,
                   'n_versoes', nv.n,
                   'prazo', CASE WHEN e.status = 'EM_REVISAO_CLIENTE' AND v_prazo IS NOT NULL
                                 THEN public.portal_somar_dias_uteis(
                                        (COALESCE(e.entregue_em, e.uploaded_at, e.created_at) AT TIME ZONE 'America/Sao_Paulo')::date,
                                        v_prazo)
                            END)
                   ORDER BY COALESCE(e.entregue_em, e.uploaded_at, e.created_at) DESC, rt.token)
          FROM (
            SELECT DISTINCT ON (COALESCE(vv.group_id, vv.id)) vv.*
            FROM video_versions vv
            WHERE vv.project_id = p.id
              AND vv.status IN ('EM_REVISAO_CLIENTE', 'ALTERACOES_CLIENTE', 'APROVADO')
            ORDER BY COALESCE(vv.group_id, vv.id), vv.versao DESC
          ) e
          JOIN LATERAL (
            SELECT rl.token FROM review_links rl
            WHERE rl.group_id = e.group_id AND rl.active
            ORDER BY rl.created_at DESC LIMIT 1
          ) rt ON true
          JOIN LATERAL (
            SELECT count(*)::int AS n FROM video_versions x
            WHERE x.group_id = e.group_id
              AND (x.status NOT IN ('EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS')
                   OR EXISTS (SELECT 1 FROM review_comments c2
                              WHERE c2.video_version_id = x.id AND c2.is_team = false))
          ) nv ON true
        ), '[]'::jsonb)
      ) ORDER BY (p.status = 'concluido'), p.created_at DESC)
      FROM projects p
      LEFT JOIN project_portal_saude s ON s.project_id = p.id
      WHERE p.client_id = v_ctx.o_client_id
        AND p.portal_visivel
        AND (p.status <> 'concluido' OR p.updated_at > now() - interval '90 days')
        AND (NOT v_ctx.o_restrito OR p.id IN (
              SELECT cup.project_id FROM client_user_projects cup WHERE cup.client_user_id = v_ctx.o_pessoa_id))
    ), '[]'::jsonb),
    'pendencias_cliente', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', pe.id, 'texto', pe.texto, 'prazo', pe.prazo)
                       ORDER BY pe.prazo NULLS LAST, pe.created_at)
      FROM portal_pendencias pe
      WHERE pe.client_id = v_ctx.o_client_id AND pe.project_id IS NULL AND pe.concluida_em IS NULL
    ), '[]'::jsonb),
    'boas_vindas_pendentes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('chave', i.item_key, 'titulo', i.titulo) ORDER BY i.sort_order, i.item_key)
      FROM client_welcome_docs d
      JOIN client_welcome_doc_itens i ON i.welcome_doc_id = d.id
      WHERE d.client_id = v_ctx.o_client_id AND d.status = 'published'
        AND NOT EXISTS (
          SELECT 1 FROM client_boas_vindas_itens b
          WHERE b.client_id = d.client_id AND b.welcome_doc_item_id = i.id)
    ), '[]'::jsonb)
  ) INTO v_res;

  RETURN v_res;
END; $function$;
CREATE OR REPLACE FUNCTION public.get_public_budget_by_token(p_token uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  result json;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT json_build_object(
    'id', bv.id,
    'budget_id', bv.budget_id,
    'version_number', bv.version_number,
    'margin_pct', bv.margin_pct,
    'nf_pct', bv.nf_pct,
    'imposto_reajusta_preco', bv.imposto_reajusta_preco,
    'discount_value', bv.discount_value,
    'currency', bv.currency,
    'fx_rate', CASE WHEN bv.currency = 'USD' THEN bv.fx_rate END,
    'notes_client', bv.notes_client,
    'payment_terms', bv.payment_terms,
    'validity_days', bv.validity_days,
    'public_token', bv.public_token,
    'ja_respondido', EXISTS (SELECT 1 FROM public.budget_approvals ba WHERE ba.version_id = bv.id),
    'created_at', bv.created_at,
    'budgets', json_build_object(
      'project_name', b.project_name,
      'code', b.code,
      'category', b.category,
      'status', b.status,
      'clients', json_build_object(
        'name', c.name,
        'agency_name', c.agency_name
      )
    ),
    'contact', CASE WHEN cc.id IS NOT NULL THEN json_build_object(
      'name', cc.name,
      'email', cc.email
    ) ELSE NULL END,
    'items', (
      SELECT json_agg(
        json_build_object(
          'id', bi.id,
          'item_group', bi.item_group,
          'name', bi.name,
          'description', bi.description,
          'unit_cost', bi.unit_cost,
          'quantity', bi.quantity,
          'unit_label', bi.unit_label,
          'sort_order', bi.sort_order
        ) ORDER BY bi.sort_order
      )
      FROM budget_items bi
      WHERE bi.version_id = bv.id
    )
  )
  INTO result
  FROM budget_versions bv
  JOIN budgets b ON b.id = bv.budget_id
  LEFT JOIN clients c ON c.id = b.client_id
  LEFT JOIN client_contacts cc ON cc.id = bv.contact_id
  WHERE bv.public_token = p_token;

  RETURN result;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_welcome_doc(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_portal RECORD;
  v_client RECORD;
  v_doc    RECORD;
  v_tpl    RECORD;
  v_email  text;
  v_pessoa_id uuid := NULL;
  v_itens  jsonb;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_portal FROM client_portals WHERE token = p_token AND active = true;
  IF v_portal IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  SELECT id, name INTO v_client FROM clients WHERE id = v_portal.client_id;
  IF v_client IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  IF v_portal.exige_login THEN
    v_email := lower(COALESCE(auth.jwt() ->> 'email', ''));
    IF v_email = '' THEN
      RETURN jsonb_build_object('error', 'precisa_login');
    END IF;
    SELECT id INTO v_pessoa_id FROM client_users
    WHERE client_id = v_client.id AND lower(email) = v_email AND ativo;
    IF v_pessoa_id IS NULL THEN
      RETURN jsonb_build_object('error', 'sem_acesso');
    END IF;
  END IF;

  SELECT * INTO v_doc FROM client_welcome_docs
  WHERE client_id = v_client.id AND status = 'published';
  IF v_doc IS NULL THEN
    RETURN jsonb_build_object(
      'cliente', jsonb_build_object('id', v_client.id, 'nome', v_client.name),
      'doc', NULL,
      'itens', '[]'::jsonb
    );
  END IF;

  SELECT * INTO v_tpl FROM client_welcome_doc_templates WHERE id = v_doc.template_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'item_key', i.item_key,
    'group_key', i.group_key,
    'titulo', i.titulo,
    'descricao', i.descricao,
    'requer_arquivo', i.requer_arquivo,
    'sort_order', i.sort_order,
    'feito', s.id IS NOT NULL,
    'nome_arquivo', s.nome_arquivo,
    'concluido_em', s.concluido_em,
    'concluido_por', s.concluido_por
  ) ORDER BY i.sort_order), '[]'::jsonb)
  INTO v_itens
  FROM client_welcome_doc_itens i
  LEFT JOIN client_boas_vindas_itens s
    ON s.welcome_doc_item_id = i.id AND s.client_id = v_client.id
  WHERE i.welcome_doc_id = v_doc.id;

  RETURN jsonb_build_object(
    'cliente', jsonb_build_object('id', v_client.id, 'nome', v_client.name),
    'doc', jsonb_build_object(
      'sections', v_tpl.sections,
      'variables', v_tpl.variables,
      'values', v_doc.values
    ),
    'itens', v_itens
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_boas_vindas_lumos(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_portal RECORD;
  v_client RECORD;
  v_itens  jsonb;
  v_email  text;
  -- Escalares, e não um RECORD: sem login a variável nunca é preenchida, e ler
  -- um campo de RECORD não atribuído derruba a função inteira.
  v_pessoa_id    uuid := NULL;
  v_pessoa_nome  text := NULL;
  v_pessoa_email text := NULL;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_portal FROM client_portals WHERE token = p_token AND active = true;
  IF v_portal IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  SELECT id, name INTO v_client FROM clients WHERE id = v_portal.client_id;
  IF v_client IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  -- Porta: com login ligado, o link sozinho não abre mais nada.
  IF v_portal.exige_login THEN
    v_email := lower(COALESCE(auth.jwt() ->> 'email', ''));
    IF v_email = '' THEN
      RETURN jsonb_build_object('error', 'precisa_login',
                                'cliente', jsonb_build_object('nome', v_client.name));
    END IF;
    SELECT id, nome, email INTO v_pessoa_id, v_pessoa_nome, v_pessoa_email
    FROM client_users
    WHERE client_id = v_client.id AND lower(email) = v_email AND ativo;
    IF v_pessoa_id IS NULL THEN
      RETURN jsonb_build_object('error', 'sem_acesso',
                                'cliente', jsonb_build_object('nome', v_client.name));
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'item_key', item_key,
    'tipo', tipo,
    'nome_arquivo', nome_arquivo,
    'concluido_em', concluido_em,
    'concluido_por', concluido_por
  )), '[]'::jsonb)
  INTO v_itens
  FROM client_boas_vindas_itens
  WHERE client_id = v_client.id;

  RETURN jsonb_build_object(
    'cliente', jsonb_build_object('id', v_client.id, 'nome', v_client.name),
    'itens', v_itens
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.marcar_item_boas_vindas(p_token text, p_item_key text, p_nome_pessoa text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_portal RECORD;
  v_client_name text;
  v_email text;
  v_pessoa_id    uuid := NULL;
  v_pessoa_nome  text := NULL;
  v_pessoa_email text := NULL;
  v_concluido_por text;
  v_item RECORD;
  v_ultimo timestamptz;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  IF char_length(COALESCE(p_nome_pessoa,'')) > 80 OR char_length(COALESCE(p_item_key,'')) > 120 THEN
    RETURN jsonb_build_object('error', 'texto_longo');
  END IF;

  SELECT * INTO v_portal FROM client_portals WHERE token = p_token AND active = true;
  IF v_portal IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  SELECT name INTO v_client_name FROM clients WHERE id = v_portal.client_id;

  IF v_portal.exige_login THEN
    v_email := lower(COALESCE(auth.jwt() ->> 'email', ''));
    IF v_email = '' THEN
      RETURN jsonb_build_object('error', 'precisa_login',
                                'cliente', jsonb_build_object('nome', v_client_name));
    END IF;
    SELECT id, nome, email INTO v_pessoa_id, v_pessoa_nome, v_pessoa_email
    FROM client_users
    WHERE client_id = v_portal.client_id AND lower(email) = v_email AND ativo;
    IF v_pessoa_id IS NULL THEN
      RETURN jsonb_build_object('error', 'sem_acesso',
                                'cliente', jsonb_build_object('nome', v_client_name));
    END IF;
    v_concluido_por := COALESCE(v_pessoa_nome, split_part(v_pessoa_email, '@', 1));
  ELSE
    v_concluido_por := NULLIF(trim(p_nome_pessoa), '');
  END IF;

  SELECT i.* INTO v_item
  FROM client_welcome_doc_itens i
  JOIN client_welcome_docs d ON d.id = i.welcome_doc_id
  WHERE d.client_id = v_portal.client_id AND d.status = 'published' AND i.item_key = p_item_key;

  IF v_item IS NULL THEN
    RETURN jsonb_build_object('error', 'item_invalido');
  END IF;
  IF v_item.requer_arquivo THEN
    RETURN jsonb_build_object('error', 'item_precisa_de_arquivo');
  END IF;

  SELECT concluido_em INTO v_ultimo FROM client_boas_vindas_itens
  WHERE client_id = v_portal.client_id AND item_key = p_item_key;

  INSERT INTO client_boas_vindas_itens (client_id, item_key, tipo, concluido_por, concluido_em, welcome_doc_item_id)
  VALUES (v_portal.client_id, p_item_key, 'manual', v_concluido_por, now(), v_item.id)
  ON CONFLICT (client_id, item_key)
  DO UPDATE SET concluido_por = EXCLUDED.concluido_por, concluido_em = now(), welcome_doc_item_id = EXCLUDED.welcome_doc_item_id;

  IF v_ultimo IS NULL OR v_ultimo < now() - interval '10 minutes' THEN
  BEGIN
    INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, scope)
    SELECT a.id, 'boas_vindas_item_enviado', 'producao', 'normal',
      'Bem-vindo à Lumos: novo item concluído',
      v_client_name || ' marcou "' || v_item.titulo || '" como concluído.',
      '/clientes/' || v_portal.client_id::text,
      'team'
    FROM app_users a
    WHERE a.status = 'ativo'
      AND (a.role IN ('admin', 'atendimento') OR a.id = ANY(v_portal.contact_user_ids));
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'marcar_item_boas_vindas: notificação falhou: %', SQLERRM;
  END;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_nota_request(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v RECORD;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT nr.id, nr.descricao, nr.valor, nr.pagar_em, nr.status, nr.nota_arquivo,
         f.nome AS fornecedor_nome, f.payment_info, p.name AS projeto_nome
  INTO v
  FROM nota_requests nr
  JOIN fornecedores f ON f.id = nr.fornecedor_id
  LEFT JOIN projects p ON p.id = nr.project_id
  WHERE nr.token = p_token AND nr.status <> 'cancelada';

  IF v IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'link_invalido'); END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'fornecedor', v.fornecedor_nome,
    'projeto', v.projeto_nome,
    'descricao', v.descricao,
    'valor', v.valor,
    'pagar_em', v.pagar_em,
    'status', v.status,
    'arquivo', v.nota_arquivo -> 'name',
    'pix_atual', v.payment_info
  );
END; $function$;
CREATE OR REPLACE FUNCTION public.submit_nota(p_token text, p_path text, p_file_name text, p_dados_pagamento text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v RECORD;
  v_admin RECORD;
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  SELECT nr.*, f.nome AS fornecedor_nome INTO v
  FROM nota_requests nr JOIN fornecedores f ON f.id = nr.fornecedor_id
  WHERE nr.token = p_token AND nr.status IN ('agendada', 'email_enviado', 'nota_recebida');
  IF v IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'link_invalido'); END IF;

  UPDATE nota_requests
  SET nota_arquivo = jsonb_build_object('name', p_file_name, 'path', p_path),
      nota_enviada_at = now(),
      status = 'nota_recebida',
      dados_pagamento = COALESCE(NULLIF(trim(p_dados_pagamento), ''), dados_pagamento),
      updated_at = now()
  WHERE id = v.id;

  IF NULLIF(trim(p_dados_pagamento), '') IS NOT NULL THEN
    UPDATE fornecedores SET payment_info = trim(p_dados_pagamento), updated_at = now()
    WHERE id = v.fornecedor_id;
  END IF;

  FOR v_admin IN
    SELECT id FROM app_users WHERE status = 'ativo' AND role IN ('admin', 'producao')
  LOOP
    INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, data)
    VALUES (
      v_admin.id, 'nota_fiscal_recebida', 'financeiro', 'high',
      'Nota fiscal recebida 📄',
      v.fornecedor_nome || ' enviou a nota do job "' || v.descricao || '"'
        || CASE WHEN NULLIF(trim(p_dados_pagamento), '') IS NOT NULL THEN ' e confirmou os dados de pagamento' ELSE '' END
        || '. Pagamento previsto pra ' || to_char(v.pagar_em, 'DD/MM/YYYY') || '.',
      '/financeiro/notas',
      jsonb_build_object('nota_request_id', v.id)
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true);
END; $function$;
CREATE OR REPLACE FUNCTION public.portal_pode_entrar(p_token text, p_email text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  RETURN (
  SELECT EXISTS (
    SELECT 1
    FROM client_portals cp
    JOIN client_users cu ON cu.client_id = cp.client_id
    WHERE cp.token = p_token AND cp.active
      AND cu.ativo
      AND lower(cu.email) = lower(trim(p_email))
  )
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.nota_token_aberto(p_token text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  RETURN (
  SELECT EXISTS (
    SELECT 1
    FROM public.nota_requests
    WHERE token = p_token
      AND status IN ('agendada', 'email_enviado', 'nota_recebida')
  )
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_portfolio_video_publico(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  RETURN (
  SELECT public.portfolio_video_json(pv.id)
  FROM public.portfolio_videos pv
  WHERE pv.slug = p_slug
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_portfolio_selecao_publica(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Acesso Freela: função de link público, não vale para freela logado.
  IF public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  RETURN (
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
  WHERE s.slug = p_slug
  );
END;
$function$;

-- ----------------------------------------------------------------------------
-- Aviso que ia para todo mundo: o freela fica de fora (levava o nome de qualquer projeto)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_project_closed_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE active_user_id UUID; u_record RECORD;
BEGIN
  IF OLD.status != 'concluido' AND NEW.status = 'concluido' THEN
    BEGIN
      active_user_id := (SELECT id FROM public.app_users WHERE auth_user_id = auth.uid() AND status = 'ativo');
      FOR u_record IN SELECT id FROM public.app_users
        WHERE status = 'ativo' AND role::text <> 'freela' AND id != COALESCE(active_user_id, '00000000-0000-0000-0000-000000000000')
      LOOP
        INSERT INTO public.notifications (user_id, event_type, category, priority, title, body, link, data, actor_id, scope)
        VALUES (u_record.id, 'projeto_encerrado', 'producao', 'normal',
          'Projeto encerrado', 'O projeto "' || NEW.name || '" foi concluído e encerrado.',
          '/producao/projetos?projectId=' || COALESCE(NEW.id::text, ''),
          jsonb_build_object('project_id', NEW.id), active_user_id, 'team');
      END LOOP;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'project closed notif %: %', NEW.id, SQLERRM; END;
  END IF;
  RETURN NEW;
END; $function$;

-- ============================================================================
-- 7) O QUE CADA FREELA PODE VER
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.freela_acessos (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_user_id             uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  project_id              uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  -- NULL = projeto inteiro; preenchido = só essa tarefa e os vídeos dela.
  task_id                 uuid NULL REFERENCES public.project_tasks(id) ON DELETE CASCADE,
  ver_videos              boolean NOT NULL DEFAULT false,
  ver_comentarios_cliente boolean NOT NULL DEFAULT false,
  ver_tarefas             boolean NOT NULL DEFAULT false,
  ver_diarias             boolean NOT NULL DEFAULT false,
  ver_brutos              boolean NOT NULL DEFAULT false,
  ver_ordem_do_dia        boolean NOT NULL DEFAULT false,
  pode_baixar             boolean NOT NULL DEFAULT false,
  valido_ate              timestamptz NULL,
  ativo                   boolean NOT NULL DEFAULT true,
  criado_por              uuid REFERENCES public.app_users(id),
  created_at              timestamptz DEFAULT now(),
  updated_at              timestamptz DEFAULT now(),
  CONSTRAINT freela_acessos_unico UNIQUE NULLS NOT DISTINCT (app_user_id, project_id, task_id)
);

CREATE INDEX IF NOT EXISTS freela_acessos_app_user_idx ON public.freela_acessos (app_user_id);
CREATE INDEX IF NOT EXISTS freela_acessos_project_idx ON public.freela_acessos (project_id);

DROP TRIGGER IF EXISTS trg_freela_acessos_updated_at ON public.freela_acessos;
CREATE TRIGGER trg_freela_acessos_updated_at
  BEFORE UPDATE ON public.freela_acessos
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

CREATE OR REPLACE FUNCTION public.freela_acessos_valida()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_users u WHERE u.id = NEW.app_user_id AND u.role::text = 'freela') THEN
    RAISE EXCEPTION 'Acesso freela só pode ser dado a um usuário com o papel freela.' USING ERRCODE = '23514';
  END IF;
  IF NEW.task_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_tasks t WHERE t.id = NEW.task_id AND t.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'A tarefa não pertence a este projeto.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.freela_acessos_valida() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_acessos_valida() TO authenticated;

DROP TRIGGER IF EXISTS trg_freela_acessos_valida ON public.freela_acessos;
CREATE TRIGGER trg_freela_acessos_valida
  BEFORE INSERT OR UPDATE ON public.freela_acessos
  FOR EACH ROW EXECUTE FUNCTION public.freela_acessos_valida();

ALTER TABLE public.freela_acessos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.freela_acessos FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.freela_acessos TO authenticated;

DROP POLICY IF EXISTS "freela_acessos_equipe" ON public.freela_acessos;
CREATE POLICY "freela_acessos_equipe" ON public.freela_acessos
  FOR ALL TO authenticated
  USING ((SELECT public.is_equipe_interna()))
  WITH CHECK ((SELECT public.is_equipe_interna()));

DROP POLICY IF EXISTS "freela_acessos_proprio" ON public.freela_acessos;
CREATE POLICY "freela_acessos_proprio" ON public.freela_acessos
  FOR SELECT TO authenticated
  USING (
    app_user_id = public.current_app_user_id()
    AND ativo
    AND (valido_ate IS NULL OR valido_ate > now())
    AND (SELECT public.is_freela())
  );

-- Acesso válido do freela logado a um projeto/tarefa. Junta (OR) a linha do projeto inteiro com a
-- linha da tarefa. Sem acesso, não devolve linha. Com p_task_id nulo, só vale o projeto inteiro.
CREATE OR REPLACE FUNCTION public.freela_acesso_para(p_project_id uuid, p_task_id uuid)
RETURNS TABLE (
  ver_videos boolean, ver_comentarios_cliente boolean, ver_tarefas boolean, ver_diarias boolean,
  ver_brutos boolean, ver_ordem_do_dia boolean, pode_baixar boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT bool_or(a.ver_videos), bool_or(a.ver_comentarios_cliente), bool_or(a.ver_tarefas),
         bool_or(a.ver_diarias), bool_or(a.ver_brutos), bool_or(a.ver_ordem_do_dia), bool_or(a.pode_baixar)
  FROM public.freela_acessos a
  JOIN public.app_users u ON u.id = a.app_user_id
  WHERE u.auth_user_id = auth.uid() AND u.status = 'ativo' AND u.role::text = 'freela'
    AND a.project_id = p_project_id
    AND (a.task_id IS NULL OR a.task_id = p_task_id)
    AND a.ativo AND (a.valido_ate IS NULL OR a.valido_ate > now())
  HAVING count(*) > 0;
$$;
REVOKE ALL ON FUNCTION public.freela_acesso_para(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_acesso_para(uuid, uuid) TO authenticated;

-- ============================================================================
-- 8) FUNÇÕES DO FREELA
-- ============================================================================
-- É a única porta de leitura e escrita dele. Cada uma devolve só os campos escritos aqui: nada de
-- to_jsonb(linha) nem SELECT *, para coluna nova (valor, token) nunca vazar sozinha.

CREATE OR REPLACE FUNCTION public.freela_meus_projetos()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'id', p.id,
             'name', p.name,
             'code', p.code,
             'status', p.status,
             'client_name', c.name,
             'marca', p.marca,
             'ver_videos', x.ver_videos,
             'ver_comentarios_cliente', x.ver_comentarios_cliente,
             'ver_tarefas', x.ver_tarefas,
             'ver_diarias', x.ver_diarias,
             'ver_brutos', x.ver_brutos,
             'ver_ordem_do_dia', x.ver_ordem_do_dia,
             'pode_baixar', x.pode_baixar,
             'task_ids', x.task_ids
           ) ORDER BY p.name)
    FROM (
      SELECT a.project_id,
             bool_or(a.ver_videos) AS ver_videos,
             bool_or(a.ver_comentarios_cliente) AS ver_comentarios_cliente,
             bool_or(a.ver_tarefas) AS ver_tarefas,
             bool_or(a.ver_diarias) AS ver_diarias,
             bool_or(a.ver_brutos) AS ver_brutos,
             bool_or(a.ver_ordem_do_dia) AS ver_ordem_do_dia,
             bool_or(a.pode_baixar) AS pode_baixar,
             COALESCE(jsonb_agg(a.task_id) FILTER (WHERE a.task_id IS NOT NULL), '[]'::jsonb) AS task_ids
      FROM public.freela_acessos a
      WHERE a.app_user_id = public.current_app_user_id()
        AND a.ativo AND (a.valido_ate IS NULL OR a.valido_ate > now())
      GROUP BY a.project_id
    ) x
    JOIN public.projects p ON p.id = x.project_id
    LEFT JOIN public.clients c ON c.id = p.client_id
  ), '[]'::jsonb);
END; $$;
REVOKE ALL ON FUNCTION public.freela_meus_projetos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_meus_projetos() TO authenticated;

-- Diárias, brutos e ordens do dia não pertencem a uma tarefa: só aparecem para quem tem a flag no
-- acesso ao PROJETO INTEIRO. Acesso por tarefa mostra apenas a tarefa e os vídeos dela.
CREATE OR REPLACE FUNCTION public.freela_projeto_detalhe(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_eu    uuid;
  tem     record;  -- flags em qualquer linha do projeto: decide quais blocos existem
  inteiro record;  -- flags do projeto inteiro
  r       jsonb := '{}'::jsonb;
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;
  v_eu := public.current_app_user_id();

  SELECT count(*) AS linhas,
         bool_or(a.ver_videos) AS videos,
         bool_or(a.ver_tarefas) AS tarefas
  INTO tem
  FROM public.freela_acessos a
  WHERE a.app_user_id = v_eu AND a.project_id = p_project_id
    AND a.ativo AND (a.valido_ate IS NULL OR a.valido_ate > now());

  IF tem.linhas = 0 THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  SELECT * INTO inteiro FROM public.freela_acesso_para(p_project_id, NULL);

  IF tem.tarefas THEN
    r := r || jsonb_build_object('tarefas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', t.id,
               'titulo', t.titulo,
               'descricao', t.descricao,
               'status', t.status,
               'prioridade', t.prioridade,
               'data_inicio', t.data_inicio,
               'data_fim', t.data_fim,
               'data_entrega_cliente', t.data_entrega_cliente,
               'hora_entrega', t.hora_entrega
             ) ORDER BY t.ordem, t.created_at)
      FROM public.project_tasks t
      CROSS JOIN LATERAL public.freela_acesso_para(p_project_id, t.id) f
      WHERE t.project_id = p_project_id AND t.deleted_at IS NULL AND f.ver_tarefas
    ), '[]'::jsonb));
  END IF;

  IF tem.videos THEN
    r := r || jsonb_build_object('videos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id,
               'group_id', v.group_id,
               'versao', v.versao,
               'file_name', v.file_name,
               'status', v.status,
               'task_id', v.task_id,
               'thumb_url', v.thumb_url,
               'stream_status', v.stream_status
             ) ORDER BY v.file_name)
      FROM (
        SELECT DISTINCT ON (COALESCE(vv.group_id, vv.id)) vv.*
        FROM public.video_versions vv
        WHERE vv.project_id = p_project_id
        ORDER BY COALESCE(vv.group_id, vv.id), vv.versao DESC, vv.created_at DESC
      ) v
      CROSS JOIN LATERAL public.freela_acesso_para(p_project_id, v.task_id) f
      WHERE f.ver_videos
    ), '[]'::jsonb));
  END IF;

  IF inteiro.ver_diarias THEN
    r := r || jsonb_build_object('diarias', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', d.id,
               'nome', d.nome,
               'data', d.data,
               'hora_inicio', d.hora_inicio,
               'hora_fim', d.hora_fim,
               'local', d.local,
               'descricao', d.descricao
             ) ORDER BY d.data, d.ordem)
      FROM public.project_diarias d
      WHERE d.project_id = p_project_id
    ), '[]'::jsonb));
  END IF;

  IF inteiro.ver_brutos THEN
    r := r || jsonb_build_object('brutos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', b.id,
               'nome', b.nome,
               'url', b.url,
               'diaria_id', b.diaria_id,
               'created_at', b.created_at
             ) ORDER BY b.created_at)
      FROM public.project_brutos b
      WHERE b.project_id = p_project_id
    ), '[]'::jsonb));
  END IF;

  IF inteiro.ver_ordem_do_dia THEN
    r := r || jsonb_build_object('ordens_do_dia', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', o.id,
               'codigo', o.codigo,
               'titulo', o.titulo,
               'data_producao', o.data_producao,
               'hora_inicio', o.hora_inicio,
               'hora_fim', o.hora_fim,
               'ponto_encontro', o.ponto_encontro,
               'locacao', o.locacao,
               'locacoes', o.locacoes,
               'call_times', o.call_times,
               'plano_acao', o.plano_acao,
               'equipe', o.equipe,
               'contatos', o.contatos,
               'regras', o.regras,
               'objetos', o.objetos,
               'figurino', o.figurino,
               'equipamentos', o.equipamentos,
               'roteiros', o.roteiros,
               'diaria_id', o.diaria_id
             ) ORDER BY o.data_producao)
      FROM public.ordens_do_dia o
      WHERE o.project_id = p_project_id
    ), '[]'::jsonb));
  END IF;

  RETURN r;
END; $$;
REVOKE ALL ON FUNCTION public.freela_projeto_detalhe(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_projeto_detalhe(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.freela_get_review(p_version_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.video_versions%ROWTYPE;
  f record;
  video jsonb;
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  SELECT * INTO v FROM public.video_versions WHERE id = p_version_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  SELECT * INTO f FROM public.freela_acesso_para(v.project_id, v.task_id);
  IF NOT FOUND OR NOT f.ver_videos THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  video := jsonb_build_object(
    'id', v.id,
    'versao', v.versao,
    'file_name', v.file_name,
    'status', v.status,
    'stream_hls', v.stream_hls,
    'stream_status', v.stream_status,
    'thumb_url', v.thumb_url,
    'duration_ms', v.duration_ms,
    'fps', v.fps,
    'width', v.width,
    'height', v.height
  );
  -- Link do arquivo original só para quem pode baixar.
  IF f.pode_baixar THEN
    video := video || jsonb_build_object('drive_file_id', v.drive_file_id, 'drive_web_link', v.drive_web_link);
  END IF;

  RETURN jsonb_build_object(
    'video', video,
    'pode_baixar', f.pode_baixar,
    'versoes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', o.id, 'versao', o.versao, 'status', o.status, 'created_at', o.created_at
             ) ORDER BY o.versao DESC)
      FROM public.video_versions o
      CROSS JOIN LATERAL public.freela_acesso_para(o.project_id, o.task_id) fo
      WHERE o.group_id = v.group_id AND o.project_id = v.project_id AND fo.ver_videos
    ), '[]'::jsonb),
    'comentarios', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', c.id,
               'author_name', c.author_name,
               'author_tipo', c.author_tipo,
               'timecode_ms', c.timecode_ms,
               'body', c.body,
               'resolved', c.resolved,
               'created_at', c.created_at,
               'edited_at', c.edited_at,
               'review_annotations', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('type', an.type, 'data', an.data) ORDER BY an.created_at)
                 FROM public.review_annotations an WHERE an.comment_id = c.id
               ), '[]'::jsonb)
             ) ORDER BY c.timecode_ms, c.created_at)
      FROM public.review_comments c
      WHERE c.video_version_id = v.id
        AND (c.is_team = true OR f.ver_comentarios_cliente)
    ), '[]'::jsonb)
  );
END; $$;
REVOKE ALL ON FUNCTION public.freela_get_review(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_get_review(uuid) TO authenticated;

-- Entra como comentário de equipe (is_team = true): não dispara a lógica de comentário de cliente e
-- não aparece na página pública de revisão.
CREATE OR REPLACE FUNCTION public.freela_add_comment(
  p_version_id uuid, p_timecode_ms int, p_body text, p_annotations jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v       record;
  f       record;
  eu      record;
  v_texto text := btrim(COALESCE(p_body, ''), E' \t\r\n');
  v_anot  jsonb := COALESCE(p_annotations, '[]'::jsonb);
  c_id    uuid;
  a       jsonb;
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  SELECT id, project_id, task_id INTO v FROM public.video_versions WHERE id = p_version_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  SELECT * INTO f FROM public.freela_acesso_para(v.project_id, v.task_id);
  IF NOT FOUND OR NOT f.ver_videos THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  IF v_texto = '' THEN RAISE EXCEPTION 'comentário vazio'; END IF;
  IF char_length(v_texto) > 5000 THEN RAISE EXCEPTION 'comentário longo demais'; END IF;
  IF jsonb_typeof(v_anot) <> 'array' THEN RAISE EXCEPTION 'anotações inválidas'; END IF;
  IF jsonb_array_length(v_anot) > 50 OR pg_column_size(v_anot) > 200000 THEN
    RAISE EXCEPTION 'anotações inválidas';
  END IF;

  SELECT id, full_name INTO eu FROM public.app_users WHERE id = public.current_app_user_id();

  INSERT INTO public.review_comments
    (video_version_id, author_name, author_user_id, is_team, author_tipo, timecode_ms, body)
  VALUES
    (v.id, COALESCE(eu.full_name, 'Freela'), eu.id, true, 'freela',
     GREATEST(COALESCE(p_timecode_ms, 0), 0), v_texto)
  RETURNING id INTO c_id;

  FOR a IN SELECT * FROM jsonb_array_elements(v_anot) LOOP
    INSERT INTO public.review_annotations (comment_id, type, data)
    VALUES (c_id, COALESCE(a->>'type', 'draw'), COALESCE(a->'data', '{}'::jsonb));
  END LOOP;

  RETURN c_id;
END; $$;
REVOKE ALL ON FUNCTION public.freela_add_comment(uuid, int, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_add_comment(uuid, int, text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.freela_marcar_resolvido(p_comment_id uuid, p_resolvido boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c record;
  f record;
BEGIN
  IF NOT public.is_freela() THEN RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'; END IF;

  SELECT rc.id, rc.is_team, vv.project_id, vv.task_id INTO c
  FROM public.review_comments rc
  JOIN public.video_versions vv ON vv.id = rc.video_version_id
  WHERE rc.id = p_comment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501'; END IF;

  SELECT * INTO f FROM public.freela_acesso_para(c.project_id, c.task_id);
  IF NOT FOUND OR NOT f.ver_videos OR (c.is_team = false AND NOT f.ver_comentarios_cliente) THEN
    RAISE EXCEPTION 'sem_acesso' USING ERRCODE = '42501';
  END IF;

  UPDATE public.review_comments SET resolved = COALESCE(p_resolvido, false) WHERE id = c.id;
END; $$;
REVOKE ALL ON FUNCTION public.freela_marcar_resolvido(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freela_marcar_resolvido(uuid, boolean) TO authenticated;

-- ============================================================================
-- 9) CONFERÊNCIA FINAL
-- ============================================================================
-- Se sobrar em public alguma política para usuário logado que libere qualquer um, desfaz tudo.
-- (Os INSERT de anon em fornecedores/fornecedor_servicos, da página pública de cadastro, e a
-- política de google_calendar_auth, só service_role, não entram: são de outros papéis.)
DO $$
DECLARE abertas text;
BEGIN
  SELECT string_agg(format('%s: "%s" (%s)', p.tablename, p.policyname, p.cmd), '; ')
  INTO abertas
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.roles && ARRAY['authenticated', 'public']::name[]
    AND EXISTS (
      SELECT 1 FROM unnest(ARRAY[p.qual, p.with_check]) AS e(expr)
      WHERE regexp_replace(lower(e.expr), '[[:space:]()]|::text', '', 'g')
            IN ('true', 'auth.uidisnotnull', 'auth.role=''authenticated''')
    );

  IF abertas IS NOT NULL THEN
    RAISE EXCEPTION 'Abortado: ainda há políticas abertas a qualquer usuário logado: %', abertas;
  END IF;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
