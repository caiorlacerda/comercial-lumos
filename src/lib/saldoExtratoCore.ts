// Escolha do saldo "atual" a partir dos extratos importados (bank_imports). Parte pura, sem acesso ao banco.
//
// Por que não basta o created_at: os extratos podem ser importados fora de ordem (o último importado nem
// sempre é o período mais recente). O saldo certo é o do período cronologicamente mais recente.

export interface ImportExtrato {
  saldo_final: number | string | null;
  periodo: string | null;
  created_at: string | null;
}

export interface SaldoExtrato {
  valor: number;
  quando: string;
}

const RE_PERIODO = /^(\d{2})\/(\d{2})\/(\d{4})\s+a\s+(\d{2})\/(\d{2})\/(\d{4})$/;

function paraNumero(d: string, m: string, a: string): number | null {
  const dia = Number(d), mes = Number(m), ano = Number(a);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  return ano * 10000 + mes * 100 + dia; // yyyymmdd: ordena cronologicamente como número
}

// "01/11/2026 a 01/12/2026" → { inicio: 20261101, fim: 20261201 }. Formato que src/lib/extrato.ts grava.
export function lerPeriodo(periodo: string | null | undefined): { inicio: number; fim: number } | null {
  if (!periodo) return null;
  const m = RE_PERIODO.exec(periodo.trim());
  if (!m) return null;
  const inicio = paraNumero(m[1], m[2], m[3]);
  const fim = paraNumero(m[4], m[5], m[6]);
  if (inicio == null || fim == null) return null;
  return { inicio, fim };
}

const tempo = (iso: string | null) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

// Maior vence: 1º data fim do período, 2º data início, 3º created_at. Período nulo/inválido fica atrás de
// qualquer um que tenha período (e, se só houver esses, vale o created_at).
function comparar(a: ImportExtrato, b: ImportExtrato): number {
  const pa = lerPeriodo(a.periodo), pb = lerPeriodo(b.periodo);
  if (pa && !pb) return 1;
  if (!pa && pb) return -1;
  if (pa && pb) {
    if (pa.fim !== pb.fim) return pa.fim - pb.fim;
    if (pa.inicio !== pb.inicio) return pa.inicio - pb.inicio;
  }
  return tempo(a.created_at) - tempo(b.created_at);
}

export function escolherSaldoMaisRecente(linhas: ImportExtrato[] | null | undefined): SaldoExtrato | null {
  const validas = (linhas ?? []).filter(l => l.saldo_final != null && !Number.isNaN(Number(l.saldo_final)));
  if (validas.length === 0) return null;
  let melhor = validas[0];
  for (const l of validas.slice(1)) if (comparar(l, melhor) > 0) melhor = l;
  return { valor: Number(melhor.saldo_final), quando: melhor.periodo || '' };
}
