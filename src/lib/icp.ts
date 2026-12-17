// Fonte única dos rótulos de ICP. O valor gravado no banco continua icp_1 / icp_2 (enum public.icp_tipo):
// só o texto que a pessoa vê mudou.
export type Icp = 'icp_1' | 'icp_2';

export const ICP_LABEL: Record<Icp, string> = { icp_1: 'Parceiro', icp_2: '360' };

export const ICP_OPTIONS: { value: Icp; label: string }[] = [
  { value: 'icp_1', label: 'Parceiro' },
  { value: 'icp_2', label: '360' },
];

export const icpLabel = (v?: string | null): string => (v && ICP_LABEL[v as Icp]) || '—';

// Categoria de uma movimentação do extrato (bank_transactions.categoria). Os três primeiros batem com
// categorias.nome; "Lumos ADM" é movimentação administrativa e não entra em categorias (que alimenta relatórios de projeto).
export const CATEGORIAS_MOV = ['Filme', 'Live', 'Digital', 'Lumos ADM'] as const;
export type CategoriaMov = typeof CATEGORIAS_MOV[number];
