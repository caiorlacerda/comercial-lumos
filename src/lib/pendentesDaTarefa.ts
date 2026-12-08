/**
 * Tarefas pendentes que DEPENDEM de mim x tarefas que estão esperando outra pessoa.
 *
 * "Revisão interna" e "Com o cliente" (o status antigo `aprov_interna` também aparece como "Com o cliente")
 * não dependem de quem produziu: ficam numa seção à parte no fim da lista, fechada por padrão.
 * Exceção: quem é revisor interno da tarefa continua vendo a tarefa em "Revisão interna" entre os
 * pendentes, porque aí a bola está com ele. Revisor da tarefa = quem tem a marca "Revisor fixo" no
 * cadastro e está na tarefa como colaborador (é assim que o app o põe na tarefa quando o vídeo entra
 * em revisão). Aprovado já saía dos pendentes e continua saindo (quem chama filtra antes).
 */

export const STATUS_AGUARDANDO = ['revisao_interna', 'revisao_cliente', 'aprov_interna'];

export const estaAguardando = (status?: string | null) => !!status && STATUS_AGUARDANDO.includes(status);

export interface QuemSou {
  /** Tem a marca "Revisor fixo" no cadastro. */
  revisorFixo: boolean;
  /** Ids das tarefas em que estou como colaborador. */
  colaboroEm: ReadonlySet<string> | readonly string[];
}

const contem = (c: QuemSou['colaboroEm'], id: string) => (c instanceof Set ? c.has(id) : (c as readonly string[]).includes(id));

/** A tarefa depende de mim? (falso = está esperando revisão ou o cliente) */
export function dependeDeMim(tarefa: { id: string; status?: string | null }, eu: QuemSou): boolean {
  if (!estaAguardando(tarefa.status)) return true;
  return tarefa.status === 'revisao_interna' && eu.revisorFixo && contem(eu.colaboroEm, tarefa.id);
}

/** Separa a lista em "depende de mim" e "aguardando", mantendo a ordem de entrada em cada uma. */
export function separarPendentes<T extends { id: string; status?: string | null }>(tarefas: readonly T[], eu: QuemSou) {
  const pendentes: T[] = [];
  const aguardando: T[] = [];
  for (const t of tarefas) (dependeDeMim(t, eu) ? pendentes : aguardando).push(t);
  return { pendentes, aguardando };
}
