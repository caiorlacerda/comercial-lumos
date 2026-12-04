/**
 * Entregas por área: checklist dentro da tarefa (tabela `task_area_entregas`).
 * Só regra pura, sem banco: quem marcou e quando, o avanço para Revisão interna e o aviso ao
 * próximo são do banco (migration 2026120401).
 */

/** Lista fixa de áreas da Lumos. Não é o catálogo `task_tipos` (que virou tipo de conteúdo). */
export const AREAS = [
  { id: 'roteiro', nome: 'Roteiro' },
  { id: 'captacao', nome: 'Captação' },
  { id: 'edicao', nome: 'Edição' },
  { id: 'motion', nome: 'Motion' },
  { id: 'criacao', nome: 'Criação' },
  { id: 'design', nome: 'Design' },
  { id: 'foto', nome: 'Foto' },
  { id: 'outro', nome: 'Reunião/Outro' },
] as const;

export type AreaId = typeof AREAS[number]['id'];

export const nomeDaArea = (id: string | null | undefined) => AREAS.find(a => a.id === id)?.nome ?? null;

export interface LinhaDeEntrega {
  id: string;
  task_id: string;
  area: AreaId | null;
  responsavel_id: string | null;
  responsavel_freela_id: string | null;
  ordem: number;
  feito: boolean;
  feito_por: string | null;
  feito_em: string | null;
  created_at: string;
}

/** A mesma ordem que o banco usa para achar "o próximo da lista". */
export function ordenarLinhas<T extends Pick<LinhaDeEntrega, 'ordem' | 'created_at' | 'id'>>(linhas: T[]): T[] {
  return [...linhas].sort((a, b) => a.ordem - b.ordem || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

export interface Progresso { feitas: number; total: number }

export function progressoDe(linhas: { feito: boolean }[]): Progresso {
  return { feitas: linhas.filter(l => l.feito).length, total: linhas.length };
}

export const estaCompleto = (p: Progresso) => p.total > 0 && p.feitas === p.total;

/** Progresso de várias tarefas de uma vez. Tarefa sem linha fica de fora do mapa. */
export function progressoPorTarefa(linhas: { task_id: string; feito: boolean }[]): Record<string, Progresso> {
  const mapa: Record<string, Progresso> = {};
  for (const l of linhas) {
    const p = (mapa[l.task_id] ||= { feitas: 0, total: 0 });
    p.total += 1;
    if (l.feito) p.feitas += 1;
  }
  return mapa;
}

export type LinhaNova = Pick<LinhaDeEntrega, 'responsavel_id' | 'responsavel_freela_id' | 'ordem'>;

/**
 * Ao criar a seção: uma linha para cada responsável da tarefa (o dono primeiro, depois quem está
 * "também na tarefa", sem repetir). Sem ninguém na tarefa, nasce uma linha em branco.
 */
export function linhasIniciais(
  tarefa: { responsavel_id: string | null; responsavel_freela_id: string | null },
  colaboradores: string[],
): LinhaNova[] {
  const pessoas: Omit<LinhaNova, 'ordem'>[] = [];
  if (tarefa.responsavel_id) pessoas.push({ responsavel_id: tarefa.responsavel_id, responsavel_freela_id: null });
  else if (tarefa.responsavel_freela_id) pessoas.push({ responsavel_id: null, responsavel_freela_id: tarefa.responsavel_freela_id });
  for (const id of new Set(colaboradores)) {
    if (id !== tarefa.responsavel_id) pessoas.push({ responsavel_id: id, responsavel_freela_id: null });
  }
  if (!pessoas.length) pessoas.push({ responsavel_id: null, responsavel_freela_id: null });
  return pessoas.map((p, i) => ({ ...p, ordem: (i + 1) * 10 }));
}

export const proximaOrdem = (linhas: { ordem: number }[]) => (linhas.length ? Math.max(...linhas.map(l => l.ordem)) + 10 : 10);

/** O que não pode se repetir dentro de uma tarefa: a área junto com o responsável. */
export type Combinacao = Pick<LinhaDeEntrega, 'area' | 'responsavel_id' | 'responsavel_freela_id'>;

export const LINHA_EM_BRANCO: Combinacao = { area: null, responsavel_id: null, responsavel_freela_id: null };

export const mesmaCombinacao = (a: Combinacao, b: Combinacao) =>
  (a.area ?? null) === (b.area ?? null)
  && (a.responsavel_id ?? null) === (b.responsavel_id ?? null)
  && (a.responsavel_freela_id ?? null) === (b.responsavel_freela_id ?? null);

/** Outra linha com a mesma área e a mesma pessoa. `ignorar` é a própria linha, quando se está editando. */
export const linhaRepetida = <T extends Combinacao & { id: string }>(linhas: T[], c: Combinacao, ignorar?: string): T | undefined =>
  linhas.find(l => l.id !== ignorar && mesmaCombinacao(l, c));

export function avisoDeRepetida(c: Combinacao): string {
  const pessoa = !!(c.responsavel_id || c.responsavel_freela_id);
  if (c.area && pessoa) return 'Essa pessoa já tem uma linha nessa área.';
  if (c.area) return 'Já tem uma linha dessa área sem responsável. Escolha a pessoa nela.';
  if (pessoa) return 'Essa pessoa já tem uma linha sem área. Escolha a área primeiro.';
  return 'Já tem uma linha em branco. Escolha a área ou a pessoa nela.';
}

/** Tirar esta linha deixa todas as que sobram marcadas (e o banco avança a tarefa)? */
export function tirarCompleta(linhas: { id: string; feito: boolean }[], id: string): boolean {
  const alvo = linhas.find(l => l.id === id);
  return !!alvo && !alvo.feito && estaCompleto(progressoDe(linhas.filter(l => l.id !== id)));
}

/** A tabela ainda não existe neste banco (migration pendente): a seção e o contador somem sem erro. */
export const semTabelaDeEntregas = (erro: { message?: string | null; code?: string | null } | null | undefined) =>
  !!erro && (erro.code === '42P01' || erro.code === 'PGRST205'
    || /task_area_entregas.*(does not exist|schema cache)|could not find the table/i.test(String(erro.message || '')));
