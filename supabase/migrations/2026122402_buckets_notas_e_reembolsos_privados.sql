-- NOTAS FISCAIS E REEMBOLSOS: PASTAS PRIVADAS
--
-- Problema: os buckets notas-fiscais e reembolsos estão com public = true, então o arquivo abre
-- pela URL pública sem login, mesmo com as regras de leitura restritas à equipe.
--
-- RODAR SOMENTE DEPOIS que o front novo (que abre por URL assinada) estiver no ar. Antes disso a
-- equipe não consegue abrir os anexos.
--
-- O que muda: só o interruptor "público" das duas pastas. Os arquivos, os registros e as regras
-- não mudam. As URLs antigas gravadas nos reembolsos continuam servindo: o app tira o caminho
-- delas e pede uma URL assinada. O envio de nota pelo link do fornecedor ("notas insert anon")
-- não depende deste interruptor.
-- Seguro rodar mais de uma vez.

UPDATE storage.buckets
SET public = false
WHERE id IN ('notas-fiscais', 'reembolsos');

-- CONFERÊNCIA 1: as duas com public = false.
SELECT id, public FROM storage.buckets WHERE id IN ('notas-fiscais', 'reembolsos') ORDER BY id;

-- CONFERÊNCIA 2: regras das duas pastas. Leitura (SELECT) só para authenticated (equipe); para
-- visitante (anon) só o INSERT "notas insert anon". Se aparecer SELECT para public ou anon, avise.
SELECT policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'storage' AND tablename = 'objects'
  AND (coalesce(qual, '') || coalesce(with_check, '')) ~ '(notas-fiscais|reembolsos)'
ORDER BY policyname;

-- PLANO DE VOLTA:
--   UPDATE storage.buckets SET public = true WHERE id IN ('notas-fiscais', 'reembolsos');
