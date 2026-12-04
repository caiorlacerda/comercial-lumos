-- TIPO DE CONTEÚDO "Performance" (pedido #19 da Ariella, 04/12)
--
-- APLICADA EM PRODUÇÃO em 04/12/2026, com o OK do Caio (via `supabase db query --linked`) e conferida
-- com SELECT. Foi um pedido à parte porque grava numa tabela que já existe.
--
-- O QUE FAZ: acrescenta UMA linha no catálogo public.task_tipos. Não é ALTER: o nome é texto livre
-- (sem enum nem check). Nenhuma tarefa e nenhum tipo existente muda.
-- Em um banco sem ela, o seletor "Tipo de conteúdo" oferece só "Social".
-- Com ela, "Performance" aparece também no app anterior a este pacote (no seletor "+ Tipo", junto
-- com os outros tipos).
-- Idempotente.

INSERT INTO public.task_tipos (nome, cor, ordem)
VALUES ('Performance', '#0ea5e9', 85)
ON CONFLICT (nome) DO NOTHING;

-- PLANO DE VOLTA (as tarefas que usarem o tipo ficam "sem tipo"):
--   DELETE FROM public.task_tipos WHERE nome = 'Performance';
