-- PENDÊNCIAS CAIO & VINI: prioridade de cada item, para o quadro (pedido do Caio, 04/12)
--
-- O QUE FAZ: acrescenta a coluna prioridade em public.socios_todos ('alta' | 'media' | 'baixa'),
-- obrigatória e com padrão 'media'. Os itens que já existem ficam com 'media'.
-- O QUE NÃO FAZ: não altera nenhuma outra tabela, política, permissão ou gatilho. As políticas e os
-- privilégios de socios_todos (2026120300) valem para a coluna nova.
--
-- Pressupõe a 2026120300. Roda uma vez só (falha se a coluna já existir).

ALTER TABLE public.socios_todos
  ADD COLUMN prioridade text NOT NULL DEFAULT 'media' CHECK (prioridade IN ('alta', 'media', 'baixa'));

-- PLANO DE VOLTA (perde só as prioridades marcadas):
--   ALTER TABLE public.socios_todos DROP COLUMN prioridade;
