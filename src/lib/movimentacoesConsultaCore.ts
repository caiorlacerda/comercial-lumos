// Paginação das consultas ao extrato (bank_transactions). Parte pura, sem acesso direto ao banco.
//
// Por que existe: o PostgREST do Supabase devolve no máximo 1000 linhas por requisição, mesmo com .limit(1500).
// Quem precisa de TODAS as linhas de um período pede por faixas (.range) até vir uma página incompleta.

export const TAMANHO_PAGINA = 1000;
// Trava de segurança contra laço infinito (500 páginas = 500 mil linhas, muito além do extrato real).
const MAX_PAGINAS = 500;

export interface RespostaPagina<T> {
  data: T[] | null;
  error: { message?: string; code?: string } | null;
}

/**
 * Pede página por página (de, ate inclusive) até vir uma com menos linhas que `tamanho`.
 * Qualquer erro interrompe e é devolvido junto com data = null (nunca uma lista parcial como se fosse completa).
 */
export async function paginarTudo<T>(
  pagina: (de: number, ate: number) => PromiseLike<RespostaPagina<T>>,
  tamanho: number = TAMANHO_PAGINA,
): Promise<RespostaPagina<T>> {
  const todas: T[] = [];
  for (let i = 0; i < MAX_PAGINAS; i++) {
    const de = i * tamanho;
    const { data, error } = await pagina(de, de + tamanho - 1);
    if (error) return { data: null, error };
    const linhas = data || [];
    todas.push(...linhas);
    if (linhas.length < tamanho) return { data: todas, error: null };
  }
  return { data: null, error: { message: 'Consulta paginada passou do limite de páginas.' } };
}
