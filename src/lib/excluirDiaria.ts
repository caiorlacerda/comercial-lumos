import { supabase } from '@/lib/supabase';
import { calendarioRecusou } from '@/lib/respostaDoCalendario';

/**
 * Excluir diária: o caminho único. A diária tem um evento no Google Calendar da produção
 * (`google_event_id`); apagar só a linha do banco deixava o evento lá, para sempre.
 *
 *  · o id do evento é lido do banco NA HORA de excluir (e não do que a tela guardou ao abrir, que pode
 *    estar velho: o evento é criado depois de salvar, em segundo plano);
 *  · a diária sai primeiro; só se ela saiu o evento é removido;
 *  · se o evento não sair, avisa com um toast, sem desfazer nem travar a exclusão.
 */

type Toast = { error: (m: string) => void };

export const AVISO_NAO_EXCLUIU = 'Não foi possível excluir.';
export const AVISO_EVENTO_NAO_SAIU =
  'A diária foi excluída, mas o evento dela não saiu do Google Calendar. Apague o evento à mão no calendário LUMOS | Produção.';

/** Remove eventos do calendário da produção. Não espera, não trava: se algum falhar, um toast avisa. */
export function tirarEventosDoCalendario(eventIds: string[], toast: Toast) {
  const ids = eventIds.filter(Boolean);
  if (!ids.length) return;
  void Promise.all(ids.map(event_id =>
    supabase.functions.invoke('calendar-diaria', { body: { action: 'delete', event_id } })
      .then(r => calendarioRecusou(r))
      .catch(() => true),
  )).then(falhas => { if (falhas.some(Boolean)) toast.error(AVISO_EVENTO_NAO_SAIU); });
}

/** Os eventos das diárias de um projeto (para tirar do calendário quando o projeto inteiro é excluído). */
export async function eventosDasDiariasDoProjeto(projectId: string): Promise<string[]> {
  try {
    const r = await supabase.from('project_diarias').select('google_event_id').eq('project_id', projectId);
    if (r.error) return [];
    return ((r.data as { google_event_id: string | null }[]) || []).map(d => d.google_event_id || '').filter(Boolean);
  } catch {
    return [];
  }
}

export type ResultadoExclusaoDaDiaria = { ok: true } | { ok: false; aviso: string };

export async function excluirDiaria(id: string, toast: Toast): Promise<ResultadoExclusaoDaDiaria> {
  const falhou = { ok: false as const, aviso: AVISO_NAO_EXCLUIU };
  try {
    const lida = await supabase.from('project_diarias').select('google_event_id').eq('id', id).maybeSingle();
    // Banco antigo, sem a coluna do evento: não há evento a tirar. Outro erro: não dá para saber, não exclui.
    if (lida.error && !/google_event_id/.test(String(lida.error.message))) return falhou;
    const eventId = (lida.data as { google_event_id?: string | null } | null)?.google_event_id || null;

    // O .select() acusa o bloqueio silencioso do banco (política que deixa passar 0 linhas sem erro).
    const apagada = await supabase.from('project_diarias').delete().eq('id', id).select('id');
    if (apagada.error) return falhou;
    if (!apagada.data?.length) return (lida.data || lida.error) ? falhou : { ok: true };   // nem existia mais: já tinha sido excluída

    if (eventId) tirarEventosDoCalendario([eventId], toast);
    return { ok: true };
  } catch {
    return falhou;
  }
}
