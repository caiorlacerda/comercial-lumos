import { supabase } from '@/lib/supabase';

/**
 * A ordem do dia guarda a PRÓPRIA data (`data_producao`), copiada da diária quando ela nasce, e o vínculo
 * com a diária em `diaria_id`. Quando a data da diária muda, a ordem ligada a ela vai junto: é o mesmo
 * caminho no formulário da diária e ao arrastar a diária no cronograma. Só código: nenhuma coluna nova.
 */

export const AVISO_ORDEM_NAO_ACOMPANHOU =
  'A diária mudou, mas a data da ordem do dia não acompanhou. Ajuste na própria ordem do dia.';

export type ResultadoDaOrdem = { ok: true; acompanhou: number } | { ok: false; aviso: string };

const dia = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);

/**
 * Leva a data de produção das ordens do dia da diária para `para`. Só mexe nas que estão em outra data
 * (as que já estão certas não são regravadas). `para` vazio não apaga a data da ordem.
 */
export async function levarOrdemDoDiaParaNovaData(diariaId: string, para: string | null): Promise<ResultadoDaOrdem> {
  const falhou = { ok: false as const, aviso: AVISO_ORDEM_NAO_ACOMPANHOU };
  const destino = dia(para);
  if (!destino) return { ok: true, acompanhou: 0 };
  try {
    const lidas = await supabase.from('ordens_do_dia').select('id, data_producao').eq('diaria_id', diariaId);
    // O banco antigo não tem o vínculo: não há ordem ligada a nenhuma diária.
    if (lidas.error) return /diaria_id/.test(String(lidas.error.message)) ? { ok: true, acompanhou: 0 } : falhou;
    const defasadas = ((lidas.data as { id: string; data_producao: string | null }[]) || [])
      .filter(o => dia(o.data_producao) !== destino);
    if (!defasadas.length) return { ok: true, acompanhou: 0 };
    // O .select() acusa o bloqueio silencioso do banco (política que deixa passar 0 linhas sem erro).
    const gravadas = await supabase.from('ordens_do_dia').update({ data_producao: destino })
      .in('id', defasadas.map(o => o.id)).select('id');
    if (gravadas.error || (gravadas.data?.length ?? 0) < defasadas.length) return falhou;
    return { ok: true, acompanhou: defasadas.length };
  } catch {
    return falhou;
  }
}
