// Conciliação assistida Projetos x Movimentações: regras puras (sem Supabase, sem imports de '@/'),
// para o `node --test` importar direto. A cola com o banco fica em conciliacao.ts.
//
// Convenções:
//  - Dinheiro sempre somado em CENTAVOS inteiros (nunca float): 0,1 + 0,2 dá 0,30.
//  - Crédito tem valor positivo e débito negativo no extrato; aqui se compara sempre em módulo.
//  - Datas sem hora são 'AAAA-MM-DD'. Timestamps (paid_at, received_at) viram a data de São Paulo.

// ── Dinheiro e datas ─────────────────────────────────────────────────────────

/** Reais → centavos inteiros. `null`/`undefined`/NaN valem 0. */
export function emCentavos(v: number | string | null | undefined): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** Centavos → reais (para exibir; a soma é feita em centavos). */
export const emReais = (c: number): number => c / 100;

/** Diferença entre dois valores em centavos que ainda conta como "bateu" (R$ 0,01). */
export const TOLERANCIA_CENTAVOS = 1;

/** Data de um valor do banco: 'AAAA-MM-DD' fica como está; timestamp vira o dia em São Paulo. */
export function dataLocal(v: string | null | undefined): string | null {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

const diaNumero = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};

/** Dias entre duas datas 'AAAA-MM-DD' (b - a; positivo quando b é depois de a). */
export const diasEntre = (a: string, b: string): number => diaNumero(b) - diaNumero(a);

// ── Tipos ────────────────────────────────────────────────────────────────────

export type TipoMov = 'credito' | 'debito';

export interface MovParaConciliar {
  id: string;
  data: string;
  tipo: TipoMov;
  /** Com sinal, como no extrato (crédito +, débito −). Para sugerir sobre o que sobrou, passe só o restante com o mesmo sinal. */
  valor: number;
  identificacao: string | null;
  project_id: string | null;
}

export interface ParcelaCandidata {
  kind: 'parcela';
  id: string;
  project_id: string | null;
  projeto?: string | null;
  cliente?: string | null;
  descricao?: string | null;
  parcela_numero?: number | null;
  parcela_total?: number | null;
  status: string;
  total_amount: number;
  received_amount?: number | null;
  due_date?: string | null;
  received_at?: string | null;
  /** Soma já conciliada deste item (de `conciliacoes`), em reais. */
  conciliado: number;
}

export interface CustoCandidato {
  kind: 'custo';
  id: string;
  project_id: string | null;
  projeto?: string | null;
  fornecedor?: string | null;
  supplier?: string | null;
  description?: string | null;
  amount: number;
  status: string;
  paid_at?: string | null;
  payment_due_date?: string | null;
  cost_date?: string | null;
  conciliado: number;
}

export type ItemConciliavel = ParcelaCandidata | CustoCandidato;

// ── Valor e data de um item ──────────────────────────────────────────────────

/**
 * O valor que Projetos "diz" daquele item: parcela recebida vale o que entrou (received_amount; a proposta em dólar
 * grava o valor real em reais ali); parcela em aberto vale o total; custo vale o amount.
 */
export function valorDoItem(item: ItemConciliavel): number {
  if (item.kind === 'custo') return item.amount;
  const recebido = item.status === 'recebido';
  const rec = Number(item.received_amount) || 0;
  return recebido && rec > 0 ? rec : item.total_amount;
}

/** O item está quitado em Projetos (parcela recebida / custo pago)? */
export const itemQuitado = (item: ItemConciliavel): boolean =>
  item.kind === 'parcela' ? item.status === 'recebido' : item.status === 'pago';

/** Quanto ainda dá para conciliar neste item, em centavos (nunca negativo). */
export function saldoDoItem(item: ItemConciliavel): number {
  return Math.max(0, emCentavos(valorDoItem(item)) - emCentavos(item.conciliado));
}

/** Datas do item que valem para comparar com a da movimentação (já como dia de São Paulo). */
export function datasDoItem(item: ItemConciliavel): string[] {
  const brutas = item.kind === 'parcela'
    ? [itemQuitado(item) ? (item.received_at ?? item.due_date) : item.due_date]
    : [item.paid_at, item.payment_due_date, item.cost_date];
  return brutas.map(dataLocal).filter((d): d is string => !!d);
}

/** A data que representa o item "quitado" (recebimento / pagamento), para a situação. */
export function dataDeQuitacao(item: ItemConciliavel): string | null {
  return item.kind === 'parcela'
    ? dataLocal(item.received_at) ?? dataLocal(item.due_date)
    : dataLocal(item.paid_at) ?? dataLocal(item.cost_date);
}

// ── Nomes ────────────────────────────────────────────────────────────────────

const PALAVRAS_SOLTAS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'com', 'para', 'por', 'the', 'and', 'pix', 'ted', 'doc', 'transferencia',
  'pagamento', 'recebido', 'recebida', 'enviado', 'enviada', 'conta', 'cora', 'banco',
  // genéricas demais: acertariam qualquer produtora/empresa
  'lumos', 'produtora', 'producoes', 'producao', 'filmes', 'filme', 'media', 'digital', 'studio', 'brasil',
  'servicos', 'comercio', 'grupo', 'empresa', 'sociedade', 'associacao',
]);

/** Sem acento, caixa baixa, sem Ltda/S.A./ME/EPP e sem pontuação. */
export function normalizarNome(nome: string | null | undefined): string {
  return (nome ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\bs\s*\.?\s*\/?\s*a\b\.?/g, ' ')
    .replace(/\b(ltda|eireli|epp|mei|me|cia|inc|llc)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** As palavras que identificam alguém (3+ letras, sem as genéricas). */
export function tokensRelevantes(nome: string | null | undefined): string[] {
  return normalizarNome(nome).split(' ').filter(t => t.length >= 3 && !PALAVRAS_SOLTAS.has(t));
}

/** Os dois nomes têm uma palavra igual (ou uma começa com a outra, de 4 letras para cima: o PDF do banco trunca)? */
export function nomesBatem(a: string | null | undefined, b: string | null | undefined): boolean {
  const ta = tokensRelevantes(a);
  const tb = tokensRelevantes(b);
  if (ta.length === 0 || tb.length === 0) return false;
  return ta.some(x => tb.some(y => x === y || (Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x)))));
}

// ── Sugestões ────────────────────────────────────────────────────────────────

export type FaixaSugestao = 'alta' | 'media';

export interface Sugestao {
  item: ItemConciliavel;
  pontuacao: number;
  faixa: FaixaSugestao;
  motivos: string[];
  /** Saldo do item a conciliar, em reais. */
  saldo: number;
  /** Menor distância em dias entre a movimentação e as datas do item (null se o item não tem data). */
  distanciaDias: number | null;
}

export const PONTUACAO_MINIMA = 50;
export const MAX_SUGESTOES = 5;
const FAIXA_ALTA = 80;

function pontosDeValor(centavosMov: number, saldo: number): { pontos: number; motivo: string } | null {
  const dif = Math.abs(centavosMov - saldo);
  if (dif <= TOLERANCIA_CENTAVOS) return { pontos: 60, motivo: 'valor exato' };
  const pct = dif / saldo;
  if (pct <= 0.01) return { pontos: 35, motivo: 'valor até 1% de diferença' };
  if (pct <= 0.05) return { pontos: 15, motivo: 'valor até 5% de diferença' };
  return null;
}

function pontosDeData(dataMov: string, item: ItemConciliavel): { pontos: number; dist: number | null; motivo: string | null } {
  const datas = datasDoItem(item);
  if (datas.length === 0) return { pontos: 0, dist: null, motivo: null };
  let melhor = datas[0];
  for (const d of datas) if (Math.abs(diasEntre(d, dataMov)) < Math.abs(diasEntre(melhor, dataMov))) melhor = d;
  const delta = diasEntre(melhor, dataMov); // positivo: a movimentação veio depois do item
  const dist = Math.abs(delta);
  const pontos = dist <= 1 ? 20 : dist <= 3 ? 15 : dist <= 7 ? 10 : dist <= 15 ? 5 : 0;
  if (pontos === 0) return { pontos, dist, motivo: null };
  const motivo = dist === 0 ? 'mesma data'
    : `${dist} dia${dist === 1 ? '' : 's'} ${delta > 0 ? 'depois' : 'antes'}`;
  return { pontos, dist, motivo };
}

/**
 * Sugere onde a movimentação pode ser conciliada. `candidatos` já deve ter só o tipo certo (parcelas para crédito,
 * custos para débito); itens do outro tipo, cancelados, sem saldo ou de OUTRO projeto são descartados.
 * Pontuação 0–100 (valor 60 + data 20 + projeto 15 + nome 10), mostra só ≥ 50, no máximo 5.
 */
export function sugerirConciliacoes(mov: MovParaConciliar, candidatos: ItemConciliavel[]): Sugestao[] {
  const centavosMov = Math.abs(emCentavos(mov.valor));
  if (centavosMov === 0) return [];
  const quer: ItemConciliavel['kind'] = mov.tipo === 'credito' ? 'parcela' : 'custo';
  const saida: Sugestao[] = [];

  for (const item of candidatos) {
    if (item.kind !== quer) continue;
    if (item.kind === 'parcela' && item.status === 'cancelado') continue;
    const saldo = saldoDoItem(item);
    if (saldo <= 0) continue;
    // projeto diferente descarta; mov sem projeto não ganha nem perde
    if (mov.project_id && item.project_id && mov.project_id !== item.project_id) continue;

    const v = pontosDeValor(centavosMov, saldo);
    if (!v) continue; // pagamento parcial vai pelo modo manual

    const motivos = [v.motivo];
    let pontos = v.pontos;

    const d = pontosDeData(mov.data, item);
    pontos += d.pontos;
    if (d.motivo) motivos.push(d.motivo);

    if (mov.project_id && item.project_id && mov.project_id === item.project_id) {
      pontos += 15;
      motivos.push('mesmo projeto');
    }

    const nomeItem = item.kind === 'parcela' ? item.cliente : (item.fornecedor || item.supplier);
    if (nomesBatem(mov.identificacao, nomeItem)) {
      pontos += 10;
      motivos.push(item.kind === 'parcela' ? 'nome do cliente bate' : 'nome do fornecedor bate');
    }

    if (pontos < PONTUACAO_MINIMA) continue;
    pontos = Math.min(100, pontos); // 60 + 20 + 15 + 10 = 105: a escala é de 0 a 100
    saida.push({
      item, pontuacao: pontos, faixa: pontos >= FAIXA_ALTA ? 'alta' : 'media', motivos,
      saldo: emReais(saldo), distanciaDias: d.dist,
    });
  }

  saida.sort((a, b) =>
    b.pontuacao - a.pontuacao
    || (a.distanciaDias ?? Infinity) - (b.distanciaDias ?? Infinity)
    || a.item.id.localeCompare(b.item.id));
  return saida.slice(0, MAX_SUGESTOES);
}

// ── Situação de um item ──────────────────────────────────────────────────────

export type SituacaoItem =
  | 'conciliado' | 'parcial' | 'sem_extrato' | 'aguardando_extrato' | 'data_futura' | 'extrato_sem_item' | 'em_aberto';

export interface ItemParaSituacao {
  /** Marcado como pago/recebido em Projetos. */
  quitado: boolean;
  /** Valor do item em Projetos, em reais. */
  valor: number;
  /** Dia do pagamento/recebimento ('AAAA-MM-DD'), ou null. */
  data: string | null;
}

export const ROTULO_SITUACAO: Record<SituacaoItem, string> = {
  conciliado: 'Conciliado',
  parcial: 'Parcial',
  sem_extrato: 'Sem extrato',
  aguardando_extrato: 'Aguardando extrato',
  data_futura: 'Data futura',
  extrato_sem_item: 'Extrato sem item quitado',
  em_aberto: 'Em aberto',
};

/**
 * A situação de um item frente ao extrato. Mesma ordem da vw_conciliacao_projeto:
 *  - não quitado: com conciliação é `extrato_sem_item`, sem ela `em_aberto` (nada a dizer);
 *  - com conciliação: `conciliado` (soma == valor, ±R$ 0,01) ou `parcial`;
 *  - sem conciliação: `data_futura` (data depois de hoje: anomalia), `aguardando_extrato` (data depois do último
 *    extrato importado: ainda não dá para cobrar) ou `sem_extrato`.
 */
export function situacaoDoItem(
  item: ItemParaSituacao,
  conciliado: number,
  ctx: { ultimoExtrato: string | null; hoje: string },
): SituacaoItem {
  const conc = emCentavos(conciliado);
  if (!item.quitado) return conc > 0 ? 'extrato_sem_item' : 'em_aberto';
  if (conc > 0) return conc >= emCentavos(item.valor) - TOLERANCIA_CENTAVOS ? 'conciliado' : 'parcial';
  if (item.data && item.data > ctx.hoje) return 'data_futura';
  if (item.data && (ctx.ultimoExtrato == null || item.data > ctx.ultimoExtrato)) return 'aguardando_extrato';
  return 'sem_extrato';
}

/** A situação de um item candidato, usando a data de quitação dele. */
export function situacaoDoItemConciliavel(
  item: ItemConciliavel,
  ctx: { ultimoExtrato: string | null; hoje: string },
): SituacaoItem {
  return situacaoDoItem(
    { quitado: itemQuitado(item), valor: valorDoItem(item), data: dataDeQuitacao(item) },
    item.conciliado,
    ctx,
  );
}

// ── Indicador do projeto ─────────────────────────────────────────────────────

export type EstadoLado = 'conciliado' | 'divergente' | 'pendentes' | 'sem_vinculo' | 'aguardando';
export type TomLado = 'ok' | 'warn' | 'danger' | 'neutral';

/** Os números de um lado (recebido OU pago) de um projeto. Os mesmos que a vw_conciliacao_projeto entrega. */
export interface TotaisDoLado {
  /** O que Projetos diz que recebeu/pagou (itens quitados), em reais. */
  projeto: number;
  /** Dos itens quitados, o que já foi conciliado com o extrato. */
  conciliado: number;
  /** Dos itens quitados, os que dá para comparar com o extrato (sem os aguardando extrato e de data futura). */
  comparavel: number;
  /** Soma das movimentações do extrato com project_id = este projeto (em módulo). */
  vinculado: number;
  semExtrato: number;
  aguardando: number;
  dataFutura: number;
  parciais: number;
  /** Conciliações em itens que hoje NÃO estão quitados em Projetos. */
  extratoSemItem: number;
}

export interface LadoResumo {
  estado: EstadoLado;
  tom: TomLado;
  rotulo: string;
  /** O que Projetos diz (reais). */
  projeto: number;
  /** O que o extrato mostra para o projeto: o maior entre o conciliado e o vinculado (reais). */
  extrato: number;
  conciliado: number;
  vinculado: number;
  /** projeto comparável − extrato (reais; negativo = extrato com mais dinheiro do que o projeto registra). */
  diferenca: number;
  pendentes: number;
  aguardando: number;
  /** Frase para o tooltip, com os dois valores e a diferença quando importa. */
  tooltip: string;
}

const brl = (c: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(c / 100);

/**
 * O estado de um lado do projeto. Vermelho (danger) só para diferença REAL de valor; "falta conciliar" é neutro.
 *  1. data futura ou conciliação em item não quitado → Divergente (warn);
 *  2. item parcialmente conciliado → Divergente (warn);
 *  3. itens quitados sem nenhuma ligação (e com extrato que já cobre a data) → "N pendentes de conciliar" (neutro);
 *  4. nada ligado: Aguardando extrato (se há item esperando) ou Sem movimentações vinculadas (neutro);
 *  5. tudo que dá para comparar está ligado: compara projeto x extrato; igual → Conciliado, diferente → Divergente.
 */
export function estadoDoLado(t: TotaisDoLado): LadoResumo {
  const projeto = emCentavos(t.projeto);
  const conciliado = emCentavos(t.conciliado);
  const comparavel = emCentavos(t.comparavel);
  const vinculado = emCentavos(t.vinculado);
  const extrato = Math.max(conciliado, vinculado);
  const diferenca = comparavel - extrato;
  const base = {
    projeto: emReais(projeto), extrato: emReais(extrato), conciliado: emReais(conciliado), vinculado: emReais(vinculado),
    diferenca: emReais(diferenca), pendentes: t.semExtrato, aguardando: t.aguardando,
  };
  const valores = `Projeto: ${brl(projeto)} · Extrato vinculado: ${brl(extrato)}`;
  const pronto = (estado: EstadoLado, tom: TomLado, rotulo: string, detalhe?: string): LadoResumo =>
    ({ ...base, estado, tom, rotulo, tooltip: detalhe ? `${valores} · ${detalhe}` : valores });

  if (t.dataFutura > 0) {
    return pronto('divergente', 'warn', 'Divergente', `${t.dataFutura} item(ns) com data no futuro`);
  }
  if (t.extratoSemItem > 0) {
    return pronto('divergente', 'warn', 'Divergente', `${t.extratoSemItem} ligação(ões) em item que não está quitado em Projetos`);
  }
  if (t.parciais > 0) {
    return pronto('divergente', 'warn', 'Divergente', `${t.parciais} item(ns) conciliado(s) só em parte`);
  }
  if (t.semExtrato > 0) {
    return pronto('pendentes', 'neutral', `${t.semExtrato} pendente${t.semExtrato === 1 ? '' : 's'} de conciliar`,
      'falta ligar ao extrato (não é erro)');
  }
  if (conciliado === 0 && vinculado === 0) {
    if (t.aguardando > 0) {
      return pronto('aguardando', 'neutral', 'Aguardando extrato', `${t.aguardando} item(ns) depois do último extrato importado`);
    }
    return pronto('sem_vinculo', 'neutral', 'Sem movimentações vinculadas');
  }
  if (Math.abs(diferenca) <= TOLERANCIA_CENTAVOS) {
    if (t.aguardando > 0) {
      return pronto('aguardando', 'neutral', 'Aguardando extrato', `${t.aguardando} item(ns) depois do último extrato importado`);
    }
    return pronto('conciliado', 'ok', 'Conciliado');
  }
  // Diferença de valor real: até 5% do que está em jogo é aviso (amarelo); acima disso, vermelho.
  const relativa = Math.abs(diferenca) / Math.max(comparavel, extrato, 1);
  return pronto('divergente', relativa > 0.05 ? 'danger' : 'warn', 'Divergente',
    `diferença de ${brl(Math.abs(diferenca))} ${diferenca < 0 ? 'a mais no extrato' : 'a menos no extrato'}`);
}

export interface ItemDoProjeto {
  id: string;
  quitado: boolean;
  /** Valor em Projetos (reais). */
  valor: number;
  /** Dia de quitação ('AAAA-MM-DD') ou null. */
  data: string | null;
  /** Soma conciliada (reais). */
  conciliado: number;
}

export interface ResumoDoProjeto {
  recebido: LadoResumo;
  pago: LadoResumo;
  /** Itens quitados sem extrato ligado (parcelas + custos), os "pendentes de conciliar". */
  pendentes: number;
}

function totaisDosItens(itens: ItemDoProjeto[], vinculado: number, ctx: { ultimoExtrato: string | null; hoje: string }): TotaisDoLado {
  let projeto = 0, conciliado = 0, comparavel = 0;
  const cont = { semExtrato: 0, aguardando: 0, dataFutura: 0, parciais: 0, extratoSemItem: 0 };
  for (const it of itens) {
    const sit = situacaoDoItem({ quitado: it.quitado, valor: it.valor, data: it.data }, it.conciliado, ctx);
    if (it.quitado) {
      projeto += emCentavos(it.valor);
      conciliado += emCentavos(it.conciliado);
      if (sit !== 'aguardando_extrato' && sit !== 'data_futura') comparavel += emCentavos(it.valor);
    }
    if (sit === 'sem_extrato') cont.semExtrato++;
    else if (sit === 'aguardando_extrato') cont.aguardando++;
    else if (sit === 'data_futura') cont.dataFutura++;
    else if (sit === 'parcial') cont.parciais++;
    else if (sit === 'extrato_sem_item') cont.extratoSemItem++;
  }
  return { projeto: emReais(projeto), conciliado: emReais(conciliado), comparavel: emReais(comparavel), vinculado, ...cont };
}

/** O resumo do projeto a partir dos itens (parcelas e custos) e das movimentações vinculadas a ele. */
export function resumoDoProjeto(args: {
  parcelas: ItemDoProjeto[];
  custos: ItemDoProjeto[];
  entradasVinculadas: number;
  saidasVinculadas: number;
  ultimoExtrato: string | null;
  hoje: string;
}): ResumoDoProjeto {
  const ctx = { ultimoExtrato: args.ultimoExtrato, hoje: args.hoje };
  const recebido = estadoDoLado(totaisDosItens(args.parcelas, args.entradasVinculadas, ctx));
  const pago = estadoDoLado(totaisDosItens(args.custos, args.saidasVinculadas, ctx));
  return { recebido, pago, pendentes: recebido.pendentes + pago.pendentes };
}

/** Uma linha da vw_conciliacao_projeto (o PostgREST devolve numeric como número ou texto). */
export interface LinhaViewConciliacao {
  project_id: string;
  recebido_projeto: number | string;
  recebido_conciliado: number | string;
  entradas_vinculadas: number | string;
  pago_projeto: number | string;
  pago_conciliado: number | string;
  saidas_vinculadas: number | string;
  parcelas_recebidas_sem_extrato: number;
  custos_pagos_sem_extrato: number;
  recebido_comparavel: number | string;
  parcelas_aguardando_extrato: number;
  parcelas_data_futura: number;
  parcelas_parciais: number;
  conciliacoes_em_parcelas_abertas: number;
  pago_comparavel: number | string;
  custos_aguardando_extrato: number;
  custos_data_futura: number;
  custos_parciais: number;
  conciliacoes_em_custos_abertos: number;
}

/** O mesmo resumo, a partir de uma linha da view (para a lista de Projetos, sem baixar item por item). */
export function resumoDaView(l: LinhaViewConciliacao): ResumoDoProjeto {
  const recebido = estadoDoLado({
    projeto: Number(l.recebido_projeto), conciliado: Number(l.recebido_conciliado), comparavel: Number(l.recebido_comparavel),
    vinculado: Number(l.entradas_vinculadas), semExtrato: l.parcelas_recebidas_sem_extrato, aguardando: l.parcelas_aguardando_extrato,
    dataFutura: l.parcelas_data_futura, parciais: l.parcelas_parciais, extratoSemItem: l.conciliacoes_em_parcelas_abertas,
  });
  const pago = estadoDoLado({
    projeto: Number(l.pago_projeto), conciliado: Number(l.pago_conciliado), comparavel: Number(l.pago_comparavel),
    vinculado: Number(l.saidas_vinculadas), semExtrato: l.custos_pagos_sem_extrato, aguardando: l.custos_aguardando_extrato,
    dataFutura: l.custos_data_futura, parciais: l.custos_parciais, extratoSemItem: l.conciliacoes_em_custos_abertos,
  });
  return { recebido, pago, pendentes: recebido.pendentes + pago.pendentes };
}

// ── Soma e saldo para o app ──────────────────────────────────────────────────

/** Soma em centavos e devolve em reais (0,1 + 0,2 = 0,3). */
export function somarReais(valores: Array<number | string | null | undefined>): number {
  return emReais(valores.reduce<number>((s, v) => s + emCentavos(v), 0));
}

/** Quanto da movimentação ainda não foi atribuído (reais, nunca negativo). */
export function restanteDaMov(mov: { valor: number }, jaConciliado: Array<number | string>): number {
  const total = Math.abs(emCentavos(mov.valor));
  const usado = jaConciliado.reduce<number>((s, v) => s + emCentavos(v), 0);
  return emReais(Math.max(0, total - usado));
}
