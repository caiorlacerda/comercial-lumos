// Regras de categorização: espelho em TypeScript do que o banco faz em regras_categorizacao_casadas
// (migration 2026123003). Quem grava é SEMPRE o banco; aqui serve para mostrar, na tela, com quantas
// movimentações uma regra casa enquanto ela é escrita, e para validar o formulário.

export interface Regra {
  id: string;
  nome: string | null;
  contraparte: string | null;
  padrao_descricao: string | null;
  sentido: 'entrada' | 'saida' | null;
  valor_min: number | string | null;
  valor_max: number | string | null;
  categoria_despesa: string | null;
  project_id: string | null;
  prioridade: number;
  ativa: boolean;
  created_at?: string | null;
}

export interface MovDaRegra {
  identificacao: string | null;
  descricao: string | null;
  valor: number | string;
  project_id?: string | null;
  categoria_despesa?: string | null;
  categoria_despesa_origem?: string | null;
}

/** Minúsculas, sem acentos, espaços normalizados (mesma regra de fn_texto_para_regra no banco). */
export function normalizarTexto(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const contem = (texto: string | null, pedaco: string | null): boolean => {
  if (pedaco == null) return true;
  const p = normalizarTexto(pedaco);
  return p !== '' && normalizarTexto(texto).includes(p);
};

/** A regra casa com a movimentação? (não olha se está ativa nem se a linha já está preenchida) */
export function regraCasa(regra: Pick<Regra, 'contraparte' | 'padrao_descricao' | 'sentido' | 'valor_min' | 'valor_max'>, mov: MovDaRegra): boolean {
  if (regra.contraparte == null && regra.padrao_descricao == null) return false;
  if (!contem(mov.identificacao, regra.contraparte) || !contem(mov.descricao, regra.padrao_descricao)) return false;
  const valor = Number(mov.valor);
  if (regra.sentido === 'entrada' && !(valor > 0)) return false;
  if (regra.sentido === 'saida' && !(valor < 0)) return false;
  // Faixa sobre o valor absoluto, inclusiva, comparada em centavos.
  const centavos = Math.round(Math.abs(valor) * 100);
  if (regra.valor_min != null && centavos < Math.round(Number(regra.valor_min) * 100)) return false;
  if (regra.valor_max != null && centavos > Math.round(Number(regra.valor_max) * 100)) return false;
  return true;
}

const temFaixa = (r: Regra) => r.valor_min != null || r.valor_max != null;

/** Menor prioridade vence; empate: com faixa de valor antes de sem faixa; depois a mais antiga. */
export function ordenarRegras<T extends Regra>(regras: T[]): T[] {
  return [...regras].sort((a, b) =>
    a.prioridade - b.prioridade
    || Number(temFaixa(b)) - Number(temFaixa(a))
    || (a.created_at ?? '').localeCompare(b.created_at ?? '')
    || a.id.localeCompare(b.id));
}

/**
 * O que as regras preencheriam na movimentação (null = nada). Por campo vale a primeira regra na ordem.
 * Só linhas sem categoria de despesa e não marcadas como 'manual'; o projeto só entra se estiver vazio.
 */
export function decidirPorRegras(regras: Regra[], mov: MovDaRegra): { categoria_despesa: string | null; project_id: string | null } | null {
  if (mov.categoria_despesa != null || mov.categoria_despesa_origem === 'manual') return null;
  const casadas = ordenarRegras(regras.filter(r => r.ativa && regraCasa(r, mov)));
  const categoria = casadas.find(r => r.categoria_despesa != null)?.categoria_despesa ?? null;
  const projeto = mov.project_id ? null : casadas.find(r => r.project_id != null)?.project_id ?? null;
  return categoria == null && projeto == null ? null : { categoria_despesa: categoria, project_id: projeto };
}

/** "1.234,56", "1.500", "1500.5" ou "1500" -> número. Vazio ou inválido -> null. */
export function lerValorBR(texto: string | number | null | undefined): number | null {
  if (typeof texto === 'number') return Number.isFinite(texto) ? texto : null;
  let s = String(texto ?? '').replace(/R\$|\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

export interface FormularioDeRegra {
  contraparte: string;
  padrao_descricao: string;
  valor_min: string;
  valor_max: string;
  categoria_despesa: string;
  project_id: string;
  prioridade: string;
}

/** Mensagem de erro do formulário, ou null se pode salvar (as mesmas travas dos CHECKs do banco). */
export function validarRegra(f: FormularioDeRegra): string | null {
  if (!f.contraparte.trim() && !f.padrao_descricao.trim()) return 'Informe a contraparte e/ou um trecho da descrição.';
  if (!f.categoria_despesa && !f.project_id) return 'Escolha a categoria de despesa e/ou o projeto que a regra preenche.';
  const min = lerValorBR(f.valor_min), max = lerValorBR(f.valor_max);
  if (f.valor_min.trim() && (min == null || min < 0)) return 'Valor mínimo inválido.';
  if (f.valor_max.trim() && (max == null || max < 0)) return 'Valor máximo inválido.';
  if (min != null && max != null && min > max) return 'O valor mínimo não pode ser maior que o máximo.';
  if (!/^-?\d+$/.test(f.prioridade.trim())) return 'A prioridade é um número inteiro.';
  return null;
}
