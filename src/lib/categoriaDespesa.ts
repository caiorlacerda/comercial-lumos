// Categoria de DESPESA de uma movimentação (bank_transactions.categoria_despesa). Não confundir com
// `categoria` (linha de negócio: Filme/Live/Digital/Lumos ADM). Parte pura, sem acesso ao banco.
//
// A mesma lista está no CHECK das migrations 2026123000 e 2026123001. Se mudar aqui, mude lá.

export const CATEGORIAS_DESPESA = [
  'Receita',
  'Equipe fixa',
  'Freelancers',
  'Aluguel/estrutura',
  'Impostos',
  'Contabilidade',
  'Equipamento/locação',
  'Software/assinaturas',
  'Telefonia/internet',
  'Tarifas bancárias',
  'Sócios/pró-labore',
  'Investimentos/transferências próprias',
  'Reembolsos',
  'Outros',
  'Cartão de crédito',
] as const;
export type CategoriaDespesa = typeof CATEGORIAS_DESPESA[number];

export const CATEGORIA_RECEITA: CategoriaDespesa = 'Receita';
export const CATEGORIA_IMPOSTOS: CategoriaDespesa = 'Impostos';
export const CATEGORIA_SOCIOS: CategoriaDespesa = 'Sócios/pró-labore';
/** Movimento entre contas da própria Lumos: não é despesa nem receita. */
export const CATEGORIA_TRANSFERENCIAS_PROPRIAS: CategoriaDespesa = 'Investimentos/transferências próprias';
export const SEM_CATEGORIA_DESPESA = 'Sem categoria de despesa';

export const OPCOES_CATEGORIA_DESPESA = [
  { value: '', label: 'Sem categoria' },
  ...CATEGORIAS_DESPESA.map(c => ({ value: c as string, label: c as string })),
];

interface ErroDoBanco { code?: string | null; message?: string | null }

/** A coluna categoria_despesa (ou a de origem) ainda não existe (migration 2026123000 pendente). */
export function erroDeColunaCategoriaDespesa(err: ErroDoBanco | null | undefined): boolean {
  if (!err) return false;
  const msg = (err.message ?? '').toLowerCase();
  return msg.includes('categoria_despesa')
    && (err.code === '42703' || err.code === 'PGRST204' || msg.includes('column'));
}

/** A tabela ou a função pedida ainda não existe (migration pendente). Erro de permissão NÃO conta. */
export function erroDeEstruturaAusente(err: ErroDoBanco | null | undefined): boolean {
  if (!err) return false;
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(err.code ?? '')) return true;
  const msg = (err.message ?? '').toLowerCase();
  return msg.includes('could not find the table') || msg.includes('could not find the function')
    || (msg.includes('relation') && msg.includes('does not exist'));
}
