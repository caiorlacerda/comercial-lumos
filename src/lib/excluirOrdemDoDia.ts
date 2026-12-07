import { supabase } from '@/lib/supabase';
import type { OrdemResumo } from '@/lib/textosExclusaoDeOrdem';

/**
 * Excluir ordem do dia: na aba do projeto e junto com a diária. Só código: no banco o vínculo
 * `ordens_do_dia.diaria_id` é ON DELETE SET NULL, então excluir a diária NÃO leva a ordem junto
 * (ela fica solta no projeto). Por isso o app guarda os ids ANTES de excluir a diária.
 */

export type ResultadoOrdens = { ok: true; ordens: OrdemResumo[] } | { ok: false; aviso: string };
export type ResultadoExclusao = { ok: true } | { ok: false; aviso: string };

export const AVISO_NAO_CONFERIU = 'Não consegui conferir se a diária tem ordem do dia. Nada foi excluído.';
export const AVISO_ORDEM_NAO_FOI = 'Não foi possível excluir a ordem do dia.';
/** A diária já foi, a ordem não: o aviso diz onde excluir a ordem. */
export const AVISO_SO_A_DIARIA_FOI = 'A diária foi excluída, mas a ordem do dia não. Exclua pela aba Ordem do dia do projeto.';

/** As ordens do dia ligadas a uma diária. Banco sem a coluna do vínculo = nenhuma. */
export async function ordensDaDiaria(diariaId: string): Promise<ResultadoOrdens> {
  try {
    const r = await supabase.from('ordens_do_dia').select('id, codigo, titulo').eq('diaria_id', diariaId);
    if (r.error) return /diaria_id/.test(String(r.error.message)) ? { ok: true, ordens: [] } : { ok: false, aviso: AVISO_NAO_CONFERIU };
    return { ok: true, ordens: (r.data as OrdemResumo[]) || [] };
  } catch {
    return { ok: false, aviso: AVISO_NAO_CONFERIU };
  }
}

/** Exclui as ordens. O .select() acusa o bloqueio silencioso do banco (0 linhas sem erro). */
export async function excluirOrdensDoDia(ids: string[]): Promise<ResultadoExclusao> {
  if (!ids.length) return { ok: true };
  try {
    const r = await supabase.from('ordens_do_dia').delete().in('id', ids).select('id');
    if (r.error || (r.data?.length ?? 0) < ids.length) return { ok: false, aviso: AVISO_ORDEM_NAO_FOI };
    return { ok: true };
  } catch {
    return { ok: false, aviso: AVISO_ORDEM_NAO_FOI };
  }
}
