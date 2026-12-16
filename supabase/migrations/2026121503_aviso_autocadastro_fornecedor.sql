-- 2026121503_aviso_autocadastro_fornecedor.sql
--
-- Avisa a equipe (no app e por push) quando um fornecedor preenche o cadastro público.
--
-- POR QUE
--   A página pública (/cadastro-fornecedor) roda sem login (papel anon) e tentava avisar pelo navegador:
--   (1) o SELECT em app_users volta vazio para o anon; (2) notify() sai cedo com lista vazia; (3) mesmo com
--   ids, o INSERT em notifications só é liberado para authenticated da equipe interna. Resultado: nenhum
--   aviso de autocadastro foi criado desde sempre. O caminho certo para quem não tem login é trigger no
--   banco (SECURITY DEFINER), como notificar_pedido_de_diaria() e notify_video_novo().
--
-- O QUE FAZ
--   1. public.notificar_autocadastro_fornecedor(): para cada usuário ativo com papel admin ou producao,
--      grava 1 linha em notifications (event_type 'fornecedor_autocadastro', categoria producao, link para
--      /producao/fornecedores). Nunca derruba o insert do fornecedor: qualquer erro vira RAISE WARNING.
--   2. Trigger trg_notificar_autocadastro_fornecedor: AFTER INSERT em fornecedores, só para
--      origem = 'autocadastro' e status_cadastro = 'pendente' (fornecedor criado por usuário interno não avisa).
--   3. REVOKE da função para PUBLIC, anon e authenticated: ela só roda pelo trigger.
--
-- O QUE NÃO FAZ
--   - Não cria colunas nem policies, não mexe em dado existente, não faz backfill dos pendentes de hoje.
--   - Não olha notification_preferences: igual aos outros triggers de aviso. A preferência já vale depois:
--     o app filtra in_app = false ao listar e a função send-push respeita push = false.
--   - Freela nunca recebe: a função só escolhe admin/producao e, de qualquer forma, o trigger
--     trg_notifications_sem_freela barra freela na entrada de notifications.
--   - O texto leva só o nome: o trigger dispara no insert do fornecedor, antes de os serviços entrarem.
--
-- QUEM RECEBE: admin + producao (producao é quem aprova fornecedor). Para ser só admin, troque
-- IN ('admin','producao') por = 'admin' na função abaixo e rode a migration de novo.
--
-- Idempotente: pode rodar mais de uma vez. Aplicar manualmente (SQL Editor) depois do OK do Caio.
-- Desfazer:
--     DROP TRIGGER IF EXISTS trg_notificar_autocadastro_fornecedor ON public.fornecedores;
--     DROP FUNCTION IF EXISTS public.notificar_autocadastro_fornecedor();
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
      '/producao/fornecedores',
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

DROP TRIGGER IF EXISTS trg_notificar_autocadastro_fornecedor ON public.fornecedores;
CREATE TRIGGER trg_notificar_autocadastro_fornecedor
  AFTER INSERT ON public.fornecedores
  FOR EACH ROW
  WHEN (NEW.origem = 'autocadastro' AND NEW.status_cadastro = 'pendente')
  EXECUTE FUNCTION public.notificar_autocadastro_fornecedor();

COMMIT;
