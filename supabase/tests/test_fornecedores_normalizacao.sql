-- supabase/tests/test_fornecedores_normalizacao.sql
-- Teste da migration 2026121400_fornecedores_normalizacao_e_rls_anon.sql:
--   (A) triggers de normalização de `fornecedores` e `fornecedor_servicos`;
--   (B) o UPDATE só normaliza a coluna que mudou;
--   (C) o trigger nunca dá RAISE EXCEPTION;
--   (D) RLS do cadastro público (papel anon).
--
-- Roda inteiro dentro de uma transação e desfaz tudo no fim (ROLLBACK): não deixa dado nenhum.
-- Todos os dados são fictícios (nomes inventados, CPF/CNPJ com dígito verificador correto).
-- Pré-requisito: a migration 2026121400 aplicada.
-- Rodar como postgres:
--     psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_fornecedores_normalizacao.sql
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

-- Lê uma coluna de `fornecedores` (como texto) pelo id.
CREATE FUNCTION pg_temp.f(p_id uuid, p_col text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  EXECUTE format('SELECT %I::text FROM public.fornecedores WHERE id = $1', p_col) INTO v USING p_id;
  RETURN v;
END $$;

-- Lê uma coluna de `fornecedor_servicos` (como texto) pelo id.
CREATE FUNCTION pg_temp.s(p_id uuid, p_col text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  EXECUTE format('SELECT %I::text FROM public.fornecedor_servicos WHERE id = $1', p_col) INTO v USING p_id;
  RETURN v;
END $$;

-- O comando tem de ser negado (erro 42501: RLS ou permissão).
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

-- O comando tem de passar sem erro.
CREATE FUNCTION pg_temp.deve_passar(p_sql text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'FALHOU: % (deveria passar, mas deu % %)', p_rotulo, SQLSTATE, SQLERRM;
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

-- Quem não pode ler a tabela vê zero linhas (ou recebe "permissão negada").
CREATE FUNCTION pg_temp.nao_le(p_tabela text, p_rotulo text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    EXECUTE 'SELECT count(*) FROM ' || p_tabela INTO n;
  EXCEPTION WHEN insufficient_privilege THEN RETURN;
  END;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU: % (leu % linha[s])', p_rotulo, n; END IF;
END $$;

-- ============================================================================
-- A) TRIGGER DE fornecedores: cada regra
-- ============================================================================

-- A1. Telefone -> E.164 quando dá para inferir; senão fica como digitado (trim).
DO $$
DECLARE r record; v_id uuid; n int := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (' +55 (11) 99999-9999 ', '+5511999999999'),   -- com +55 e máscara
    ('(11) 99999-9999',       '+5511999999999'),
    ('11999999999',           '+5511999999999'),
    ('11 3333-4444',          '+551133334444'),    -- fixo, 10 dígitos
    ('5511999999999',         '+5511999999999'),   -- já com o país, sem +
    ('+5511999999999',        '+5511999999999'),   -- já em E.164 (idempotente)
    ('011 99999-9999',        '+5511999999999'),   -- zero de operadora
    ('(55) 99999-1234',       '+5555999991234'),   -- DDD 55 (RS), 11 dígitos: não é o país
    ('55999991234',           '+5555999991234'),
    ('999991234',             '999991234'),        -- 9 dígitos, sem DDD: como veio
    ('+351 912 345 678',      '+351 912 345 678'), -- internacional (não começa com 55): como veio
    ('(10) 99999-9999',       '(10) 99999-9999'),  -- DDD 10 não existe: como veio
    ('abc',                   'abc'),
    ('   ',                   NULL)
  ) AS v(entrada, esperado)
  LOOP
    v_id := gen_random_uuid();
    INSERT INTO public.fornecedores (id, nome, telefone) VALUES (v_id, 'Teste Telefone', r.entrada);
    PERFORM pg_temp.igual(pg_temp.f(v_id, 'telefone'), r.esperado, format('telefone %L', r.entrada));
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'A1 telefone: % casos ok', n;
END $$;

-- A2. Nome: espaços, prefixo de CNPJ de MEI, CPF no fim; guarda o original em notes; não muda a caixa.
DO $$
DECLARE r record; v_id uuid; n int := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('  Ana   Souza  ',                    'Ana Souza',      NULL),
    ('ANA SOUZA',                          'ANA SOUZA',      NULL),                                        -- a caixa não muda
    ('59.393.283 SOFIA RIBEIRO',           'SOFIA RIBEIRO',  '[Nome original no cadastro: 59.393.283 SOFIA RIBEIRO]'),
    ('59393283 SOFIA RIBEIRO',             'SOFIA RIBEIRO',  '[Nome original no cadastro: 59393283 SOFIA RIBEIRO]'),
    ('Cris Silva 39982285866',             'Cris Silva',     '[Nome original no cadastro: Cris Silva 39982285866]'),
    ('Cris Silva 399.822.858-66',          'Cris Silva',     '[Nome original no cadastro: Cris Silva 399.822.858-66]'),
    ('59.393.283  JOÃO   DA SILVA 39982285866', 'JOÃO DA SILVA', '[Nome original no cadastro: 59.393.283  JOÃO   DA SILVA 39982285866]'),   -- o original vai como chegou
    ('123.456.789-09',                     '123.456.789-09', NULL),                                        -- só número: não esvazia
    ('Studio 54',                          'Studio 54',      NULL),                                        -- número que é parte do nome fica
    ('2 Irmãos Filmes',                    '2 Irmãos Filmes', NULL)
  ) AS v(entrada, esperado, nota)
  LOOP
    v_id := gen_random_uuid();
    INSERT INTO public.fornecedores (id, nome) VALUES (v_id, r.entrada);
    PERFORM pg_temp.igual(pg_temp.f(v_id, 'nome'), r.esperado, format('nome %L', r.entrada));
    PERFORM pg_temp.igual(pg_temp.f(v_id, 'notes'), r.nota,    format('notes do nome %L', r.entrada));
    n := n + 1;
  END LOOP;

  -- Com notes já preenchido: o original entra no fim, em outra linha, sem apagar o que existia.
  v_id := gen_random_uuid();
  INSERT INTO public.fornecedores (id, nome, notes) VALUES (v_id, 'Beto Lima 52998224725', '  já tinha observação  ');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'nome'), 'Beto Lima', 'nome com notes existentes');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'notes'),
    'já tinha observação' || chr(10) || '[Nome original no cadastro: Beto Lima 52998224725]', 'notes existentes + original');
  RAISE NOTICE 'A2 nome: % casos ok', n + 1;
END $$;

-- A3. E-mail: minúsculas, sem espaços, vazio vira NULL.
DO $$
DECLARE r record; v_id uuid; n int := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('  Ana.Souza@GMAIL.com ', 'ana.souza@gmail.com'),
    ('a na@x.com',             'ana@x.com'),
    ('   ',                    NULL)
  ) AS v(entrada, esperado)
  LOOP
    v_id := gen_random_uuid();
    INSERT INTO public.fornecedores (id, nome, email) VALUES (v_id, 'Teste Email', r.entrada);
    PERFORM pg_temp.igual(pg_temp.f(v_id, 'email'), r.esperado, format('email %L', r.entrada));
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'A3 email: % casos ok', n;
END $$;

-- A4. Documento (cnpj guarda CPF e CNPJ): invisíveis fora; 11 ou 14 dígitos viram só dígitos.
DO $$
DECLARE r record; v_id uuid; n int := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('33.712.123/0001' || chr(173) || '-04', '33712123000104'),    -- hífen suave (U+00AD) vindo de copiar/colar
    ('33.712.123/0001' || chr(8203) || '-04', '33712123000104'),   -- espaço de largura zero
    ('529.982.247-25',                       '52998224725'),       -- CPF mascarado
    ('  11222333000181 ',                    '11222333000181'),    -- CNPJ só dígitos, com espaços
    ('11.222.333/0001-81',                   '11222333000181'),
    ('52998224725',                          '52998224725'),       -- idempotente
    ('12345',                                '12345'),             -- fora do padrão: como veio
    ('1234567890123',                        '1234567890123'),     -- 13 dígitos: como veio
    ('   ',                                  NULL)
  ) AS v(entrada, esperado)
  LOOP
    v_id := gen_random_uuid();
    INSERT INTO public.fornecedores (id, nome, cnpj) VALUES (v_id, 'Teste Documento', r.entrada);
    PERFORM pg_temp.igual(pg_temp.f(v_id, 'cnpj'), r.esperado, format('cnpj %L', r.entrada));
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'A4 documento: % casos ok', n;
END $$;

-- A5. Cidade, payment_info e notes.
DO $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.fornecedores (id, nome, cidade, payment_info, notes)
  VALUES (v_id, 'Teste Textos', '  São   Paulo,  SP ', E'  PIX (CPF): 529.982.247-25\nBanco: Nubank (260)  ', E'  linha 1\nlinha 2 ');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'cidade'), 'São Paulo, SP', 'cidade: trim e espaços');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'payment_info'), E'PIX (CPF): 529.982.247-25\nBanco: Nubank (260)', 'payment_info: só btrim, preserva a quebra');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'notes'), E'linha 1\nlinha 2', 'notes: só btrim, preserva a quebra');

  v_id := gen_random_uuid();
  INSERT INTO public.fornecedores (id, nome, cidade, payment_info, notes) VALUES (v_id, 'Teste Vazios', '   ', E' \n ', '  ');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'cidade'), NULL, 'cidade vazia vira NULL');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'payment_info'), NULL, 'payment_info vazio vira NULL');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'notes'), NULL, 'notes vazio vira NULL');
  RAISE NOTICE 'A5 cidade/pagamento/notes ok';
END $$;

-- A6. O trigger não mexe em id, created_at, updated_at, origem, status_cadastro, tipo nem created_by.
DO $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.fornecedores (id, nome, tipo, origem, status_cadastro, created_at, updated_at)
  VALUES (v_id, 'Teste Intocados', 'empresa', 'interno', 'aprovado', '2026-01-02 03:04:05+00', '2026-02-03 04:05:06+00');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'tipo'), 'empresa', 'tipo intocado');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'origem'), 'interno', 'origem intocada');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'status_cadastro'), 'aprovado', 'status_cadastro intocado');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'created_at'), '2026-01-02 03:04:05+00', 'created_at intocado');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'updated_at'), '2026-02-03 04:05:06+00', 'updated_at não é forçado');
  RAISE NOTICE 'A6 colunas intocadas ok';
END $$;

-- ============================================================================
-- B) UPDATE: só normaliza a coluna que mudou
-- ============================================================================
-- Cria uma linha "antiga", fora do padrão, desligando o trigger só para o INSERT.
ALTER TABLE public.fornecedores DISABLE TRIGGER trg_fornecedores_normalizar;
INSERT INTO public.fornecedores (id, nome, cnpj, telefone, email, cidade, payment_info, notes, origem, status_cadastro)
VALUES ('00000000-0000-4000-f000-000000000001', 'ANTIGO   FILMES ', '33.712.123/0001-04', '(11) 98888-7777', ' Antigo@X.com ',
        ' Rio  de Janeiro ', ' texto livre antigo ', ' nota antiga ', 'autocadastro', 'pendente');
ALTER TABLE public.fornecedores ENABLE TRIGGER trg_fornecedores_normalizar;

DO $$
DECLARE v_id constant uuid := '00000000-0000-4000-f000-000000000001';
BEGIN
  -- B1. Aprovar o cadastro antigo não reescreve nenhum outro campo.
  UPDATE public.fornecedores SET status_cadastro = 'aprovado' WHERE id = v_id;
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'nome'), 'ANTIGO   FILMES ', 'UPDATE de status não mexe no nome');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'cnpj'), '33.712.123/0001-04', 'UPDATE de status não mexe no cnpj');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'telefone'), '(11) 98888-7777', 'UPDATE de status não mexe no telefone');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'email'), ' Antigo@X.com ', 'UPDATE de status não mexe no e-mail');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'cidade'), ' Rio  de Janeiro ', 'UPDATE de status não mexe na cidade');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'payment_info'), ' texto livre antigo ', 'UPDATE de status não mexe no pagamento');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'notes'), ' nota antiga ', 'UPDATE de status não mexe nas notas');

  -- B2. Editar o telefone normaliza só o telefone.
  UPDATE public.fornecedores SET telefone = '11 91111-2222' WHERE id = v_id;
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'telefone'), '+5511911112222', 'UPDATE do telefone normaliza');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'cnpj'), '33.712.123/0001-04', 'UPDATE do telefone não mexe no cnpj');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'email'), ' Antigo@X.com ', 'UPDATE do telefone não mexe no e-mail');

  -- B3. Editar o documento normaliza só o documento.
  UPDATE public.fornecedores SET cnpj = '33.712.123/0001-04' WHERE id = v_id;       -- mesmo valor: não mudou
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'cnpj'), '33.712.123/0001-04', 'valor igual não é renormalizado');
  UPDATE public.fornecedores SET cnpj = '33.712.123/0001-04 ' WHERE id = v_id;      -- mudou (espaço): normaliza
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'cnpj'), '33712123000104', 'UPDATE do cnpj normaliza');

  -- B4. Editar o nome tirando o número: guarda o original nas notas.
  UPDATE public.fornecedores SET nome = '59.393.283 NOVA SILVA' WHERE id = v_id;
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'nome'), 'NOVA SILVA', 'UPDATE do nome tira o prefixo');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'notes'),
    'nota antiga' || chr(10) || '[Nome original no cadastro: 59.393.283 NOVA SILVA]', 'UPDATE do nome guarda o original');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'telefone'), '+5511911112222', 'UPDATE do nome não refaz o telefone');
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'payment_info'), ' texto livre antigo ', 'UPDATE do nome não mexe no pagamento');

  -- B5. Repetir o mesmo nome não duplica a linha de original.
  UPDATE public.fornecedores SET nome = '59.393.283 NOVA SILVA' WHERE id = v_id;
  PERFORM pg_temp.igual(pg_temp.f(v_id, 'notes'),
    'nota antiga' || chr(10) || '[Nome original no cadastro: 59.393.283 NOVA SILVA]', 'não duplica a linha de original');
  RAISE NOTICE 'B updates por coluna ok';
END $$;

-- ============================================================================
-- C) O trigger nunca dá RAISE EXCEPTION
-- ============================================================================
DO $$
BEGIN
  PERFORM pg_temp.confere(
    NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                  AND proname IN ('fornecedores_normalizar', 'fornecedor_servicos_normalizar')
                  AND prosrc ILIKE '%raise exception%'),
    'os triggers de normalização não podem ter RAISE EXCEPTION');
  PERFORM pg_temp.confere(
    (SELECT count(*) = 2 FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('trg_fornecedores_normalizar', 'trg_fornecedor_servicos_normalizar') AND tgenabled <> 'D'),
    'os dois triggers existem e estão ligados');
  RAISE NOTICE 'C triggers existem e sem RAISE ok';
END $$;

-- ============================================================================
-- D) fornecedor_servicos: trigger
-- ============================================================================
INSERT INTO public.fornecedores (id, nome) VALUES ('00000000-0000-4000-f000-000000000002', 'Dona dos Serviços');

DO $$
DECLARE
  v_forn constant uuid := '00000000-0000-4000-f000-000000000002';
  v_id   constant uuid := '00000000-0000-4000-f000-0000000000a1';
BEGIN
  INSERT INTO public.fornecedor_servicos (id, fornecedor_id, tipo_servico, valor, notes)
  VALUES (v_id, v_forn, '  Filmmaker    Drone ', 800, '   ');
  PERFORM pg_temp.igual(pg_temp.s(v_id, 'tipo_servico'), 'Filmmaker Drone', 'tipo_servico: trim e espaços');
  PERFORM pg_temp.igual(pg_temp.s(v_id, 'notes'), NULL, 'notes de serviço vazio vira NULL');

  UPDATE public.fornecedor_servicos SET notes = '  inclui kit de lentes ' WHERE id = v_id;
  PERFORM pg_temp.igual(pg_temp.s(v_id, 'notes'), 'inclui kit de lentes', 'UPDATE de notes de serviço');

  -- Serviço antigo fora do padrão: mexer só no valor não reescreve o tipo.
  ALTER TABLE public.fornecedor_servicos DISABLE TRIGGER trg_fornecedor_servicos_normalizar;
  INSERT INTO public.fornecedor_servicos (id, fornecedor_id, tipo_servico, valor, notes)
  VALUES ('00000000-0000-4000-f000-0000000000a2', v_forn, '  Editor   ', 100, ' antiga ');
  ALTER TABLE public.fornecedor_servicos ENABLE TRIGGER trg_fornecedor_servicos_normalizar;
  UPDATE public.fornecedor_servicos SET valor = 200 WHERE id = '00000000-0000-4000-f000-0000000000a2';
  PERFORM pg_temp.igual(pg_temp.s('00000000-0000-4000-f000-0000000000a2', 'tipo_servico'), '  Editor   ', 'UPDATE do valor não mexe no tipo');
  PERFORM pg_temp.igual(pg_temp.s('00000000-0000-4000-f000-0000000000a2', 'notes'), ' antiga ', 'UPDATE do valor não mexe nas notas');
  RAISE NOTICE 'D fornecedor_servicos ok';
END $$;

-- ============================================================================
-- E) RLS DO CADASTRO PÚBLICO (anon)
-- ============================================================================
-- Fixtures (como postgres): alguém da equipe como `created_by`, e fornecedores em vários estados.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-a000-0000000000d1', 'producao@teste.invalid');
INSERT INTO public.app_users (id, auth_user_id, full_name, email, role, status)
VALUES ('00000000-0000-4000-b000-0000000000d1', '00000000-0000-4000-a000-0000000000d1', 'Pessoa Producao', 'producao@teste.invalid', 'producao', 'ativo');

INSERT INTO public.fornecedores (id, nome, origem, status_cadastro, created_at) VALUES
  ('00000000-0000-4000-f000-0000000000b1', 'Pendente Agora',    'autocadastro', 'pendente', now()),
  ('00000000-0000-4000-f000-0000000000b2', 'Pendente 1h',       'autocadastro', 'pendente', now() - interval '1 hour'),
  ('00000000-0000-4000-f000-0000000000b3', 'Pendente 3h',       'autocadastro', 'pendente', now() - interval '3 hours'),
  ('00000000-0000-4000-f000-0000000000b4', 'Aprovado',          'autocadastro', 'aprovado', now()),
  ('00000000-0000-4000-f000-0000000000b5', 'Interno Pendente',  'manual',       'pendente', now());

-- A função só devolve boolean, roda como dono (SECURITY DEFINER) e o anon pode chamá-la.
DO $$
BEGIN
  PERFORM pg_temp.confere((SELECT prosecdef FROM pg_proc WHERE oid = 'public.fornecedor_aceita_servico_anon(uuid)'::regprocedure), 'função SECURITY DEFINER');
  PERFORM pg_temp.confere((SELECT prorettype = 'boolean'::regtype FROM pg_proc WHERE oid = 'public.fornecedor_aceita_servico_anon(uuid)'::regprocedure), 'função devolve boolean');
  PERFORM pg_temp.confere(has_function_privilege('anon', 'public.fornecedor_aceita_servico_anon(uuid)', 'EXECUTE'), 'anon executa a função');
  PERFORM pg_temp.confere(NOT has_function_privilege('public', 'public.fornecedor_aceita_servico_anon(uuid)', 'EXECUTE'), 'PUBLIC não executa a função');
END $$;

SET LOCAL ROLE anon;

-- E1. fornecedores: só entra pendente + autocadastro + sem created_by.
SELECT pg_temp.deve_passar(
  $q$INSERT INTO public.fornecedores (id, nome, origem, status_cadastro, tipo, cidade, created_at, updated_at)
     VALUES ('00000000-0000-4000-f000-0000000000c1', 'Cadastro Público', 'autocadastro', 'pendente', 'profissional', 'São Paulo, SP', now(), now())$q$,
  'anon cadastra fornecedor pendente/autocadastro');
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedores (id, nome, origem, status_cadastro) VALUES (gen_random_uuid(), 'Sem Pendente', 'autocadastro', 'aprovado')$q$,
  'anon não cria fornecedor já aprovado');
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedores (id, nome, origem, status_cadastro) VALUES (gen_random_uuid(), 'Origem Interna', 'interno', 'pendente')$q$,
  'anon não cria fornecedor com origem interno');
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedores (id, nome, origem, status_cadastro) VALUES (gen_random_uuid(), 'Origem Manual', 'manual', 'pendente')$q$,
  'anon não cria fornecedor com origem manual');
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedores (id, nome, origem, status_cadastro, created_by) VALUES (gen_random_uuid(), 'Com Autor', 'autocadastro', 'pendente', '00000000-0000-4000-b000-0000000000d1')$q$,
  'anon não cria fornecedor com created_by');
-- O default de status/origem (aprovado/manual) também não passa: o front sempre manda os dois.
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedores (id, nome) VALUES (gen_random_uuid(), 'Sem Status')$q$,
  'anon não cria fornecedor sem informar status/origem');

-- E2. anon continua sem ler, alterar ou apagar.
SELECT pg_temp.nao_le('public.fornecedores', 'anon lê fornecedores');
SELECT pg_temp.nao_le('public.fornecedor_servicos', 'anon lê fornecedor_servicos');
SELECT pg_temp.nao_altera($q$UPDATE public.fornecedores SET nome = 'hack'$q$, 'anon altera fornecedores');
SELECT pg_temp.nao_altera($q$DELETE FROM public.fornecedores$q$, 'anon apaga fornecedores');
SELECT pg_temp.nao_altera($q$UPDATE public.fornecedor_servicos SET tipo_servico = 'hack'$q$, 'anon altera serviços');
SELECT pg_temp.nao_altera($q$DELETE FROM public.fornecedor_servicos$q$, 'anon apaga serviços');

-- E3. fornecedor_servicos: só para autocadastro pendente recente.
-- O fluxo real: o fornecedor acabou de ser inserido (E1) e logo depois entram os serviços.
SELECT pg_temp.deve_passar(
  $q$INSERT INTO public.fornecedor_servicos (fornecedor_id, tipo_servico, valor, notes)
     VALUES ('00000000-0000-4000-f000-0000000000c1', 'Filmmaker', 800, NULL)$q$,
  'anon cadastra serviço do fornecedor que acabou de cadastrar');
SELECT pg_temp.deve_passar(
  $q$INSERT INTO public.fornecedor_servicos (fornecedor_id, tipo_servico) VALUES ('00000000-0000-4000-f000-0000000000b1', 'Som')$q$,
  'anon cadastra serviço de pendente recente');
SELECT pg_temp.deve_passar(
  $q$INSERT INTO public.fornecedor_servicos (fornecedor_id, tipo_servico) VALUES ('00000000-0000-4000-f000-0000000000b2', 'Som')$q$,
  'anon cadastra serviço de pendente de 1h');
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedor_servicos (fornecedor_id, tipo_servico) VALUES ('00000000-0000-4000-f000-0000000000b3', 'Som')$q$,
  'anon não cadastra serviço de pendente com mais de 2h');
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedor_servicos (fornecedor_id, tipo_servico) VALUES ('00000000-0000-4000-f000-0000000000b4', 'Som')$q$,
  'anon não cadastra serviço de fornecedor aprovado');
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedor_servicos (fornecedor_id, tipo_servico) VALUES ('00000000-0000-4000-f000-0000000000b5', 'Som')$q$,
  'anon não cadastra serviço de fornecedor interno');
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedor_servicos (fornecedor_id, tipo_servico) VALUES ('00000000-0000-4000-f000-000000000002', 'Som')$q$,
  'anon não cadastra serviço de fornecedor antigo/aprovado');
SELECT pg_temp.deve_negar(
  $q$INSERT INTO public.fornecedor_servicos (fornecedor_id, tipo_servico) VALUES (gen_random_uuid(), 'Som')$q$,
  'anon não cadastra serviço de fornecedor que não existe');

RESET ROLE;

-- E4. O que o anon gravou passou pelo trigger (como postgres, para poder ler).
DO $$
BEGIN
  PERFORM pg_temp.igual(pg_temp.f('00000000-0000-4000-f000-0000000000c1', 'status_cadastro'), 'pendente', 'cadastro público gravado como pendente');
  PERFORM pg_temp.confere((SELECT count(*) = 1 FROM public.fornecedor_servicos WHERE fornecedor_id = '00000000-0000-4000-f000-0000000000c1'), 'serviço do cadastro público gravado');
  RAISE NOTICE 'E RLS do anon ok';
END $$;

-- E5. A equipe (authenticated) continua com acesso total. Só roda se o ambiente permitir simular
-- alguém da equipe (is_equipe_interna() verdadeiro); senão avisa e segue.
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF public.is_equipe_interna() THEN
    PERFORM pg_temp.deve_passar(
      $q$INSERT INTO public.fornecedores (id, nome, origem, status_cadastro) VALUES ('00000000-0000-4000-f000-0000000000e1', 'Cadastro Interno', 'interno', 'aprovado')$q$,
      'equipe cria fornecedor aprovado/interno');
    PERFORM pg_temp.deve_passar(
      $q$UPDATE public.fornecedores SET status_cadastro = 'aprovado' WHERE id = '00000000-0000-4000-f000-0000000000b1'$q$,
      'equipe aprova cadastro pendente');
    PERFORM pg_temp.deve_passar(
      $q$INSERT INTO public.fornecedor_servicos (fornecedor_id, tipo_servico) VALUES ('00000000-0000-4000-f000-0000000000e1', 'Edição')$q$,
      'equipe cria serviço de fornecedor aprovado');
    RAISE NOTICE 'E5 equipe (authenticated) ok';
  ELSE
    RAISE NOTICE 'E5 pulado: is_equipe_interna() é falso neste ambiente (sem usuário da equipe simulado)';
  END IF;
END $$;
RESET ROLE;

SELECT 'TODOS OS TESTES PASSARAM' AS resultado;

ROLLBACK;
