// Regras puras da aba "Para aprovar" de Fornecedores (sem React nem Supabase, para o node --test importar direto).
//   - qual aba abre pela URL (?tab=)
//   - quais cadastros esperam aprovação, e em que ordem
//   - o que falta em cada cadastro
//   - "possível duplicado": outro cadastro com o mesmo CNPJ, CPF, e-mail, telefone ou nome (só alerta; nada é unido nem apagado)
import { horarioDeBrasilia } from './acessosDaRevisao.ts';
import {
  cnpjDaEmpresa, cpfDoFornecedor, pendenciasDoProfissional, soDigitos, tipoDoFornecedor,
} from './fornecedorDados.ts';
import { formatDoc } from './format.ts';

export type AbaFornecedores = 'profissionais' | 'empresas' | 'aprovar';

/** Linha de fornecedor como vem do banco (só o que estas regras leem). */
export interface FornecedorDaLista {
  id: string;
  nome?: string | null;
  tipo?: string | null;
  cpf?: string | null;
  cnpj?: string | null;
  rg?: string | null;
  data_nascimento?: string | null;
  razao_social?: string | null;
  email?: string | null;
  telefone?: string | null;
  status_cadastro?: string | null;
  created_at?: string | null;
}

/** Aba aberta por `?tab=`: sem valor (ou valor desconhecido, ou "notas", que redireciona) = Profissionais. */
export function abaDaUrl(tab: string | null | undefined): AbaFornecedores {
  if (tab === 'aprovar') return 'aprovar';
  if (tab === 'empresas') return 'empresas';
  return 'profissionais';
}

/** Parâmetros da URL de cada aba (Profissionais é a aba padrão e fica sem `tab`). */
export function paramsDaAba(aba: AbaFornecedores): Record<string, string> {
  return aba === 'profissionais' ? {} : { tab: aba };
}

export const aguardaAprovacao = (f: { status_cadastro?: string | null }): boolean => f.status_cadastro === 'pendente';

function instante(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? Infinity : t;
}

/**
 * Cadastros que esperam aprovação (profissionais e empresas juntos), do mais antigo para o mais novo.
 * Empate pelo id; data ausente ou inválida vai para o fim. Quem não é 'pendente' (aprovado, vazio) fica fora.
 */
export function listaParaAprovar<T extends FornecedorDaLista>(todos: readonly T[]): T[] {
  return todos
    .filter(aguardaAprovacao)
    .sort((a, b) => {
      const ta = instante(a.created_at);
      const tb = instante(b.created_at);
      if (ta !== tb) return ta < tb ? -1 : 1; // Infinity - Infinity daria NaN: compara sem subtrair
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/** "a", "a e b", "a, b e c". */
export function listarEmPortugues(itens: readonly string[]): string {
  return itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : (itens[0] ?? '');
}

/** O que falta no cadastro de uma empresa. */
export function pendenciasDaEmpresa(f: FornecedorDaLista): string[] {
  const falta: string[] = [];
  if (!(f.razao_social ?? '').trim()) falta.push('razão social');
  if (!cnpjDaEmpresa(f)) falta.push('CNPJ');
  return falta;
}

/** O que falta no cadastro, pela regra do tipo (profissional: CPF, RG, nascimento; empresa: razão social e CNPJ). */
export function pendenciasDoCadastro(f: FornecedorDaLista): string[] {
  return tipoDoFornecedor(f) === 'empresa' ? pendenciasDaEmpresa(f) : pendenciasDoProfissional(f);
}

/** "Falta: CPF, RG e data de nascimento"; vazio quando não falta nada. */
export function textoDoQueFalta(f: FornecedorDaLista): string {
  const falta = pendenciasDoCadastro(f);
  return falta.length ? `Falta: ${listarEmPortugues(falta)}` : '';
}

/** "17/12/2026 11:27" no horário de Brasília; vazio se a data não existir ou for inválida. */
export function dataDoCadastro(iso: string | null | undefined): string {
  return iso && !Number.isNaN(Date.parse(iso)) ? horarioDeBrasilia(iso) : '';
}

// ───────────────────────── Possível duplicado ─────────────────────────

export type MotivoDeDuplicado = 'CNPJ' | 'CPF' | 'telefone' | 'e-mail' | 'nome';

export interface PossivelDuplicado<T extends FornecedorDaLista = FornecedorDaLista> {
  fornecedor: T;
  motivos: MotivoDeDuplicado[];
}

const emailNormalizado = (s?: string | null): string => (s ?? '').trim().toLowerCase();

/** Telefone só com dígitos, sem o DDI 55 quando o número vem completo (12 ou 13 dígitos). Menos de 8 dígitos não vale. */
export function telefoneNormalizado(s?: string | null): string {
  let d = soDigitos(s);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d.length >= 8 ? d : '';
}

/** Nome sem acento, em minúsculas, com os espaços repetidos colapsados. */
export function nomeNormalizado(s?: string | null): string {
  return (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function chavesDe(f: FornecedorDaLista): Record<MotivoDeDuplicado, string> {
  return {
    CNPJ: cnpjDaEmpresa(f) ?? '',
    CPF: cpfDoFornecedor(f) ?? '',
    telefone: telefoneNormalizado(f.telefone),
    'e-mail': emailNormalizado(f.email),
    nome: nomeNormalizado(f.nome),
  };
}

const ORDEM_DOS_MOTIVOS: MotivoDeDuplicado[] = ['CNPJ', 'CPF', 'telefone', 'e-mail', 'nome'];

/**
 * Os OUTROS cadastros (qualquer status, qualquer tipo) que batem com o pendente em ao menos um critério.
 * Campo vazio nunca conta como coincidência e o próprio registro nunca é duplicado de si mesmo.
 * Mais motivos primeiro; empate pelo cadastro mais antigo e depois pelo id.
 */
export function possiveisDuplicados<T extends FornecedorDaLista>(pendente: FornecedorDaLista, todos: readonly T[]): PossivelDuplicado<T>[] {
  const minhas = chavesDe(pendente);
  const achados: PossivelDuplicado<T>[] = [];
  for (const outro of todos) {
    if (outro.id === pendente.id) continue;
    const delas = chavesDe(outro);
    const motivos = ORDEM_DOS_MOTIVOS.filter(m => minhas[m] && minhas[m] === delas[m]);
    if (motivos.length) achados.push({ fornecedor: outro, motivos });
  }
  return achados.sort((a, b) =>
    b.motivos.length - a.motivos.length
    || instante(a.fornecedor.created_at) - instante(b.fornecedor.created_at) || 0
    || (a.fornecedor.id < b.fornecedor.id ? -1 : a.fornecedor.id > b.fornecedor.id ? 1 : 0));
}

/** "mesmo CNPJ, telefone e e-mail". */
export const textoDosMotivos = (motivos: readonly MotivoDeDuplicado[]): string => `mesmo ${listarEmPortugues(motivos)}`;

/** "Possível duplicado de Quilha Studio (mesmo CNPJ, telefone e e-mail)" — sem o "também aguardando" nem o "+N" (a tela acrescenta). */
export function textoDoDuplicado(d: PossivelDuplicado): string {
  return `Possível duplicado de ${(d.fornecedor.nome ?? '').trim() || 'outro cadastro'} (${textoDosMotivos(d.motivos)})`;
}

/** Situação do outro cadastro, para o alerta. */
export const situacaoDoOutro = (f: FornecedorDaLista): string =>
  aguardaAprovacao(f) ? 'também aguardando aprovação' : 'já aprovado';

/** Documentos na linha: o da pessoa e, separado, o CNPJ da PJ que recebe por ela. */
export function documentosDaLinha(f: FornecedorDaLista): string[] {
  const cnpj = cnpjDaEmpresa(f);
  if (tipoDoFornecedor(f) === 'empresa') return cnpj ? [`CNPJ ${formatDoc(cnpj)}`] : f.cnpj ? [f.cnpj] : [];
  const cpf = cpfDoFornecedor(f);
  return [cpf ? `CPF ${formatDoc(cpf)}` : '', cnpj ? `PJ: CNPJ ${formatDoc(cnpj)}` : ''].filter(Boolean);
}
