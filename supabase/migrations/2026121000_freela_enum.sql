-- 2026121000_freela_enum.sql
-- ACESSO FREELA (1 de 2): cria o papel 'freela'.
--
-- Fica num arquivo próprio porque o Postgres não deixa usar um valor novo de enum na mesma
-- transação em que ele foi criado. Rode este primeiro, depois 2026121001_freela_rls_fundacao.sql.
--
-- Rodar à mão no SQL Editor do Supabase. Seguro rodar mais de uma vez.

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'freela';
