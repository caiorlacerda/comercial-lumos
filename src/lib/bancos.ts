// Bancos mais comuns entre os fornecedores (código de compensação + nome).
// Lista pura (sem React/Supabase) para o formulário de pagamento guiado.

export interface Banco {
  codigo: string;
  nome: string;
}

export const BANCOS: readonly Banco[] = [
  { codigo: '260', nome: 'Nubank' },
  { codigo: '077', nome: 'Inter' },
  { codigo: '336', nome: 'C6 Bank' },
  { codigo: '341', nome: 'Itaú' },
  { codigo: '001', nome: 'Banco do Brasil' },
  { codigo: '237', nome: 'Bradesco' },
  { codigo: '033', nome: 'Santander' },
  { codigo: '104', nome: 'Caixa' },
  { codigo: '323', nome: 'Mercado Pago' },
  { codigo: '290', nome: 'PagBank' },
  { codigo: '748', nome: 'Sicredi' },
  { codigo: '756', nome: 'Sicoob' },
  { codigo: '403', nome: 'Cora' },
  { codigo: '536', nome: 'Neon' },
  { codigo: '212', nome: 'Banco Original' },
  { codigo: '208', nome: 'BTG Pactual' },
  { codigo: '422', nome: 'Safra' },
];

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** Banco da lista pelo nome (sem acento/caixa) ou pelo código. */
export function acharBanco(textoOuCodigo: string): Banco | null {
  const t = semAcento(textoOuCodigo);
  if (!t) return null;
  return BANCOS.find(b => semAcento(b.nome) === t || b.codigo === t) ?? null;
}

/** Filtra a lista por trecho do nome ou do código (para a caixa de busca). */
export function filtrarBancos(busca: string): Banco[] {
  const t = semAcento(busca);
  if (!t) return [...BANCOS];
  return BANCOS.filter(b => semAcento(b.nome).includes(t) || b.codigo.includes(t));
}
