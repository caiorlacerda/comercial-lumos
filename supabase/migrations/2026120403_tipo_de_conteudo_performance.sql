-- TIPO DE CONTEÚDO "Performance" (pedido #19 da Ariella, 04/12)
--
-- ATENÇÃO: NÃO APLICADA. Espera o OK do Caio, porque grava numa tabela que já existe.
--
-- O QUE FAZ: acrescenta UMA linha no catálogo public.task_tipos. Não é ALTER: o nome é texto livre
-- (sem enum nem check). Nenhuma tarefa e nenhum tipo existente muda.
-- Enquanto ela não rodar, o seletor "+ Tipo" oferece só "Social".
-- Depois de rodar, "Performance" aparece na hora também no app que está no ar (antes do merge, no
-- seletor antigo, junto com os outros tipos).
-- Idempotente.

INSERT INTO public.task_tipos (nome, cor, ordem)
VALUES ('Performance', '#0ea5e9', 85)
ON CONFLICT (nome) DO NOTHING;

-- PLANO DE VOLTA (as tarefas que usarem o tipo ficam "sem tipo"):
--   DELETE FROM public.task_tipos WHERE nome = 'Performance';
