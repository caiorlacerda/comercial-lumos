/**
 * A função calendar-diaria falhou? Vale para as duas formas de falha de `supabase.functions.invoke`:
 * o erro de rede/HTTP (`error`) e o erro que a própria função devolve no corpo (`data.error`, ex.: 403/502).
 * Sem resposta nenhuma também conta como falha. Arquivo puro, sem banco, para poder ser testado.
 */
export function calendarioRecusou(resp: { data?: unknown; error?: unknown } | null | undefined): boolean {
  if (!resp) return true;
  if (resp.error) return true;
  const corpo = resp.data as { error?: unknown } | null | undefined;
  return !!corpo && typeof corpo === 'object' && !!corpo.error;
}
