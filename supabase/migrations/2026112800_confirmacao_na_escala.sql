-- CONFIRMAÇÃO DE CADA PESSOA NA ESCALA DA DIÁRIA (pedido do Caio)
--
-- O time primeiro monta a equipe que quer e depois fala com cada pessoa. Esta coluna guarda se a
-- pessoa já confirmou aquela diária:
--     confirmado_em vazio (NULL)  → "A confirmar"
--     confirmado_em preenchido    → "Confirmado" (e quando foi marcado)
--
-- O QUE FAZ: acrescenta UMA coluna, que aceita vazio, em public.diaria_members.
-- O QUE NÃO FAZ: não altera nenhuma linha (todo mundo que já está escalado fica "a confirmar"),
-- não cria nem muda gatilho, função, política ou permissão, e não mexe em cobrança de nota.
--
-- COBRANÇA DE NOTA: o gatilho trg_nota_escala (2026093305) dispara em INSERT, DELETE e
-- UPDATE OF freela_id, funcao. Marcar ou desmarcar a confirmação grava só confirmado_em,
-- então NÃO dispara. Confira isso em produção com a consulta abaixo.
--
-- As políticas e o GRANT que já existem (diaria_members_all, para o time logado) valem para a coluna nova.
--
-- Seguro rodar mais de uma vez. Não depende de outra migration além da 2026093305 (já aplicada).
-- A tela funciona antes e depois: antes de rodar, a confirmação simplesmente não aparece.
--
-- ═══ ANTES DE RODAR (só leitura) ═══════════════════════════════════════════════════════════
-- Gatilhos que existem hoje na escala. Esperado: trg_nota_escala com
-- "AFTER INSERT OR DELETE OR UPDATE OF freela_id, funcao". Se aparecer algum gatilho com
-- "UPDATE" SEM a lista "OF ...", pare e me mostre o resultado antes de rodar.
--      SELECT tgname, pg_get_triggerdef(oid) AS definicao
--      FROM pg_trigger
--      WHERE tgrelid = 'public.diaria_members'::regclass AND NOT tgisinternal;
-- ═══════════════════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.diaria_members
  ADD COLUMN IF NOT EXISTS confirmado_em timestamptz;

COMMENT ON COLUMN public.diaria_members.confirmado_em IS
  'Quando a pessoa foi marcada como confirmada nesta diária. NULL = a confirmar. Não dispara cobrança de nota.';

-- Faz a API do Supabase enxergar a coluna na hora.
NOTIFY pgrst, 'reload schema';

-- CONFERÊNCIA (uma tabela só): a coluna criada e os gatilhos da escala.
SELECT 'coluna' AS item, column_name::text AS nome,
       data_type || ' / aceita vazio: ' || is_nullable || ' / padrão: ' || COALESCE(column_default, '(nenhum)') AS detalhe
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'diaria_members' AND column_name = 'confirmado_em'
UNION ALL
SELECT 'gatilho', tgname::text, pg_get_triggerdef(oid)
FROM pg_trigger
WHERE tgrelid = 'public.diaria_members'::regclass AND NOT tgisinternal
UNION ALL
SELECT 'linhas', 'escala', count(*)::text || ' pessoas escaladas, ' || count(confirmado_em)::text || ' confirmadas'
FROM public.diaria_members
ORDER BY 1, 2;

-- PLANO DE VOLTA (apaga as confirmações já marcadas; o resto da escala não muda):
--   ALTER TABLE public.diaria_members DROP COLUMN IF EXISTS confirmado_em;
--   NOTIFY pgrst, 'reload schema';
