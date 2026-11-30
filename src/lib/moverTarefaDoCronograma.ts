import { supabase } from '@/lib/supabase';
import { type CamposDaTarefa, type CartaoAutomatico, type Destino, type TarefaNoBanco, camposDoMovimento } from '@/lib/moverNoCronograma';

/**
 * Grava na TAREFA DE ORIGEM o cartão automático solto em outro lugar. Não cria nada no cronograma.
 * Não chama notify(): os avisos de tarefa saem dos gatilhos do banco, como na página do projeto.
 */
export async function moverTarefaDoCronograma(
  taskId: string, cartao: CartaoAutomatico, destino: Destino,
): Promise<{ ok: true; campos: CamposDaTarefa } | { ok: false; aviso: string }> {
  const semSalvar = (motivo?: string) => ({
    ok: false as const,
    aviso: `Não foi possível salvar. A tarefa voltou para onde estava${motivo ? ` (${motivo})` : ''}.`,
  });
  try {
    const lida = await supabase.from('project_tasks')
      .select('data_inicio, data_fim, data_entrega_cliente, responsavel_id, deleted_at').eq('id', taskId).maybeSingle();
    if (lida.error) return semSalvar(lida.error.message);

    const plano = camposDoMovimento(lida.data as TarefaNoBanco | null, cartao, destino);
    if ('aviso' in plano) return { ok: false, aviso: plano.aviso };

    // O .select() é necessário: sem permissão o banco não dá erro, só não altera nenhuma linha.
    const { data, error } = await supabase.from('project_tasks').update(plano.campos)
      .eq('id', taskId).eq(plano.guarda[0], plano.guarda[1]).is('deleted_at', null).select('id');
    if (error) return semSalvar(error.message);
    if (!data?.length) return semSalvar('o banco não alterou a tarefa: ela mudou em outro lugar ou falta permissão');
    return { ok: true, campos: plano.campos };
  } catch (e) {
    return semSalvar(e instanceof Error ? e.message : undefined);
  }
}
