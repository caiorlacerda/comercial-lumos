/**
 * Regras de arrastar os cartões AUTOMÁTICOS (tracejados) do cronograma da equipe. Eles não são itens
 * salvos no cronograma: mostram uma data da própria tarefa ou diária. Então soltar em outro lugar grava
 * NA ORIGEM.
 *
 *  · Prazo (linha de pessoa) = data_fim. Se a tarefa tem início, o intervalo anda inteiro, com a mesma
 *    duração. Soltar na linha de outra pessoa troca o responsável, como se troca no projeto.
 *  · Entrega ao cliente (linha Entregas) = data_entrega_cliente, que é independente do prazo.
 *  · Diária (linha Externas) muda de dia com confirmação, porque a data nova vale para tudo: cobrança de
 *    nota (gatilho do banco), Google Calendar e confirmações da equipe, como no formulário da diária.
 *
 * Aqui não há tela nem banco (testado em scripts/testes/moverNoCronograma.test.mjs).
 */

export interface CartaoAutomatico {
  linhaTipo: 'externas' | 'entregas' | 'pessoa';
  userId?: string | null;
  dia: string; // AAAA-MM-DD: onde o cartão está
}

export interface Destino { tipo: string; userId: string | null; dia: string }

/** A tarefa como está no banco agora (lida na hora de soltar). */
export interface TarefaNoBanco {
  data_inicio: string | null;
  data_fim: string | null;
  data_entrega_cliente: string | null;
  responsavel_id: string | null;
  deleted_at: string | null;
}

export interface CamposDaTarefa {
  data_inicio?: string;
  data_fim?: string;
  data_entrega_cliente?: string;
  responsavel_id?: string;
  responsavel_freela_id?: null;
}

export type Conferencia = { tipo: 'mover' } | { tipo: 'nada' } | { tipo: 'recusar'; aviso: string };

export function conferirDestino(cartao: CartaoAutomatico, destino: Destino): Conferencia {
  const recusar = (aviso: string): Conferencia => ({ tipo: 'recusar', aviso });
  if (cartao.linhaTipo === 'externas') {
    if (destino.tipo !== 'externas') return recusar('A diária fica na linha Externas. Solte em outro dia dessa linha.');
    return destino.dia === cartao.dia ? { tipo: 'nada' } : { tipo: 'mover' };
  }
  if (cartao.linhaTipo === 'entregas') {
    if (destino.tipo !== 'entregas') return recusar('A entrega ao cliente fica na linha Entregas. Solte em outro dia dessa linha.');
    return destino.dia === cartao.dia ? { tipo: 'nada' } : { tipo: 'mover' };
  }
  if (destino.tipo !== 'pessoa' || !destino.userId) {
    return recusar('O prazo de uma tarefa só vai para a linha de uma pessoa cadastrada no app.');
  }
  return destino.dia === cartao.dia && destino.userId === cartao.userId ? { tipo: 'nada' } : { tipo: 'mover' };
}

const emDias = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;
const somarDias = (d: string, n: number) => new Date((emDias(d) + n) * 86_400_000).toISOString().slice(0, 10);
const soDia = (d: string | null) => (d ? d.slice(0, 10) : null);

export const AVISO_EXCLUIDA = 'Essa tarefa foi excluída. Nada mudou.';
export const AVISO_MUDOU = 'A tarefa mudou em outro lugar enquanto você arrastava. Nada foi gravado: confira a posição nova e tente de novo.';

/**
 * O que gravar, calculado sobre a tarefa como está AGORA no banco. `guarda` é a coluna e o valor que
 * precisam continuar iguais na hora do UPDATE, para não escrever por cima de uma mudança de outra pessoa.
 */
export function camposDoMovimento(
  atual: TarefaNoBanco | null, cartao: CartaoAutomatico, destino: Destino,
): { campos: CamposDaTarefa; guarda: ['data_fim' | 'data_entrega_cliente', string] } | { aviso: string } {
  if (!atual || atual.deleted_at) return { aviso: AVISO_EXCLUIDA };
  if (cartao.linhaTipo === 'entregas') {
    if (soDia(atual.data_entrega_cliente) !== cartao.dia) return { aviso: AVISO_MUDOU };
    return { campos: { data_entrega_cliente: destino.dia }, guarda: ['data_entrega_cliente', cartao.dia] };
  }
  if (soDia(atual.data_fim) !== cartao.dia || atual.responsavel_id !== cartao.userId) return { aviso: AVISO_MUDOU };
  const campos: CamposDaTarefa = {};
  const delta = emDias(destino.dia) - emDias(cartao.dia);
  if (delta !== 0) {
    campos.data_fim = destino.dia;
    if (atual.data_inicio) campos.data_inicio = somarDias(atual.data_inicio, delta);
  }
  if (destino.userId && destino.userId !== atual.responsavel_id) {
    campos.responsavel_id = destino.userId;
    campos.responsavel_freela_id = null;
  }
  return { campos, guarda: ['data_fim', cartao.dia] };
}

const diaMes = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const AVISO_ESCONDIDO = 'Nessa célula não aparece o cartão tracejado, porque já há um item digitado sobre isso.';

/** O que dizer depois de gravar: tudo o que mudou na tarefa, em uma frase por mudança. */
export function avisoDoMovimento(titulo: string, campos: CamposDaTarefa, nomeDoDestino: string, escondido = false): string {
  const frases: string[] = [];
  if (campos.data_entrega_cliente) frases.push(`Entrega ao cliente de “${titulo}” agora é ${diaMes(campos.data_entrega_cliente)}.`);
  if (campos.data_fim) frases.push(`Prazo de “${titulo}” agora é ${diaMes(campos.data_fim)}.`);
  if (campos.data_inicio) frases.push(`O início foi junto, para ${diaMes(campos.data_inicio)}.`);
  if (campos.responsavel_id) frases.push(campos.data_fim ? `Responsável: ${nomeDoDestino}.` : `Responsável por “${titulo}” agora é ${nomeDoDestino}.`);
  if (escondido) frases.push(AVISO_ESCONDIDO);
  return frases.join(' ');
}

export interface MudancaDaDiaria {
  nome: string;
  projeto: string;
  de: string;
  para: string;
  /** A ordem do dia feita desta diária, se houver. A data dela é copiada só na criação: não acompanha. */
  ordemDoDia: { data: string | null } | null;
}

/** Em que data a ordem do dia vai ficar diferente da diária; null = não há o que avisar. */
const ordemQueFicaDiferente = (m: MudancaDaDiaria) => {
  if (!m.ordemDoDia || m.ordemDoDia.data === m.para) return null;
  return m.ordemDoDia.data ? `em ${diaMes(m.ordemDoDia.data)}` : 'sem data';
};

/** A confirmação antes de soltar uma diária em outro dia. */
export function perguntaDeMoverDiaria(m: MudancaDaDiaria): string {
  const projeto = m.projeto ? ` (${m.projeto})` : '';
  const fica = ordemQueFicaDiferente(m);
  const ordem = fica
    ? `\n\nAtenção: a data da ordem do dia desta diária não muda junto: ela está ${fica}. O formulário da diária também não altera: ajuste na própria ordem do dia.`
    : '';
  return `Mover a diária “${m.nome}”${projeto} de ${diaMes(m.de)} para ${diaMes(m.para)}?\n\nIsso atualiza agenda, NF dos fornecedores e confirmações da equipe.${ordem}`;
}

export function avisoDaDiariaMovida(m: MudancaDaDiaria, escondido = false): string {
  const frases = [`Diária “${m.nome}” agora é ${diaMes(m.para)}.`];
  const fica = ordemQueFicaDiferente(m);
  if (fica) frases.push(`A ordem do dia está ${fica}: ajuste lá.`);
  if (escondido) frases.push(AVISO_ESCONDIDO);
  return frases.join(' ');
}

/** Quem vê o campo "Entrega ao cliente" na página do projeto (mesma lista de canSeeClientDeadline em Projetos.tsx). */
const PAPEIS_DA_ENTREGA = ['admin', 'producao', 'time', 'atendimento'];

/**
 * Arrastar grava na origem: exige editar o cronograma E poder editar a mesma data no projeto.
 * `editaNoProjeto` é a regra das tarefas e também a do formulário da diária (admin ou 'ordem_do_dia').
 */
export function podeArrastarAutomatico(
  cartao: Pick<CartaoAutomatico, 'linhaTipo'>,
  quem: { editaCronograma: boolean; editaNoProjeto: boolean; papel?: string },
): boolean {
  if (!quem.editaCronograma || !quem.editaNoProjeto) return false;
  if (cartao.linhaTipo !== 'entregas') return true;
  return PAPEIS_DA_ENTREGA.includes(quem.papel || '');
}
