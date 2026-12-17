-- 2026121900_fornecedores_pessoa_empresa.sql
--
-- Fornecedores: separa o cadastro de Pessoa (profissional/freela) do cadastro de Empresa.
--
-- POR QUE
--   A coluna `cnpj` guardava CPF ou CNPJ e não havia onde gravar CPF, RG nem data de nascimento. Quem
--   recebe por PJ informava o CNPJ no lugar do próprio CPF, e a lista de credenciamento das Diárias saía
--   com CNPJ onde se esperava CPF.
--
-- O QUE FAZ
--   1. Colunas novas em `fornecedores`, todas opcionais: cpf, rg, data_nascimento, razao_social, contato_nome.
--      A partir daqui `cnpj` é só o CNPJ da empresa (a própria, ou a PJ que paga o profissional).
--   2. CHECK em `tipo`: 'profissional' ou 'empresa'.
--   3. O trigger de normalização passa a cuidar das colunas novas (mantendo tudo o que já fazia).
--   4. BACKFILL: profissional com 11 dígitos em `cnpj` e sem `cpf` tem o número movido para `cpf`
--      (e `cnpj` fica NULL). Quem tem 14 dígitos em `cnpj` não é tocado.
--   5. Cadastro público (anon): o banco passa a exigir CPF, RG e data de nascimento do profissional, e
--      CNPJ e razão social da empresa.
--
-- O QUE NÃO FAZ
--   - Não apaga coluna nem registro. Não exige nada dos registros antigos.
--   - Não altera as policies de `authenticated`, as de `fornecedor_servicos` nem os GRANTs.
--
-- ORDEM DE APLICAÇÃO: publicar o front (merge) ANTES de rodar este arquivo. O front novo funciona sem as
-- colunas; o formulário público ANTIGO passa a ser recusado pela policy depois que este arquivo roda.
--
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio.
-- Teste: supabase/tests/test_fornecedores_normalizacao.sql (BEGIN ... ROLLBACK, não deixa dado).
--
-- DESFAZER, nesta ordem (os passos 4 apagam RG, nascimento, razão social e contato: exporte antes):
--     1) UPDATE public.fornecedores SET cnpj = cpf WHERE cnpj IS NULL AND cpf IS NOT NULL;
--     2) rodar de novo 2026121400_fornecedores_normalizacao_e_rls_anon.sql  (volta a policy e o trigger);
--     3) ALTER TABLE public.fornecedores DROP CONSTRAINT IF EXISTS fornecedores_tipo_check;
--     4) ALTER TABLE public.fornecedores DROP COLUMN IF EXISTS cpf, DROP COLUMN IF EXISTS rg,
--          DROP COLUMN IF EXISTS data_nascimento, DROP COLUMN IF EXISTS razao_social,
--          DROP COLUMN IF EXISTS contato_nome;
--     5) NOTIFY pgrst, 'reload schema';

BEGIN;

-- ============================================================================
-- 1. COLUNAS NOVAS
-- ============================================================================
ALTER TABLE public.fornecedores
  ADD COLUMN IF NOT EXISTS cpf             text,
  ADD COLUMN IF NOT EXISTS rg              text,
  ADD COLUMN IF NOT EXISTS data_nascimento date,
  ADD COLUMN IF NOT EXISTS razao_social    text,
  ADD COLUMN IF NOT EXISTS contato_nome    text;

-- ============================================================================
-- 2. tipo: só 'profissional' ou 'empresa'
-- ============================================================================
ALTER TABLE public.fornecedores DROP CONSTRAINT IF EXISTS fornecedores_tipo_check;
ALTER TABLE public.fornecedores
  ADD CONSTRAINT fornecedores_tipo_check CHECK (tipo IN ('profissional', 'empresa'));

-- ============================================================================
-- 3. NORMALIZAÇÃO NA GRAVAÇÃO (a mesma da 2026121400, mais cpf, rg, razao_social e contato_nome)
-- ============================================================================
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

  -- ---- cpf (só dígitos; vazio vira NULL) ----------------------------------------
  IF TG_OP = 'INSERT' OR NEW.cpf IS DISTINCT FROM OLD.cpf THEN
    BEGIN
      IF NEW.cpf IS NOT NULL THEN
        NEW.cpf := NULLIF(regexp_replace(NEW.cpf, '\D', '', 'g'), '');
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  -- ---- rg, razao_social, contato_nome (só btrim; vazio vira NULL) ---------------
  IF TG_OP = 'INSERT' OR NEW.rg IS DISTINCT FROM OLD.rg THEN
    BEGIN
      NEW.rg := NULLIF(btrim(coalesce(NEW.rg, ''), v_esp), '');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF TG_OP = 'INSERT' OR NEW.razao_social IS DISTINCT FROM OLD.razao_social THEN
    BEGIN
      NEW.razao_social := NULLIF(btrim(coalesce(NEW.razao_social, ''), v_esp), '');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF TG_OP = 'INSERT' OR NEW.contato_nome IS DISTINCT FROM OLD.contato_nome THEN
    BEGIN
      NEW.contato_nome := NULLIF(btrim(coalesce(NEW.contato_nome, ''), v_esp), '');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 4. BACKFILL: CPF que estava na coluna `cnpj`
-- ============================================================================
UPDATE public.fornecedores
   SET cpf  = regexp_replace(cnpj, '\D', '', 'g'),
       cnpj = NULL
 WHERE tipo = 'profissional'
   AND cpf IS NULL
   AND regexp_replace(coalesce(cnpj, ''), '\D', '', 'g') ~ '^\d{11}$';

-- ============================================================================
-- 5. CADASTRO PÚBLICO (anon)
-- ============================================================================
-- Policies permissivas se somam (OR): a antiga, aberta, recriada por 2026082399 em um banco montado do zero,
-- anularia a exigência abaixo. Em produção ela não existe.
DROP POLICY IF EXISTS "fornecedores anon insert" ON public.fornecedores;

DROP POLICY IF EXISTS "anon pode cadastrar fornecedor" ON public.fornecedores;
CREATE POLICY "anon pode cadastrar fornecedor"
  ON public.fornecedores
  FOR INSERT
  TO anon
  WITH CHECK (
    status_cadastro = 'pendente'
    AND origem = 'autocadastro'
    AND created_by IS NULL
    AND (
      (
        tipo = 'profissional'
        AND cpf ~ '^\d{11}$'
        AND nullif(btrim(coalesce(rg, '')), '') IS NOT NULL
        AND data_nascimento IS NOT NULL
        AND (cnpj IS NULL OR cnpj ~ '^\d{14}$')
      )
      OR (
        tipo = 'empresa'
        AND cnpj ~ '^\d{14}$'
        AND nullif(btrim(coalesce(razao_social, '')), '') IS NOT NULL
      )
    )
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
