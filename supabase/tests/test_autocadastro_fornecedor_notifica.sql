-- supabase/tests/test_autocadastro_fornecedor_notifica.sql
-- Teste das migrations 2026121503_aviso_autocadastro_fornecedor.sql e 2026122100_aviso_autocadastro_link_aprovar.sql:
--   (A) autocadastro pendente, feito como anon, avisa cada admin e produção ATIVOS (1 notificação cada, texto e link certos);
--   (B) inativo, papel de outra área e freela não recebem;
--   (C) fornecedor que não é autocadastro pendente (criado por usuário interno, ou já aprovado) NÃO avisa;
--   (D) segundo insert com o mesmo id falha por chave primária e não avisa de novo;
--   (E) a função não é executável por PUBLIC/anon/authenticated e o trigger existe só para o caso certo;
--   (F) falha dentro da função (simulada) não impede o insert do fornecedor.
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum.
-- Dados fictícios (e-mails em teste.invalid). Os destinatários esperados são calculados do que há em app_users
-- (inclui usuários reais, se o banco tiver), então o teste vale em banco de teste ou de produção.
-- ATENÇÃO ao bloco (F): cria um trigger temporário em notifications, o que segura um lock curto (segundos,
-- até o ROLLBACK) nessa tabela. Prefira rodar em banco de teste/local.
-- Pré-requisito: migrations 2026121400, 2026121503, 2026121900 e 2026122100 aplicadas (a última troca o link do aviso para ?tab=aprovar).
-- Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_autocadastro_fornecedor_notifica.sql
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

CREATE FUNCTION pg_temp.igual(p_real text, p_esperado text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_real IS DISTINCT FROM p_esperado THEN
    RAISE EXCEPTION 'FALHOU: % (esperado %, veio %)', p_rotulo, quote_nullable(p_esperado), quote_nullable(p_real);
  END IF;
END $$;

-- Quantas notificações de autocadastro existem para esse fornecedor (e, opcionalmente, para esse usuário).
CREATE FUNCTION pg_temp.avisos(p_fornecedor uuid, p_user uuid DEFAULT NULL) RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.notifications
   WHERE event_type = 'fornecedor_autocadastro'
     AND data->>'fornecedor_id' = p_fornecedor::text
     AND (p_user IS NULL OR user_id = p_user);
$$;

-- ============================================================================
-- DADOS DE TESTE
-- ============================================================================
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-a000-0000000000a1', 'admin@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000a2', 'admin-inativo@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000d1', 'producao@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000b1', 'basico@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000f1', 'freela@teste.invalid');

INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status) VALUES
  ('00000000-0000-4000-b000-0000000000a1', '00000000-0000-4000-a000-0000000000a1', 'Admin Ativo',   'admin@teste.invalid',         'admin',    'ativo'),
  ('00000000-0000-4000-b000-0000000000a2', '00000000-0000-4000-a000-0000000000a2', 'Admin Inativo', 'admin-inativo@teste.invalid', 'admin',    'inativo'),
  ('00000000-0000-4000-b000-0000000000d1', '00000000-0000-4000-a000-0000000000d1', 'Pessoa Producao','producao@teste.invalid',     'producao', 'ativo'),
  ('00000000-0000-4000-b000-0000000000b1', '00000000-0000-4000-a000-0000000000b1', 'Pessoa Basico',  'basico@teste.invalid',       'basico',   'ativo'),
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-a000-0000000000f1', 'Freela Um',      'freela@teste.invalid',       'freela',   'ativo');

-- ============================================================================
-- (A) e (B) autocadastro pendente feito pelo anon
-- ============================================================================
SET LOCAL ROLE anon;
INSERT INTO public.fornecedores (id, nome, origem, status_cadastro, cpf, rg, data_nascimento)
VALUES ('00000000-0000-4000-c000-000000000001', 'teste aviso um', 'autocadastro', 'pendente', '52998224725', '1', '1990-01-01');
RESET ROLE;

DO $$
DECLARE
  v_id constant uuid := '00000000-0000-4000-c000-000000000001';
  v_esperados int;
  r record;
BEGIN
  SELECT count(*) INTO v_esperados FROM public.app_users WHERE status = 'ativo' AND role::text IN ('admin','producao');
  PERFORM pg_temp.confere(v_esperados >= 2, 'o teste precisa de pelo menos 2 destinatários (admin e produção de teste)');

  PERFORM pg_temp.confere(pg_temp.avisos(v_id) = v_esperados, 'total de avisos = admins + produção ativos');
  PERFORM pg_temp.confere(pg_temp.avisos(v_id, '00000000-0000-4000-b000-0000000000a1') = 1, 'admin ativo recebe 1');
  PERFORM pg_temp.confere(pg_temp.avisos(v_id, '00000000-0000-4000-b000-0000000000d1') = 1, 'produção ativo recebe 1');
  -- Todos os ativos admin/produção (inclusive os que já existem no banco) têm exatamente 1.
  PERFORM pg_temp.confere(
    NOT EXISTS (SELECT 1 FROM public.app_users u
                 WHERE u.status = 'ativo' AND u.role::text IN ('admin','producao')
                   AND pg_temp.avisos(v_id, u.id) <> 1),
    'cada admin/produção ativo tem exatamente 1 aviso');

  -- (B) quem não deve receber
  PERFORM pg_temp.confere(pg_temp.avisos(v_id, '00000000-0000-4000-b000-0000000000a2') = 0, 'admin inativo não recebe');
  PERFORM pg_temp.confere(pg_temp.avisos(v_id, '00000000-0000-4000-b000-0000000000b1') = 0, 'papel básico não recebe');
  PERFORM pg_temp.confere(pg_temp.avisos(v_id, '00000000-0000-4000-b000-0000000000f1') = 0, 'freela não recebe');
  PERFORM pg_temp.confere(
    NOT EXISTS (SELECT 1 FROM public.notifications n JOIN public.app_users u ON u.id = n.user_id
                 WHERE n.data->>'fornecedor_id' = v_id::text AND NOT (u.status = 'ativo' AND u.role::text IN ('admin','producao'))),
    'ninguém fora de admin/produção ativos recebe');

  -- conteúdo
  SELECT * INTO r FROM public.notifications
   WHERE event_type = 'fornecedor_autocadastro' AND user_id = '00000000-0000-4000-b000-0000000000a1';
  PERFORM pg_temp.igual(r.category, 'producao', 'categoria');
  PERFORM pg_temp.igual(r.priority, 'normal', 'prioridade');
  PERFORM pg_temp.igual(r.title, 'Novo autocadastro de fornecedor', 'título');
  -- O trigger de normalização (BEFORE) já arrumou o nome: o aviso leva o nome como foi gravado.
  PERFORM pg_temp.igual(r.body, 'Fornecedor "' || (SELECT nome FROM public.fornecedores WHERE id = v_id) || '" preencheu o cadastro público.', 'texto do aviso');
  PERFORM pg_temp.igual(r.link, '/producao/fornecedores?tab=aprovar', 'link');
  PERFORM pg_temp.igual(r.scope, 'personal', 'escopo pessoal');
  PERFORM pg_temp.confere(r.read_at IS NULL, 'nasce não lida');
END $$;

-- ============================================================================
-- (C) o que NÃO deve avisar
-- ============================================================================
-- Fornecedor criado pela equipe (origem manual, já aprovado).
INSERT INTO public.fornecedores (id, nome, origem, status_cadastro)
VALUES ('00000000-0000-4000-c000-000000000002', 'teste interno manual', 'manual', 'aprovado');
-- Mesmo pendente, se a origem não é autocadastro, não avisa.
INSERT INTO public.fornecedores (id, nome, origem, status_cadastro)
VALUES ('00000000-0000-4000-c000-000000000003', 'teste interno pendente', 'manual', 'pendente');
-- Autocadastro que já entra aprovado (não é pedido de aprovação).
INSERT INTO public.fornecedores (id, nome, origem, status_cadastro)
VALUES ('00000000-0000-4000-c000-000000000004', 'teste autocadastro aprovado', 'autocadastro', 'aprovado');

DO $$
BEGIN
  PERFORM pg_temp.confere(pg_temp.avisos('00000000-0000-4000-c000-000000000002') = 0, 'fornecedor manual aprovado não avisa');
  PERFORM pg_temp.confere(pg_temp.avisos('00000000-0000-4000-c000-000000000003') = 0, 'fornecedor manual pendente não avisa');
  PERFORM pg_temp.confere(pg_temp.avisos('00000000-0000-4000-c000-000000000004') = 0, 'autocadastro já aprovado não avisa');
END $$;

-- Editar o fornecedor depois (aprovar) não gera aviso novo: o trigger é só de INSERT.
UPDATE public.fornecedores SET status_cadastro = 'aprovado' WHERE id = '00000000-0000-4000-c000-000000000001';
DO $$
DECLARE v_antes int; BEGIN
  SELECT count(*) INTO v_antes FROM public.notifications WHERE data->>'fornecedor_id' = '00000000-0000-4000-c000-000000000001';
  PERFORM pg_temp.confere(v_antes = (SELECT count(*) FROM public.app_users WHERE status = 'ativo' AND role::text IN ('admin','producao')),
    'aprovar o fornecedor depois não cria aviso novo');
END $$;

-- ============================================================================
-- (D) mesmo id duas vezes: falha por PK e não avisa de novo
-- ============================================================================
SET LOCAL ROLE anon;
INSERT INTO public.fornecedores (id, nome, origem, status_cadastro, cpf, rg, data_nascimento)
VALUES ('00000000-0000-4000-c000-000000000005', 'teste duplo clique', 'autocadastro', 'pendente', '52998224725', '1', '1990-01-01');
DO $$
BEGIN
  BEGIN
    INSERT INTO public.fornecedores (id, nome, origem, status_cadastro, cpf, rg, data_nascimento)
    VALUES ('00000000-0000-4000-c000-000000000005', 'teste duplo clique', 'autocadastro', 'pendente', '52998224725', '1', '1990-01-01');
    RAISE EXCEPTION 'FALHOU: o segundo insert com o mesmo id deveria falhar';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END $$;
RESET ROLE;
DO $$
BEGIN
  PERFORM pg_temp.confere(
    pg_temp.avisos('00000000-0000-4000-c000-000000000005') = (SELECT count(*) FROM public.app_users WHERE status = 'ativo' AND role::text IN ('admin','producao')),
    'mesmo id duas vezes: só um conjunto de avisos');
END $$;

-- ============================================================================
-- (E) permissões e trigger
-- ============================================================================
DO $$
DECLARE v_tg record;
BEGIN
  PERFORM pg_temp.confere(NOT has_function_privilege('anon', 'public.notificar_autocadastro_fornecedor()', 'EXECUTE'), 'anon não executa a função');
  PERFORM pg_temp.confere(NOT has_function_privilege('authenticated', 'public.notificar_autocadastro_fornecedor()', 'EXECUTE'), 'authenticated não executa a função');
  PERFORM pg_temp.confere(NOT has_function_privilege('public', 'public.notificar_autocadastro_fornecedor()', 'EXECUTE'), 'PUBLIC não executa a função');
  PERFORM pg_temp.confere((SELECT prosecdef FROM pg_proc WHERE oid = 'public.notificar_autocadastro_fornecedor()'::regprocedure), 'função é SECURITY DEFINER');

  SELECT tgenabled, pg_get_triggerdef(oid) AS def INTO v_tg
    FROM pg_trigger WHERE tgrelid = 'public.fornecedores'::regclass AND tgname = 'trg_notificar_autocadastro_fornecedor';
  PERFORM pg_temp.confere(v_tg.tgenabled = 'O', 'trigger existe e está ligado');
  PERFORM pg_temp.confere(v_tg.def LIKE '%AFTER INSERT%' AND v_tg.def LIKE '%FOR EACH ROW%', 'trigger é AFTER INSERT por linha');
  PERFORM pg_temp.confere(v_tg.def LIKE '%autocadastro%' AND v_tg.def LIKE '%pendente%', 'trigger só para autocadastro pendente');
END $$;

-- ============================================================================
-- (F) falha dentro da função não derruba o insert do fornecedor
-- ============================================================================
CREATE FUNCTION pg_temp.falha_simulada() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'falha simulada ao gravar a notificação'; END $$;
CREATE TRIGGER trg_teste_falha BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION pg_temp.falha_simulada();

SET LOCAL ROLE anon;
INSERT INTO public.fornecedores (id, nome, origem, status_cadastro, cpf, rg, data_nascimento)
VALUES ('00000000-0000-4000-c000-000000000006', 'teste falha no aviso', 'autocadastro', 'pendente', '52998224725', '1', '1990-01-01');
RESET ROLE;

DO $$
BEGIN
  PERFORM pg_temp.confere(EXISTS (SELECT 1 FROM public.fornecedores WHERE id = '00000000-0000-4000-c000-000000000006'),
    'o fornecedor foi gravado mesmo com o aviso falhando');
  PERFORM pg_temp.confere(pg_temp.avisos('00000000-0000-4000-c000-000000000006') = 0, 'e nenhum aviso foi criado');
END $$;
DROP TRIGGER trg_teste_falha ON public.notifications;

DO $$ BEGIN RAISE NOTICE 'TODOS OS TESTES PASSARAM'; END $$;
ROLLBACK;
