/**
 * Organização interna da aba Entregas: pastas do projeto e blocos por mês.
 * Só regra pura, sem banco. Nada disso aparece nas telas do cliente nem mexe no Google Drive.
 */
import { chaveMes } from './filtroMes.ts';

export interface PastaDeEntregas {
  id: string;
  project_id: string;
  nome: string;
  created_at: string;
}

/** Tipo do arraste de uma entrega para dentro de uma pasta (diferente de arrastar arquivo). */
export const ARRASTE_DE_ENTREGA = 'application/x-lumos-entrega';

export const TAMANHO_MAXIMO_DO_NOME = 80;

/** Nome limpo, ou null se vazio. Corta no limite do banco. */
export function nomeDePasta(texto: string | null | undefined): string | null {
  const limpo = (texto ?? '').replace(/\s+/g, ' ').trim().slice(0, TAMANHO_MAXIMO_DO_NOME).trim();
  return limpo || null;
}

export const ordenarPastas = <T extends { nome: string }>(pastas: T[]) =>
  [...pastas].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true, sensitivity: 'base' }));

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** "2026-12" → "Dezembro/2026". */
export function rotuloDoMes(chave: string): string {
  const [ano, mes] = chave.split('-');
  return `${MESES[Number(mes) - 1] ?? mes}/${ano}`;
}

export interface BlocoDeMes<T> { chave: string; rotulo: string; itens: T[] }

/**
 * Separa em blocos por mês, o mais recente em cima (ou o mais antigo, se a pessoa pediu essa ordem).
 * Dentro do bloco fica a ordem em que os itens chegaram. Sem data vai sempre para o fim.
 */
export function agruparPorMes<T>(itens: T[], dataDe: (item: T) => string | null | undefined, antigasPrimeiro = false): BlocoDeMes<T>[] {
  const blocos = new Map<string, T[]>();
  for (const item of itens) {
    const chave = chaveMes(dataDe(item)) ?? '';
    const lista = blocos.get(chave);
    if (lista) lista.push(item); else blocos.set(chave, [item]);
  }
  return [...blocos.entries()]
    .sort(([a], [b]) => (!a ? 1 : !b ? -1 : antigasPrimeiro ? a.localeCompare(b) : b.localeCompare(a)))
    .map(([chave, lista]) => ({ chave: chave || 'sem-data', rotulo: chave ? rotuloDoMes(chave) : 'Sem data', itens: lista }));
}

/**
 * Divide as entregas entre as pastas e as soltas. `pastaDe` vai do grupo de versões para a pasta;
 * vínculo com pasta que não é deste projeto (ou já excluída) conta como solta.
 */
export function separarPorPasta<T>(
  itens: T[],
  grupoDe: (item: T) => string,
  pastaDe: Record<string, string>,
  pastas: { id: string }[],
): { nasPastas: Record<string, T[]>; soltas: T[] } {
  const nasPastas: Record<string, T[]> = Object.fromEntries(pastas.map(p => [p.id, [] as T[]]));
  const soltas: T[] = [];
  for (const item of itens) {
    const pasta = pastaDe[grupoDe(item)];
    if (pasta && nasPastas[pasta]) nasPastas[pasta].push(item); else soltas.push(item);
  }
  return { nasPastas, soltas };
}

/** As tabelas ainda não existem neste banco: a aba fica como antes, sem pastas. */
export const semTabelaDePastas = (erro: { message?: string | null; code?: string | null } | null | undefined) =>
  !!erro && (erro.code === '42P01' || erro.code === 'PGRST205'
    || /project_delivery_folder.*(does not exist|schema cache)|could not find the table/i.test(String(erro.message || '')));
