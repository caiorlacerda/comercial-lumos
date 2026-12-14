-- 2026121400_fornecedores_normalizacao_e_rls_anon.sql
--
-- Fornecedores: normalização de dados na gravação + endurecimento do cadastro público (anon).
--
-- O QUE FAZ
--   1. RLS do cadastro público (anon):
--        a) `fornecedores`: o anon só consegue INSERIR um fornecedor "pendente", de origem
--           "autocadastro" e sem `created_by` (antes aceitava qualquer linha: `WITH CHECK (true)`).
--        b) `fornecedor_servicos`: o anon só consegue INSERIR serviço de um fornecedor que acabou de
--           se cadastrar (pendente, autocadastro, criado nas últimas 2 horas). A conferência é feita por
--           uma função SECURITY DEFINER que só devolve boolean (o anon continua sem SELECT na tabela).
--   2. Triggers de normalização (`BEFORE INSERT OR UPDATE`), que NUNCA dão erro e, no UPDATE, só mexem
--      na coluna que mudou:
--        `fornecedores`: nome, email, cnpj (CPF ou CNPJ), telefone (E.164), cidade, payment_info, notes.
--        `fornecedor_servicos`: tipo_servico, notes.
--
-- O QUE NÃO FAZ
--   - Não cria colunas, não apaga nada, não altera as policies de `authenticated` nem os GRANTs.
--   - NÃO ALTERA NENHUM REGISTRO EXISTENTE: sem UPDATE/INSERT/DELETE em dados. As linhas antigas só
--     são normalizadas quando alguém as editar (e, mesmo assim, só a coluna editada).
--
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio.
-- Teste: supabase/tests/test_fornecedores_normalizacao.sql (BEGIN ... ROLLBACK, não deixa dado).

BEGIN;

-- ============================================================================
-- 1. RLS DO CADASTRO PÚBLICO
-- ============================================================================

-- 1a. fornecedores: só entra como pendente, autocadastro e sem autor interno.
DROP POLICY IF EXISTS "anon pode cadastrar fornecedor" ON public.fornecedores;
CREATE POLICY "anon pode cadastrar fornecedor"
  ON public.fornecedores
  FOR INSERT
  TO anon
  WITH CHECK (
    status_cadastro = 'pendente'
    AND origem = 'autocadastro'
    AND created_by IS NULL
  );

-- 1b. fornecedor_servicos: só para um autocadastro recém-criado.
-- SECURITY DEFINER porque o anon não pode ler `fornecedores`; a função só diz sim ou não.
CREATE OR REPLACE FUNCTION public.fornecedor_aceita_servico_anon(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.fornecedores f
     WHERE f.id = p_id
       AND f.status_cadastro = 'pendente'
       AND f.origem = 'autocadastro'
       AND f.created_at > now() - interval '2 hours'
  );
$$;

REVOKE ALL ON FUNCTION public.fornecedor_aceita_servico_anon(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fornecedor_aceita_servico_anon(uuid) TO anon, authenticated;

DROP POLICY IF EXISTS "anon pode cadastrar servicos de fornecedor" ON public.fornecedor_servicos;
CREATE POLICY "anon pode cadastrar servicos de fornecedor"
  ON public.fornecedor_servicos
  FOR INSERT
  TO anon
  WITH CHECK (public.fornecedor_aceita_servico_anon(fornecedor_id));

-- ============================================================================
-- 2. NORMALIZAÇÃO NA GRAVAÇÃO: fornecedores
-- ============================================================================
-- Cada regra fica no seu próprio bloco BEGIN ... EXCEPTION: se uma falhar por qualquer motivo, o valor
-- fica como veio e o cadastro é salvo do mesmo jeito. Este trigger nunca usa RAISE EXCEPTION.
-- Não mexe em: id, created_at, created_by, origem, status_cadastro, tipo, updated_at.

CREATE OR REPLACE FUNCTION public.fornecedores_normalizar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  -- Caracteres invisíveis de copiar/colar: hífen suave, espaços de largura zero, marcas de direção.
  -- btrim() sem 2º argumento só tira o espaço comum; aqui também tab, quebras de linha e espaço sem quebra.
  v_esp  constant text := E' \t\r\n' || chr(160);
  v_inv  constant text := '[' || chr(173) || chr(8203) || '-' || chr(8207) || chr(8232) || '-' || chr(8238)
                              || chr(8288) || '-' || chr(8292) || chr(65279) || ']';
  -- DDDs que existem no Brasil.
  v_ddds constant text[] := ARRAY[
    '11','12','13','14','15','16','17','18','19',
    '21','22','24','27','28',
    '31','32','33','34','35','37','38',
    '41','42','43','44','45','46','47','48','49',
    '51','53','54','55',
    '61','62','63','64','65','66','67','68','69',
    '71','73','74','75','77','79',
    '81','82','83','84','85','86','87','88','89',
    '91','92','93','94','95','96','97','98','99'
  ];
  v          text;
  v_limpo    text;
  v_dig      text;
  v_mais     boolean;
  v_original text;   -- nome como chegou, quando um número é tirado dele
  v_linha    text;
BEGIN
  -- ---- nome -----------------------------------------------------------------
  IF TG_OP = 'INSERT' OR NEW.nome IS DISTINCT FROM OLD.nome THEN
    BEGIN
      IF NEW.nome IS NOT NULL THEN
        v_original := btrim(NEW.nome, v_esp);
        v := btrim(regexp_replace(NEW.nome, '\s+', ' ', 'g'));
        -- Razão social de MEI colada no nome: "59.393.283 SOFIA RIBEIRO" -> "SOFIA RIBEIRO".
        v := btrim(regexp_replace(v, '^\d{2}\.?\d{3}\.?\d{3}\s+(?=[[:alpha:]])', ''));
        -- CPF no fim do nome: "Cris Silva 399.822.858-66" -> "Cris Silva".
        v := btrim(regexp_replace(v, '\s+\d{3}\.?\d{3}\.?\d{3}-?\d{2}$', ''));
        IF v = '' THEN
          -- Nome só com número: não esvazia, mantém como veio (sem o número, não sobra nada).
          NEW.nome := btrim(regexp_replace(NEW.nome, '\s+', ' ', 'g'));
          v_original := NULL;
        ELSE
          NEW.nome := v;
          -- Só guarda o original quando algo foi removido (comparando só o espaçamento normalizado).
          IF v = btrim(regexp_replace(v_original, '\s+', ' ', 'g')) THEN
            v_original := NULL;
          END IF;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_original := NULL;
    END;
  END IF;

  -- ---- email ----------------------------------------------------------------
  IF TG_OP = 'INSERT' OR NEW.email IS DISTINCT FROM OLD.email THEN
    BEGIN
      IF NEW.email IS NOT NULL THEN
        v := lower(regexp_replace(NEW.email, '\s', '', 'g'));
        NEW.email := NULLIF(v, '');
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  -- ---- cnpj (guarda CPF e CNPJ) ----------------------------------------------
  IF TG_OP = 'INSERT' OR NEW.cnpj IS DISTINCT FROM OLD.cnpj THEN
    BEGIN
      IF NEW.cnpj IS NOT NULL THEN
        v := btrim(regexp_replace(NEW.cnpj, v_inv, '', 'g'), v_esp);
        v_dig := regexp_replace(v, '\D', '', 'g');
        IF v = '' THEN
          NEW.cnpj := NULL;
        ELSIF length(v_dig) IN (11, 14) THEN
          NEW.cnpj := v_dig;
        ELSE
          NEW.cnpj := v;   -- fora do padrão: mantém como veio (sem invisíveis e sem espaços nas pontas)
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  -- ---- telefone -> E.164 quando dá para inferir --------------------------------
  IF TG_OP = 'INSERT' OR NEW.telefone IS DISTINCT FROM OLD.telefone THEN
    BEGIN
      IF NEW.telefone IS NOT NULL THEN
        v := btrim(NEW.telefone, v_esp);
        IF v = '' THEN
          NEW.telefone := NULL;
        ELSE
          v_limpo := btrim(regexp_replace(v, v_inv, '', 'g'), v_esp);
          v_mais  := left(v_limpo, 1) = '+';
          v_dig   := regexp_replace(regexp_replace(v_limpo, '\D', '', 'g'), '^0+', '');   -- sem zero de operadora
          IF v_mais AND left(v_dig, 2) <> '55' THEN
            NEW.telefone := v;                                              -- internacional: como veio
          ELSIF length(v_dig) IN (10, 11) AND left(v_dig, 2) = ANY (v_ddds) THEN
            NEW.telefone := '+55' || v_dig;                                 -- DDD + número (inclui DDD 55)
          ELSIF length(v_dig) IN (12, 13) AND left(v_dig, 2) = '55' THEN
            NEW.telefone := '+' || v_dig;                                   -- já tem o código do país
          ELSE
            NEW.telefone := v;                                              -- não dá para inferir: como digitado
          END IF;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  -- ---- cidade ---------------------------------------------------------------
  IF TG_OP = 'INSERT' OR NEW.cidade IS DISTINCT FROM OLD.cidade THEN
    BEGIN
      IF NEW.cidade IS NOT NULL THEN
        NEW.cidade := NULLIF(btrim(regexp_replace(NEW.cidade, '\s+', ' ', 'g')), '');
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  -- ---- payment_info (só btrim: preserva as quebras de linha) ----------------------
  IF TG_OP = 'INSERT' OR NEW.payment_info IS DISTINCT FROM OLD.payment_info THEN
    BEGIN
      IF NEW.payment_info IS NOT NULL THEN
        NEW.payment_info := NULLIF(btrim(NEW.payment_info, v_esp), '');
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  -- ---- notes (só btrim) + registro do nome original quando um número foi tirado dele -------
  IF TG_OP = 'INSERT' OR NEW.notes IS DISTINCT FROM OLD.notes OR v_original IS NOT NULL THEN
    BEGIN
      IF NEW.notes IS NOT NULL THEN
        NEW.notes := NULLIF(btrim(NEW.notes, v_esp), '');
      END IF;
      IF v_original IS NOT NULL THEN
        v_linha := '[Nome original no cadastro: ' || v_original || ']';
        IF position(v_linha in coalesce(NEW.notes, '')) = 0 THEN
          NEW.notes := CASE WHEN NEW.notes IS NULL THEN v_linha ELSE NEW.notes || chr(10) || v_linha END;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fornecedores_normalizar ON public.fornecedores;
CREATE TRIGGER trg_fornecedores_normalizar
  BEFORE INSERT OR UPDATE ON public.fornecedores
  FOR EACH ROW
  EXECUTE FUNCTION public.fornecedores_normalizar();

-- ============================================================================
-- 3. NORMALIZAÇÃO NA GRAVAÇÃO: fornecedor_servicos
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fornecedor_servicos_normalizar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_esp constant text := E' \t\r\n' || chr(160);   -- btrim() sozinho só tira o espaço comum
  v     text;
BEGIN
  IF TG_OP = 'INSERT' OR NEW.tipo_servico IS DISTINCT FROM OLD.tipo_servico THEN
    BEGIN
      IF NEW.tipo_servico IS NOT NULL THEN
        v := btrim(regexp_replace(NEW.tipo_servico, '\s+', ' ', 'g'));
        IF v <> '' THEN NEW.tipo_servico := v; END IF;   -- nunca esvazia o tipo de serviço
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF TG_OP = 'INSERT' OR NEW.notes IS DISTINCT FROM OLD.notes THEN
    BEGIN
      IF NEW.notes IS NOT NULL THEN
        NEW.notes := NULLIF(btrim(NEW.notes, v_esp), '');
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fornecedor_servicos_normalizar ON public.fornecedor_servicos;
CREATE TRIGGER trg_fornecedor_servicos_normalizar
  BEFORE INSERT OR UPDATE ON public.fornecedor_servicos
  FOR EACH ROW
  EXECUTE FUNCTION public.fornecedor_servicos_normalizar();

NOTIFY pgrst, 'reload schema';

COMMIT;
