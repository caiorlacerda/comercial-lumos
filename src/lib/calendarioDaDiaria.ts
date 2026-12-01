import { supabase } from '@/lib/supabase';

/**
 * Leva a diária salva ao Google Calendar da produção (função calendar-diaria: cria o evento ou atualiza o
 * que ela já tem). Melhor esforço, sem travar quem salvou. É o mesmo caminho no formulário da diária e ao
 * arrastar a diária no cronograma.
 */
export function levarDiariaAoCalendario(
  diariaId: string,
  toast: { success: (m: string) => void; error: (m: string) => void },
  aoEntrar?: () => void,
) {
  void supabase.functions.invoke('calendar-diaria', { body: { action: 'upsert', diaria_id: diariaId } })
    .then(({ data, error }) => {
      if (error || (data as any)?.error) toast.error('Diária salva, mas o Google Calendar não aceitou. Confere a conexão do calendário.');
      else if ((data as any)?.event_id) { toast.success('Diária no Google Calendar ✓'); aoEntrar?.(); }
    });
}
