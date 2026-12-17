// Conciliação assistida: a cola entre a regra pura (conciliacaoCore.ts) e o Supabase.
// Toda leitura que pode passar de 1000 linhas é paginada (o PostgREST corta em 1000 por requisição).
import { supabase } from '@/lib/supabase';
import { paginarTudo, type RespostaPagina } from '@/lib/movimentacoesConsultaCore';
import {
  type CustoCandidato, type ParcelaCandidata, type LinhaViewConciliacao, type ResumoDoProjeto, resumoDaView, emCentavos, emReais,
} from '@/lib/conciliacaoCore';

type ErroBanco = { code?: string | null; message?: string | null } | null | undefined;

export interface LinhaConciliacao {
  id: string;
  bank_transaction_id: string;
  receivable_id: string | null;
  project_cost_id: string | null;
  valor: number;
  origem: 'manual' | 'sugestao';
  observacao: string | null;
  created_at: string;
}

export const AVISO_CONCILIACAO_INDISPONIVEL = 'Conciliação indisponível até a migration ser aplicada.';

/** A tabela/view de conciliação não existe neste ambiente (migration 2026121800 ainda não aplicada)? */
export function erroDeTabelaConciliacao(err: ErroBanco): boolean {
  if (!err) return false;
  const msg = (err.message ?? '').toLowerCase();
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  return (msg.includes('conciliacoes') || msg.includes('vw_conciliacao_projeto'))
    && (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('could not find'));
}

/** Mensagem em português para o toast (as do trigger já vêm prontas; o resto é traduzido, sem stack). */
export function mensagemDeErroConciliacao(err: ErroBanco): string {
  if (!err) return 'Não foi possível conciliar.';
  const msg = err.message ?? '';
  if (err.code === '23514' && msg) return msg; // validações do trigger e CHECKs: já em português
  if (err.code === '23505') return 'Essa movimentação já está ligada a esse item. Desfaça a ligação antes de refazer.';
  if (err.code === '42501' || msg.toLowerCase().includes('row-level security')) return 'Sem permissão para conciliar.';
  if (erroDeTabelaConciliacao(err)) return AVISO_CONCILIACAO_INDISPONIVEL;
  return 'Não foi possível salvar a conciliação. Tente de novo.';
}

// ── Leituras ─────────────────────────────────────────────────────────────────

const CAMPOS_CONCILIACAO = 'id, bank_transaction_id, receivable_id, project_cost_id, valor, origem, observacao, created_at';

export async function carregarConciliacoes(): Promise<RespostaPagina<LinhaConciliacao>> {
  const r = await paginarTudo<LinhaConciliacao>((de, ate) =>
    supabase.from('conciliacoes').select(CAMPOS_CONCILIACAO).order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(de, ate) as unknown as PromiseLike<RespostaPagina<LinhaConciliacao>>);
  return r.data ? { data: r.data.map(l => ({ ...l, valor: Number(l.valor) })), error: null } : r;
}

interface ParcelaBruta {
  id: string; project_id: string | null; description: string | null; total_amount: number | string; received_amount: number | string | null;
  status: string; due_date: string | null; received_at: string | null; parcela_numero: number | null; parcela_total: number | null;
  projeto: { name: string } | null; cliente: { name: string } | null;
}
interface CustoBruto {
  id: string; project_id: string | null; description: string | null; amount: number | string; status: string; paid_at: string | null;
  payment_due_date: string | null; cost_date: string | null; supplier: string | null;
  projeto: { name: string } | null; fornecedor: { nome: string } | null;
}

/** Todas as parcelas a receber (menos as canceladas) e todos os custos de projeto, para sugerir e para a busca manual. */
export async function carregarItensConciliaveis(): Promise<{
  parcelas: Omit<ParcelaCandidata, 'conciliado'>[];
  custos: Omit<CustoCandidato, 'conciliado'>[];
  error: ErroBanco;
}> {
  const [rp, rc] = await Promise.all([
    paginarTudo<ParcelaBruta>((de, ate) =>
      supabase.from('receivables')
        .select('id, project_id, description, total_amount, received_amount, status, due_date, received_at, parcela_numero, parcela_total, projeto:projects(name), cliente:clients(name)')
        .neq('status', 'cancelado').order('id', { ascending: true }).range(de, ate) as unknown as PromiseLike<RespostaPagina<ParcelaBruta>>),
    paginarTudo<CustoBruto>((de, ate) =>
      supabase.from('project_costs')
        .select('id, project_id, description, amount, status, paid_at, payment_due_date, cost_date, supplier, projeto:projects(name), fornecedor:fornecedores(nome)')
        .order('id', { ascending: true }).range(de, ate) as unknown as PromiseLike<RespostaPagina<CustoBruto>>),
  ]);
  const error = rp.error || rc.error;
  if (error) return { parcelas: [], custos: [], error };
  return {
    parcelas: (rp.data || []).map(p => ({
      kind: 'parcela' as const, id: p.id, project_id: p.project_id, projeto: p.projeto?.name ?? null, cliente: p.cliente?.name ?? null,
      descricao: p.description, parcela_numero: p.parcela_numero, parcela_total: p.parcela_total, status: p.status,
      total_amount: Number(p.total_amount) || 0, received_amount: p.received_amount == null ? null : Number(p.received_amount),
      due_date: p.due_date, received_at: p.received_at,
    })),
    custos: (rc.data || []).map(c => ({
      kind: 'custo' as const, id: c.id, project_id: c.project_id, projeto: c.projeto?.name ?? null, fornecedor: c.fornecedor?.nome ?? null,
      supplier: c.supplier, description: c.description, amount: Number(c.amount) || 0, status: c.status, paid_at: c.paid_at,
      payment_due_date: c.payment_due_date, cost_date: c.cost_date,
    })),
    error: null,
  };
}

/** Maior data do extrato importado (origem = 'extrato'): até onde dá para cobrar uma ligação. */
export async function carregarUltimoExtrato(): Promise<string | null> {
  const { data } = await supabase.from('bank_transactions').select('data').eq('origem', 'extrato')
    .order('data', { ascending: false }).limit(1);
  return data?.[0]?.data ?? null;
}

/** O resumo de conciliação de cada projeto, de uma vez (vw_conciliacao_projeto), por project_id. */
export async function carregarResumoDosProjetos(): Promise<{ data: Map<string, ResumoDoProjeto> | null; error: ErroBanco }> {
  const r = await paginarTudo<LinhaViewConciliacao>((de, ate) =>
    supabase.from('vw_conciliacao_projeto').select('*').order('project_id', { ascending: true })
      .range(de, ate) as unknown as PromiseLike<RespostaPagina<LinhaViewConciliacao>>);
  if (r.error || !r.data) return { data: null, error: r.error };
  return { data: new Map(r.data.map(l => [l.project_id, resumoDaView(l)])), error: null };
}

// ── Escritas (só INSERT e DELETE em conciliacoes) ────────────────────────────

export interface NovaConciliacao {
  bank_transaction_id: string;
  receivable_id?: string | null;
  project_cost_id?: string | null;
  /** Parte da movimentação, em reais (em módulo, > 0). */
  valor: number;
  origem: 'manual' | 'sugestao';
}

/** Liga a movimentação a um ou mais itens num INSERT só: ou entram todas as ligações, ou nenhuma. */
export async function criarConciliacoes(linhas: NovaConciliacao[], porQuem: string | null): Promise<{ error: ErroBanco }> {
  if (linhas.length === 0) return { error: null };
  const { error } = await supabase.from('conciliacoes').insert(linhas.map(l => ({
    bank_transaction_id: l.bank_transaction_id,
    receivable_id: l.receivable_id ?? null,
    project_cost_id: l.project_cost_id ?? null,
    valor: emReais(emCentavos(l.valor)),
    origem: l.origem,
    created_by: porQuem,
  })));
  return { error };
}

/** Desfazer = apagar a linha de conciliacoes. Nada mais é tocado. */
export async function desfazerConciliacao(id: string): Promise<{ error: ErroBanco }> {
  const { error } = await supabase.from('conciliacoes').delete().eq('id', id);
  return { error };
}
