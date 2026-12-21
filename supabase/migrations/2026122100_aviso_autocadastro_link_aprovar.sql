-- 2026122100_aviso_autocadastro_link_aprovar.sql
--
-- O aviso de autocadastro de fornecedor passa a abrir direto a aba "Para aprovar" de Fornecedores.
--
-- POR QUE
--   A aba "Para aprovar" (/producao/fornecedores?tab=aprovar) reúne todos os cadastros pendentes numa lista só.
--   O aviso criado pelo trigger apontava para a lista inteira (/producao/fornecedores). O app já leva o clique para
--   a aba também nos avisos antigos (src/lib/notifications/linkDaNotificacao.ts), mas o push abre o link gravado no
--   banco: só com esta migration o push de aviso NOVO cai na aba.
--
-- O QUE FAZ
--   Recria public.notificar_autocadastro_fornecedor() igual à 2026121503, trocando apenas o link gravado para
--   '/producao/fornecedores?tab=aprovar'. Mesmos destinatários (admin e producao ativos), título, texto e data;
--   SECURITY DEFINER, search_path, EXCEPTION WHEN OTHERS e REVOKE como antes.
--
-- O QUE NÃO FAZ
--   - Não recria o trigger trg_notificar_autocadastro_fornecedor (ele continua o mesmo e chama a função pelo nome).
--   - Não altera notificações já gravadas (o clique no app resolve as antigas; push antigo continua na lista inteira).
--   - Não mexe em tabela, coluna, policy nem dado.
--
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) só depois do OK do Caio.
-- Sem esta migration o app continua funcionando: o frontend já leva o clique para a aba.
-- Desfazer: rodar de novo a função da 2026121503_aviso_autocadastro_fornecedor.sql (CREATE OR REPLACE com o
--   link '/producao/fornecedores').
-- Teste: supabase/tests/test_autocadastro_fornecedor_notifica.sql (BEGIN ... ROLLBACK, não deixa dado).

BEGIN;

CREATE OR REPLACE FUNCTION public.notificar_autocadastro_fornecedor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  u RECORD;
BEGIN
  FOR u IN
    SELECT id FROM app_users
    WHERE status = 'ativo' AND role IN ('admin','producao')
  LOOP
    INSERT INTO notifications (user_id, event_type, category, priority, title, body, link, data)
    VALUES (
      u.id, 'fornecedor_autocadastro', 'producao', 'normal',
      'Novo autocadastro de fornecedor',
      'Fornecedor "' || COALESCE(NEW.nome, '') || '" preencheu o cadastro público.',
      '/producao/fornecedores?tab=aprovar',
      jsonb_build_object('fornecedor_id', NEW.id)
    );
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- O cadastro do fornecedor nunca pode falhar por causa do aviso.
  RAISE WARNING 'notificar_autocadastro_fornecedor falhou para %: %', NEW.id, SQLERRM;
  RETURN NEW;
END; $$;

COMMENT ON FUNCTION public.notificar_autocadastro_fornecedor() IS
  'Fornecedor se cadastra pela página pública (anon): avisa admin e produção ativos com uma notificação fornecedor_autocadastro. Só roda pelo trigger.';

REVOKE ALL ON FUNCTION public.notificar_autocadastro_fornecedor() FROM PUBLIC, anon, authenticated;

COMMIT;
