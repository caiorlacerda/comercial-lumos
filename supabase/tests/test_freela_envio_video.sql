-- supabase/tests/test_freela_envio_video.sql
-- Teste da regra "o freela pode enviar vídeo nesta tarefa" (migration 2026121500).
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum.
-- Pré-requisito: 2026121000, 2026121001, 2026121002 e 2026121500 aplicadas.
-- Rodar como postgres, de preferência num banco descartável:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_freela_envio_video.sql
-- Qualquer problema interrompe com "FALHOU: ...". Com sucesso mostra "TODOS OS TESTES PASSARAM".

BEGIN;

CREATE FUNCTION pg_temp.confere(p_ok boolean, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', p_rotulo; END IF;
END $$;

-- O comando tem de ser negado por permissão (42501).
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

CREATE FUNCTION pg_temp.logar(p_auth uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_auth IS NULL THEN json_build_object('role', 'anon')
         ELSE json_build_object('sub', p_auth, 'role', 'authenticated') END::text, true);
END $$;

-- ============================================================================
-- DADOS DE TESTE
-- ============================================================================
-- Logins: f1/f2 = freelas com fornecedor; f3 = freela SEM fornecedor; f4 = freela inativo; e1 = equipe
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-a000-0000000000f1', 'freela1@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000f2', 'freela2@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000f3', 'freela3@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000f4', 'freela4@teste.invalid'),
  ('00000000-0000-4000-a000-0000000000e1', 'time@teste.invalid');

INSERT INTO public.fornecedores (id, nome) VALUES
  ('00000000-0000-4000-5000-0000000000f1', 'Fornecedor Freela 1'),
  ('00000000-0000-4000-5000-0000000000f2', 'Fornecedor Freela 2'),
  ('00000000-0000-4000-5000-0000000000f4', 'Fornecedor Freela 4');

INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-a000-0000000000f1', 'Freela Um', 'freela1@teste.invalid', 'freela', 'ativo'),
  ('00000000-0000-4000-b000-0000000000f2', '00000000-0000-4000-a000-0000000000f2', 'Freela Dois', 'freela2@teste.invalid', 'freela', 'ativo'),
  ('00000000-0000-4000-b000-0000000000f3', '00000000-0000-4000-a000-0000000000f3', 'Freela Tres', 'freela3@teste.invalid', 'freela', 'ativo'),
  ('00000000-0000-4000-b000-0000000000f4', '00000000-0000-4000-a000-0000000000f4', 'Freela Quatro', 'freela4@teste.invalid', 'freela', 'ativo'),
  ('00000000-0000-4000-b000-0000000000e1', '00000000-0000-4000-a000-0000000000e1', 'Pessoa Time', 'time@teste.invalid', 'time', 'ativo');
UPDATE public.app_users SET fornecedor_id = '00000000-0000-4000-5000-0000000000f1' WHERE id = '00000000-0000-4000-b000-0000000000f1';
UPDATE public.app_users SET fornecedor_id = '00000000-0000-4000-5000-0000000000f2' WHERE id = '00000000-0000-4000-b000-0000000000f2';
UPDATE public.app_users SET fornecedor_id = '00000000-0000-4000-5000-0000000000f4' WHERE id = '00000000-0000-4000-b000-0000000000f4';

INSERT INTO public.clients (id, name) VALUES ('00000000-0000-4000-c000-00000000000a', 'Cliente Teste A');
-- Um orçamento POR projeto: projects tem índice único em budget_id (projects_budget_id_unique).
INSERT INTO public.budgets (id, code, project_name, category, client_id) VALUES
  ('00000000-0000-4000-9000-00000000000a', 'TESTE-ENVIO-A', 'Orçamento A', 'filme', '00000000-0000-4000-c000-00000000000a'),
  ('00000000-0000-4000-9000-00000000000b', 'TESTE-ENVIO-B', 'Orçamento B', 'filme', '00000000-0000-4000-c000-00000000000a'),
  ('00000000-0000-4000-9000-00000000000c', 'TESTE-ENVIO-C', 'Orçamento C', 'filme', '00000000-0000-4000-c000-00000000000a'),
  ('00000000-0000-4000-9000-00000000000d', 'TESTE-ENVIO-D', 'Orçamento D', 'filme', '00000000-0000-4000-c000-00000000000a');

-- PA: ativo com pasta | PB: ativo com pasta | PC: concluído | PD: ativo SEM pasta no Drive
INSERT INTO public.projects (id, name, client_id, budget_id, production_value, status, drive_folder_id) VALUES
  ('00000000-0000-4000-d000-00000000000a', 'Projeto A', '00000000-0000-4000-c000-00000000000a', '00000000-0000-4000-9000-00000000000a', 1, 'ativo', 'pasta-a'),
  ('00000000-0000-4000-d000-00000000000b', 'Projeto B', '00000000-0000-4000-c000-00000000000a', '00000000-0000-4000-9000-00000000000b', 1, 'ativo', 'pasta-b'),
  ('00000000-0000-4000-d000-00000000000c', 'Projeto C', '00000000-0000-4000-c000-00000000000a', '00000000-0000-4000-9000-00000000000c', 1, 'concluido', 'pasta-c'),
  ('00000000-0000-4000-d000-00000000000d', 'Projeto D', '00000000-0000-4000-c000-00000000000a', '00000000-0000-4000-9000-00000000000d', 1, 'ativo', NULL);

-- Tarefas (todas com o freela 1 como responsável, salvo indicação)
INSERT INTO public.project_tasks (id, project_id, titulo, status, responsavel_freela_id) VALUES
  ('00000000-0000-4000-e000-0000000000a1', '00000000-0000-4000-d000-00000000000a', 'A1 na fila', 'na_fila', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000a2', '00000000-0000-4000-d000-00000000000a', 'A2 ajustes', 'alteracoes', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000a3', '00000000-0000-4000-d000-00000000000a', 'A3 de outro freela', 'na_fila', '00000000-0000-4000-5000-0000000000f2'),
  ('00000000-0000-4000-e000-0000000000a4', '00000000-0000-4000-d000-00000000000a', 'A4 sem freela', 'na_fila', NULL),
  ('00000000-0000-4000-e000-0000000000a5', '00000000-0000-4000-d000-00000000000a', 'A5 apagada', 'na_fila', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000a6', '00000000-0000-4000-d000-00000000000a', 'A6 concluida', 'concluido', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000a7', '00000000-0000-4000-d000-00000000000a', 'A7 entregue', 'entregue', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000a8', '00000000-0000-4000-d000-00000000000a', 'A8 com o cliente', 'revisao_cliente', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000a9', '00000000-0000-4000-d000-00000000000a', 'A9 aprov interna', 'aprov_interna', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000aa', '00000000-0000-4000-d000-00000000000a', 'A10 revisao interna', 'revisao_interna', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000b1', '00000000-0000-4000-d000-00000000000b', 'B1 sem acesso', 'na_fila', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000c1', '00000000-0000-4000-d000-00000000000c', 'C1 projeto concluido', 'na_fila', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000d1', '00000000-0000-4000-d000-00000000000d', 'D1 projeto sem pasta', 'na_fila', '00000000-0000-4000-5000-0000000000f1'),
  ('00000000-0000-4000-e000-0000000000f4', '00000000-0000-4000-d000-00000000000a', 'F4 do freela inativo', 'na_fila', '00000000-0000-4000-5000-0000000000f4');
UPDATE public.project_tasks SET deleted_at = now() WHERE id = '00000000-0000-4000-e000-0000000000a5';

-- Acesso do freela 1 ao projeto A inteiro, com tarefas e vídeos. Em C e D ele também tem acesso.
INSERT INTO public.freela_acessos (app_user_id, project_id, ver_tarefas, ver_videos) VALUES
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000a', true, true),
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000c', true, true),
  ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000d', true, true),
  ('00000000-0000-4000-b000-0000000000f2', '00000000-0000-4000-d000-00000000000a', true, true),
  ('00000000-0000-4000-b000-0000000000f4', '00000000-0000-4000-d000-00000000000a', true, true);
-- (o freela 3 não tem fornecedor e o freela 1 não tem acesso a B: de propósito)

-- Atalho: o freela 1 pode enviar na tarefa?
CREATE FUNCTION pg_temp.pode(p_auth uuid, p_task uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT public.freela_envio_permitido(p_auth, p_task);
$$;

-- ============================================================================
-- 1) A REGRA
-- ============================================================================
DO $$
DECLARE
  f1 constant uuid := '00000000-0000-4000-a000-0000000000f1';
  a1 constant uuid := '00000000-0000-4000-e000-0000000000a1';
  pa constant uuid := '00000000-0000-4000-d000-00000000000a';
  u1 constant uuid := '00000000-0000-4000-b000-0000000000f1';
  st text;
BEGIN
  -- permitido (na fila, ajustes e revisão interna)
  PERFORM pg_temp.confere(pg_temp.pode(f1, a1), 'permite: tarefa atribuída, na fila');
  PERFORM pg_temp.confere(pg_temp.pode(f1, '00000000-0000-4000-e000-0000000000a2'), 'permite: tarefa em ajustes');
  PERFORM pg_temp.confere(pg_temp.pode(f1, '00000000-0000-4000-e000-0000000000aa'), 'permite: tarefa em revisão interna (novo envio)');

  -- de outro freela, sem freela, apagada
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, '00000000-0000-4000-e000-0000000000a3'), 'nega: tarefa atribuída a outro freela');
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, '00000000-0000-4000-e000-0000000000a4'), 'nega: tarefa sem freela');
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, '00000000-0000-4000-e000-0000000000a5'), 'nega: tarefa apagada');
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, gen_random_uuid()), 'nega: tarefa que não existe');
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, NULL), 'nega: tarefa nula');
  PERFORM pg_temp.confere(NOT pg_temp.pode(NULL, a1), 'nega: login nulo');

  -- cada status que fecha o envio
  FOREACH st IN ARRAY ARRAY['concluido', 'entregue', 'revisao_cliente', 'aprov_interna'] LOOP
    UPDATE public.project_tasks SET status = st WHERE id = a1;
    PERFORM pg_temp.confere(NOT pg_temp.pode(f1, a1), 'nega: status ' || st);
  END LOOP;
  UPDATE public.project_tasks SET status = NULL WHERE id = a1;
  PERFORM pg_temp.confere(pg_temp.pode(f1, a1), 'permite: status nulo');
  UPDATE public.project_tasks SET status = 'na_fila' WHERE id = a1;
  PERFORM pg_temp.confere(pg_temp.pode(f1, a1), 'volta a permitir: na fila');
  -- a função auxiliar bate com a lista do contrato
  PERFORM pg_temp.confere(public.freela_status_fecha_envio('concluido') AND NOT public.freela_status_fecha_envio('na_fila')
    AND NOT public.freela_status_fecha_envio(NULL), 'freela_status_fecha_envio');

  -- projeto fora do ar
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, '00000000-0000-4000-e000-0000000000c1'), 'nega: projeto concluído');
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, '00000000-0000-4000-e000-0000000000d1'), 'nega: projeto sem pasta do Drive');

  -- sem acesso ao projeto B
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, '00000000-0000-4000-e000-0000000000b1'), 'nega: sem linha em freela_acessos');

  -- acesso desligado, vencido, sem ver_videos, sem ver_tarefas
  UPDATE public.freela_acessos SET ativo = false WHERE app_user_id = u1 AND project_id = pa;
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, a1), 'nega: acesso ativo = false');
  UPDATE public.freela_acessos SET ativo = true, valido_ate = now() - interval '1 minute' WHERE app_user_id = u1 AND project_id = pa;
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, a1), 'nega: acesso vencido');
  UPDATE public.freela_acessos SET valido_ate = now() + interval '1 day' WHERE app_user_id = u1 AND project_id = pa;
  PERFORM pg_temp.confere(pg_temp.pode(f1, a1), 'permite: acesso que vence amanhã');
  UPDATE public.freela_acessos SET valido_ate = NULL, ver_videos = false WHERE app_user_id = u1 AND project_id = pa;
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, a1), 'nega: sem ver_videos');
  UPDATE public.freela_acessos SET ver_videos = true, ver_tarefas = false WHERE app_user_id = u1 AND project_id = pa;
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, a1), 'nega: sem ver_tarefas');
  UPDATE public.freela_acessos SET ver_tarefas = true WHERE app_user_id = u1 AND project_id = pa;
  PERFORM pg_temp.confere(pg_temp.pode(f1, a1), 'permite de novo com o acesso refeito');

  -- acesso só a OUTRA tarefa (task_id diferente) não vale para esta
  DELETE FROM public.freela_acessos WHERE app_user_id = u1 AND project_id = pa;
  INSERT INTO public.freela_acessos (app_user_id, project_id, task_id, ver_tarefas, ver_videos)
  VALUES (u1, pa, '00000000-0000-4000-e000-0000000000a2', true, true);
  PERFORM pg_temp.confere(NOT pg_temp.pode(f1, a1), 'nega: acesso só a outra tarefa');
  PERFORM pg_temp.confere(pg_temp.pode(f1, '00000000-0000-4000-e000-0000000000a2'), 'permite: acesso à própria tarefa (por tarefa)');
  -- junta (OR) a linha do projeto com a da tarefa: ver_videos numa, ver_tarefas na outra
  DELETE FROM public.freela_acessos WHERE app_user_id = u1 AND project_id = pa;
  INSERT INTO public.freela_acessos (app_user_id, project_id, ver_tarefas, ver_videos) VALUES (u1, pa, true, false);
  INSERT INTO public.freela_acessos (app_user_id, project_id, task_id, ver_tarefas, ver_videos) VALUES (u1, pa, a1, false, true);
  PERFORM pg_temp.confere(pg_temp.pode(f1, a1), 'permite: permissões somadas entre a linha do projeto e a da tarefa');
  DELETE FROM public.freela_acessos WHERE app_user_id = u1 AND project_id = pa;
  INSERT INTO public.freela_acessos (app_user_id, project_id, ver_tarefas, ver_videos) VALUES (u1, pa, true, true);

  -- quem pede
  PERFORM pg_temp.confere(NOT pg_temp.pode('00000000-0000-4000-a000-0000000000e1', a1), 'nega: usuário da equipe interna');
  PERFORM pg_temp.confere(NOT pg_temp.pode('00000000-0000-4000-a000-0000000000f3', a1), 'nega: freela sem fornecedor_id');
  PERFORM pg_temp.confere(NOT pg_temp.pode('00000000-0000-4000-a000-0000000000f2', a1), 'nega: outro freela (tem acesso, mas a tarefa não é dele)');
  PERFORM pg_temp.confere(pg_temp.pode('00000000-0000-4000-a000-0000000000f4', '00000000-0000-4000-e000-0000000000f4'), 'permite: freela 4 ativo');
  UPDATE public.app_users SET status = 'inativo' WHERE id = '00000000-0000-4000-b000-0000000000f4';
  PERFORM pg_temp.confere(NOT pg_temp.pode('00000000-0000-4000-a000-0000000000f4', '00000000-0000-4000-e000-0000000000f4'), 'nega: freela inativo');
  UPDATE public.app_users SET status = 'ativo' WHERE id = '00000000-0000-4000-b000-0000000000f4';
  RAISE NOTICE 'ok: regra de permissão';
END $$;

-- ============================================================================
-- 2) QUEM PODE CHAMAR O QUÊ
-- ============================================================================
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;
SELECT pg_temp.deve_negar($q$SELECT public.freela_envio_permitido('00000000-0000-4000-a000-0000000000f1', '00000000-0000-4000-e000-0000000000a1')$q$,
  'authenticated não executa freela_envio_permitido');
SELECT pg_temp.deve_negar($q$SELECT public.freela_status_fecha_envio('concluido')$q$, 'authenticated não executa freela_status_fecha_envio');
RESET ROLE;

SELECT pg_temp.logar(NULL);
SET LOCAL ROLE anon;
SELECT pg_temp.deve_negar($q$SELECT public.freela_envio_permitido('00000000-0000-4000-a000-0000000000f1', '00000000-0000-4000-e000-0000000000a1')$q$,
  'anon não executa freela_envio_permitido');
SELECT pg_temp.deve_negar($q$SELECT public.freela_pode_enviar_na_tarefa('00000000-0000-4000-e000-0000000000a1')$q$,
  'anon não executa freela_pode_enviar_na_tarefa');
SELECT pg_temp.deve_negar($q$SELECT * FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000a')$q$,
  'anon não executa freela_tarefas_para_envio');
RESET ROLE;

SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.confere(public.freela_envio_permitido('00000000-0000-4000-a000-0000000000f1', '00000000-0000-4000-e000-0000000000a1'),
    'service_role executa freela_envio_permitido');
END $$;
RESET ROLE;

-- ============================================================================
-- 3) PELO LOGIN DO PRÓPRIO FREELA
-- ============================================================================
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r record; n int := 0; mapa jsonb;
BEGIN
  PERFORM pg_temp.confere(public.freela_pode_enviar_na_tarefa('00000000-0000-4000-e000-0000000000a1'), 'pelo login: pode na A1');
  PERFORM pg_temp.confere(NOT public.freela_pode_enviar_na_tarefa('00000000-0000-4000-e000-0000000000a3'), 'pelo login: não pode na A3 (de outro)');

  -- a lista: só as tarefas dele no projeto A, nunca A3/A4 nem as apagadas
  SELECT jsonb_object_agg(task_id::text, COALESCE(motivo_bloqueio, 'ok')) INTO mapa
  FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000a');
  PERFORM pg_temp.confere(NOT (mapa ? '00000000-0000-4000-e000-0000000000a3'), 'lista: não traz tarefa de outro freela');
  PERFORM pg_temp.confere(NOT (mapa ? '00000000-0000-4000-e000-0000000000a4'), 'lista: não traz tarefa sem freela');
  PERFORM pg_temp.confere(NOT (mapa ? '00000000-0000-4000-e000-0000000000a5'), 'lista: não traz tarefa apagada');
  PERFORM pg_temp.confere(NOT (mapa ? '00000000-0000-4000-e000-0000000000b1'), 'lista: não traz tarefa de outro projeto');
  PERFORM pg_temp.confere(mapa ->> '00000000-0000-4000-e000-0000000000a1' = 'ok', 'lista: A1 liberada');
  PERFORM pg_temp.confere(mapa ->> '00000000-0000-4000-e000-0000000000a2' = 'ok', 'lista: A2 (ajustes) liberada');
  PERFORM pg_temp.confere(mapa ->> '00000000-0000-4000-e000-0000000000a6' = 'fechada', 'lista: concluída = fechada');
  PERFORM pg_temp.confere(mapa ->> '00000000-0000-4000-e000-0000000000a7' = 'fechada', 'lista: entregue = fechada');
  PERFORM pg_temp.confere(mapa ->> '00000000-0000-4000-e000-0000000000a8' = 'fechada', 'lista: com o cliente = fechada');
  PERFORM pg_temp.confere(mapa ->> '00000000-0000-4000-e000-0000000000a9' = 'fechada', 'lista: aprov. interna = fechada');
  PERFORM pg_temp.confere(mapa ->> '00000000-0000-4000-e000-0000000000aa' = 'ok', 'lista: revisão interna liberada');
  PERFORM pg_temp.confere((SELECT count(*) FROM jsonb_object_keys(mapa)) = 7, 'lista: 7 tarefas dele em A');

  -- a lista e a regra concordam, tarefa por tarefa
  FOR r IN SELECT * FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000a') LOOP
    PERFORM pg_temp.confere((r.motivo_bloqueio IS NULL) = public.freela_pode_enviar_na_tarefa(r.task_id), 'lista x regra: ' || r.task_id);
    n := n + 1;
  END LOOP;
  PERFORM pg_temp.confere(n = 7, 'lista x regra: percorreu 7');

  -- projeto fora do ar e sem pasta, e projeto sem nenhum acesso
  PERFORM pg_temp.confere((SELECT motivo_bloqueio FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000c')) = 'projeto_inativo', 'lista: projeto concluído');
  PERFORM pg_temp.confere((SELECT motivo_bloqueio FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000d')) = 'projeto_inativo', 'lista: projeto sem pasta');
  PERFORM pg_temp.confere(NOT EXISTS (SELECT 1 FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000b')), 'lista: vazia sem acesso ao projeto');
  PERFORM pg_temp.confere(NOT EXISTS (SELECT 1 FROM public.freela_tarefas_para_envio(gen_random_uuid())), 'lista: vazia para projeto que não existe');
  RAISE NOTICE 'ok: pelo login do freela';
END $$;
RESET ROLE;

-- acesso só a UMA tarefa: as outras tarefas dele no projeto voltam com 'sem_acesso'
DO $$
BEGIN
  DELETE FROM public.freela_acessos WHERE app_user_id = '00000000-0000-4000-b000-0000000000f1' AND project_id = '00000000-0000-4000-d000-00000000000a';
  INSERT INTO public.freela_acessos (app_user_id, project_id, task_id, ver_tarefas, ver_videos)
  VALUES ('00000000-0000-4000-b000-0000000000f1', '00000000-0000-4000-d000-00000000000a', '00000000-0000-4000-e000-0000000000a1', true, true);
END $$;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE mapa jsonb;
BEGIN
  SELECT jsonb_object_agg(task_id::text, COALESCE(motivo_bloqueio, 'ok')) INTO mapa
  FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000a');
  PERFORM pg_temp.confere(mapa ->> '00000000-0000-4000-e000-0000000000a1' = 'ok', 'por tarefa: a liberada continua ok');
  PERFORM pg_temp.confere(mapa ->> '00000000-0000-4000-e000-0000000000a2' = 'sem_acesso', 'por tarefa: a outra dele vira sem_acesso');
  RAISE NOTICE 'ok: acesso por tarefa';
END $$;
RESET ROLE;

-- ============================================================================
-- 4) OUTROS LOGINS NA LISTA
-- ============================================================================
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f2');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere((SELECT count(*) FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000a')) = 1, 'freela 2: só a tarefa dele');
  PERFORM pg_temp.confere((SELECT task_id FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000a')) = '00000000-0000-4000-e000-0000000000a3', 'freela 2: é a A3');
END $$;
RESET ROLE;

SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000f3');
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM pg_temp.confere(NOT EXISTS (SELECT 1 FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000a')), 'freela sem fornecedor: lista vazia');
END $$;
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000e1');
SELECT pg_temp.deve_negar($q$SELECT * FROM public.freela_tarefas_para_envio('00000000-0000-4000-d000-00000000000a')$q$, 'equipe interna não usa a lista do freela');
RESET ROLE;

-- A equipe interna chamando freela_pode_enviar_na_tarefa recebe false (não é freela).
SELECT pg_temp.logar('00000000-0000-4000-a000-0000000000e1');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.confere(NOT public.freela_pode_enviar_na_tarefa('00000000-0000-4000-e000-0000000000a1'), 'equipe interna: false');
END $$;
RESET ROLE;

SELECT 'TODOS OS TESTES PASSARAM' AS resultado;

ROLLBACK;
