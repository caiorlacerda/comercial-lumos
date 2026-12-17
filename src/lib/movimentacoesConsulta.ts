import { supabase } from '@/lib/supabase';
import { paginarTudo, type RespostaPagina } from '@/lib/movimentacoesConsultaCore';

export { paginarTudo, TAMANHO_PAGINA } from '@/lib/movimentacoesConsultaCore';

export interface OrdemColuna { coluna: string; asc: boolean }

// Ordem padrão estável: data e id (o id desempata, então as páginas nunca repetem nem pulam linha).
const ORDEM_PADRAO: OrdemColuna[] = [{ coluna: 'data', asc: true }, { coluna: 'id', asc: true }];

/**
 * Todas as movimentações do extrato entre `inicio` e `fim` (AAAA-MM-DD, inclusivos; null = sem limite),
 * paginadas de 1000 em 1000 (o PostgREST corta em 1000 por requisição).
 * `campos` é o select do PostgREST (aceita embed, ex.: 'id, data, valor, projeto:projects(name)').
 * `ordem` precisa terminar numa coluna única (id) para a paginação ser estável.
 */
export function buscarMovimentacoes<T = any>(opts: {
  inicio: string | null;
  fim: string | null;
  campos: string;
  ordem?: OrdemColuna[];
}): Promise<RespostaPagina<T>> {
  const ordem = opts.ordem && opts.ordem.length > 0 ? opts.ordem : ORDEM_PADRAO;
  return paginarTudo<T>((de, ate) => {
    let q = supabase.from('bank_transactions').select(opts.campos);
    if (opts.inicio) q = q.gte('data', opts.inicio);
    if (opts.fim) q = q.lte('data', opts.fim);
    for (const o of ordem) q = q.order(o.coluna, { ascending: o.asc });
    return q.range(de, ate) as unknown as PromiseLike<RespostaPagina<T>>;
  });
}
