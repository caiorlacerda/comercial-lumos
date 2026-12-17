// Regras do que aparece em Contas (A Pagar / A Receber) depois da reforma do Financeiro:
// "Contas > Projeto" — só o que falta pagar ou receber de PROJETO. Parte pura, sem acesso ao banco.

export interface ItemAPagar {
  _type?: 'payable' | 'project_cost' | string;
  paid_at?: string | null;
  project_id?: string | null;
  origem?: string | null;
  fixed_cost_id?: string | null;
  amount?: number | string | null;
  due_date?: string | null;
}

/** A Pagar: só gasto de projeto ainda não pago. Fora: custo fixo, conta manual sem projeto, reembolso interno. */
export function ehContaAPagarDeProjeto(item: ItemAPagar): boolean {
  if (item.paid_at) return false;
  if (item._type === 'project_cost') return true;
  if (item._type !== 'payable') return false;
  return !!item.project_id && item.origem !== 'custo_fixo' && !item.fixed_cost_id;
}

export interface ParcelaAReceber {
  budget_id?: string | null;
  status?: string | null;
  total_amount?: number | string | null;
  received_amount?: number | string | null;
  budget?: { status?: string | null } | null;
}

const STATUS_FECHADOS = ['recebido', 'cancelado'];

/** A Receber: só parcela de orçamento APROVADO que ainda não foi recebida (nem cancelada). */
export function ehContaAReceberDeProjeto(r: ParcelaAReceber): boolean {
  if (!r.budget_id) return false;
  if (r.budget?.status !== 'aprovado') return false;
  return !STATUS_FECHADOS.includes(String(r.status ?? ''));
}

/** Saldo que falta receber na parcela (parcial mostra só o que resta). Nunca negativo. */
export function saldoDaParcela(r: ParcelaAReceber): number {
  const total = Number(r.total_amount ?? 0);
  const recebido = Number(r.received_amount ?? 0);
  return Math.max(0, total - recebido);
}

/** 'YYYY-MM-DD' + n dias, sem passar por fuso (usa UTC só como calendário). */
export function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d + dias));
  return dt.toISOString().slice(0, 10);
}

/** Soma dos itens NÃO pagos com vencimento entre hoje e hoje+dias (inclusive nas duas pontas). */
export function somaVenceEmDias(itens: ItemAPagar[], hojeISO: string, dias: number): number {
  const fim = somarDias(hojeISO, dias);
  return itens
    .filter(i => !i.paid_at && i.due_date)
    .filter(i => {
      const v = String(i.due_date).slice(0, 10);
      return v >= hojeISO && v <= fim;
    })
    .reduce((acc, i) => acc + Number(i.amount ?? 0), 0);
}
