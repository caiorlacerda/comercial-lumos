// Cálculos do caixa (Dashboard do Financeiro) a partir do extrato. Parte pura, sem acesso ao banco.
// Como em analiseMovimentacoes.ts: somas em centavos e entrada/saída pelo SINAL de `valor`.

// Imports relativos com .ts: o teste roda no Node puro (sem o alias @/ do Vite).
import {
  CATEGORIA_IMPOSTOS, CATEGORIA_RECEITA, CATEGORIA_SOCIOS, CATEGORIA_TRANSFERENCIAS_PROPRIAS,
  CATEGORIAS_DESPESA, SEM_CATEGORIA_DESPESA,
} from './categoriaDespesa.ts';
import { rotuloMes, somarMeses } from './metasHorizonte.ts';
import { lerPeriodo, type ImportExtrato } from './saldoExtratoCore.ts';

/** Saída sem categoria a partir deste valor vira alerta. */
export const CATEGORIA_DESPESA_LIMITE_SAIDA_GRANDE = 5000;

export interface MovCaixa {
  id: string;
  data: string; // AAAA-MM-DD
  valor: number | string;
  identificacao: string | null;
  descricao: string | null;
  categoria_despesa: string | null;
  project_id: string | null;
  origem: string;
}

const centavos = (v: number | string | null | undefined): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const reais = (c: number) => c / 100;
const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// ── Datas (fuso de São Paulo) ────────────────────────────────────────────────
export function hojeEmSaoPaulo(agora: Date = new Date()): string {
  return agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

/** Data de um timestamp no fuso de São Paulo. Data sem hora volta como veio. */
export function dataEmSaoPaulo(v: string | null | undefined): string | null {
  if (!v) return null;
  if (v.length === 10) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : hojeEmSaoPaulo(d);
}

export function somarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const ultimoDiaDoMes = (mes: string) => somarDias(somarMeses(`${mes.slice(0, 7)}-01`, 1), -1);

// ── Entradas, saídas e resultado por mês ─────────────────────────────────────
export const ehTransferenciaPropria = (m: Pick<MovCaixa, 'categoria_despesa'>) =>
  m.categoria_despesa === CATEGORIA_TRANSFERENCIAS_PROPRIAS;

export interface MesDoCaixa {
  mes: string; // AAAA-MM-01
  rotulo: string;
  /** Sem as transferências próprias. */
  entradas: number;
  /** Saídas operacionais: sem as transferências próprias (sócios/pró-labore entram). */
  saidas: number;
  resultado: number;
  /** Parte das saídas que é Sócios/pró-labore. */
  socios: number;
  /** Fora das somas acima. */
  proprias: { entradas: number; saidas: number };
  /** Soma de TUDO no mês (inclui transferências próprias): é o quanto o saldo da conta mudou. */
  variacaoDoSaldo: number;
  qtd: number;
}

export function resumoPorMes(movs: MovCaixa[]): MesDoCaixa[] {
  const meses = new Map<string, { e: number; s: number; soc: number; pe: number; ps: number; tudo: number; qtd: number }>();
  const vazio = () => ({ e: 0, s: 0, soc: 0, pe: 0, ps: 0, tudo: 0, qtd: 0 });
  for (const m of movs) {
    const mes = `${m.data.slice(0, 7)}-01`;
    const a = meses.get(mes) ?? vazio();
    meses.set(mes, a);
    const c = centavos(m.valor);
    a.qtd += 1;
    a.tudo += c;
    if (ehTransferenciaPropria(m)) {
      if (c > 0) a.pe += c; else a.ps += -c;
    } else if (c > 0) {
      a.e += c;
    } else {
      a.s += -c;
      if (m.categoria_despesa === CATEGORIA_SOCIOS) a.soc += -c;
    }
  }
  const comDado = [...meses.keys()].sort();
  if (comDado.length === 0) return [];
  const out: MesDoCaixa[] = [];
  // Mês vazio no meio aparece zerado.
  for (let mes = comDado[0]; mes <= comDado[comDado.length - 1]; mes = somarMeses(mes, 1)) {
    const a = meses.get(mes) ?? vazio();
    out.push({
      mes, rotulo: rotuloMes(mes),
      entradas: reais(a.e), saidas: reais(a.s), resultado: reais(a.e - a.s), socios: reais(a.soc),
      proprias: { entradas: reais(a.pe), saidas: reais(a.ps) },
      variacaoDoSaldo: reais(a.tudo), qtd: a.qtd,
    });
  }
  return out;
}

/** Movimentações de `inicio` (inclusive) até `fimExclusivo`. */
export function noPeriodo<T extends { data: string }>(movs: T[], inicio: string, fimExclusivo: string): T[] {
  return movs.filter(m => m.data >= inicio && m.data < fimExclusivo);
}

// ── Saídas por categoria de despesa ──────────────────────────────────────────
export function saidasPorCategoria(movs: MovCaixa[]) {
  const porCategoria = new Map<string, number>();
  let total = 0, proprias = 0;
  for (const m of movs) {
    const c = centavos(m.valor);
    if (c >= 0) continue;
    if (ehTransferenciaPropria(m)) { proprias += -c; continue; }
    const cat = m.categoria_despesa && (CATEGORIAS_DESPESA as readonly string[]).includes(m.categoria_despesa)
      ? m.categoria_despesa : SEM_CATEGORIA_DESPESA;
    porCategoria.set(cat, (porCategoria.get(cat) ?? 0) + -c);
    total += -c;
  }
  const linhas = [...porCategoria.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([categoria, c]) => ({ categoria, valor: reais(c), pct: total > 0 ? (c / total) * 100 : 0 }));
  return {
    linhas,
    total: reais(total),
    socios: reais(porCategoria.get(CATEGORIA_SOCIOS) ?? 0),
    transferenciasProprias: reais(proprias),
  };
}

// ── Receita por cliente ──────────────────────────────────────────────────────
export interface FontesDeCliente {
  /** project_id -> client_id */
  clienteDoProjeto: Map<string, string>;
  /** client_id -> nome */
  nomeDoCliente: Map<string, string>;
  /** bank_transaction_id -> parcelas conciliadas (cliente da parcela e valor) */
  conciliacoes: Map<string, { clientId: string | null; valor: number | string }[]>;
}

export interface LinhaDeCliente {
  chave: string;
  rotulo: string;
  /** 'contraparte' = não é o cliente cadastrado, é o nome que veio no extrato. */
  tipo: 'cliente' | 'contraparte';
  valor: number;
  qtd: number;
}

export function receitaPorCliente(movs: MovCaixa[], fontes: FontesDeCliente) {
  const linhas = new Map<string, { rotulo: string; tipo: LinhaDeCliente['tipo']; c: number; qtd: number }>();
  let total = 0, semClasse = 0, qtdSemClasse = 0;
  const somar = (chave: string, rotulo: string, tipo: LinhaDeCliente['tipo'], c: number) => {
    const l = linhas.get(chave) ?? { rotulo, tipo, c: 0, qtd: 0 };
    l.c += c;
    l.qtd += 1;
    linhas.set(chave, l);
  };
  const doCliente = (id: string | null | undefined) => {
    const nome = id ? fontes.nomeDoCliente.get(id) : undefined;
    return nome ? { chave: `cliente:${id}`, nome } : null;
  };

  for (const m of movs) {
    const c = centavos(m.valor);
    if (c <= 0) continue;
    if (m.categoria_despesa == null) { semClasse += c; qtdSemClasse += 1; continue; }
    if (m.categoria_despesa !== CATEGORIA_RECEITA) continue;
    total += c;

    let resto = c;
    const porProjeto = doCliente(m.project_id ? fontes.clienteDoProjeto.get(m.project_id) : null);
    if (porProjeto) {
      somar(porProjeto.chave, porProjeto.nome, 'cliente', resto);
      continue;
    }
    for (const lig of fontes.conciliacoes.get(m.id) ?? []) {
      const cli = doCliente(lig.clientId);
      const parte = Math.min(resto, centavos(lig.valor));
      if (!cli || parte <= 0) continue;
      somar(cli.chave, cli.nome, 'cliente', parte);
      resto -= parte;
    }
    if (resto > 0) {
      const nome = (m.identificacao || m.descricao || 'Sem nome').trim();
      somar(`contraparte:${nome.toLowerCase()}`, nome, 'contraparte', resto);
    }
  }
  return {
    linhas: [...linhas.entries()]
      .sort((a, b) => b[1].c - a[1].c)
      .map(([chave, l]): LinhaDeCliente => ({ chave, rotulo: l.rotulo, tipo: l.tipo, valor: reais(l.c), qtd: l.qtd })),
    total: reais(total),
    naoClassificada: { valor: reais(semClasse), qtd: qtdSemClasse },
  };
}

// ── Fechamento mensal ────────────────────────────────────────────────────────
export interface FechamentoSalvo {
  mes: string; // AAAA-MM-01
  saldo_inicial: number | string | null;
  saldo_final: number | string | null;
  entradas: number | string;
  saidas: number | string;
  status: 'aberto' | 'fechado';
  observacao: string | null;
  fechado_em: string | null;
}

export type ImportComSaldos = ImportExtrato & { saldo_inicial: number | string | null };

export interface LinhaDeFechamento {
  mes: string;
  rotulo: string;
  status: 'aberto' | 'fechado';
  entradas: number;
  saidas: number;
  resultado: number;
  proprias: { entradas: number; saidas: number };
  variacaoDoSaldo: number;
  saldoInicial: number | null;
  saldoFinal: number | null;
  /** saldo inicial + movimentações - saldo final informado. 0 = fecha. null = falta saldo. */
  diferenca: number | null;
  /** Mês fechado cujo extrato mudou depois do fechamento. */
  mudouDepois: boolean;
  observacao: string | null;
  fechado_em: string | null;
}

const isoDeNumero = (n: number) => `${String(n).slice(0, 4)}-${String(n).slice(4, 6)}-${String(n).slice(6, 8)}`;

/** Saldo inicial/final do mês tirado de um extrato em PDF cujo período cubra exatamente a ponta do mês. */
function saldoDosImports(mes: string, imports: ImportComSaldos[], datas: string[]) {
  const primeiro = mes, ultimo = ultimoDiaDoMes(mes);
  const recentes = [...imports].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));
  const temMovEntre = (de: string, ate: string) => datas.some(d => d >= de && d <= ate);
  let inicial: number | null = null, final: number | null = null;
  for (const imp of recentes) {
    const p = lerPeriodo(imp.periodo);
    if (!p) continue;
    const de = isoDeNumero(p.inicio), ate = isoDeNumero(p.fim);
    // O saldo inicial do extrato vale para o mês se não há movimento entre o começo do extrato e o dia 1.
    if (inicial == null && imp.saldo_inicial != null && de <= primeiro && ate >= primeiro && !temMovEntre(de, somarDias(primeiro, -1))) {
      inicial = Number(imp.saldo_inicial);
    }
    // O saldo final vale se o extrato vai até o fim do mês e não há movimento depois dele até o fim do extrato.
    if (final == null && imp.saldo_final != null && ate >= ultimo && de <= ultimo && !temMovEntre(somarDias(ultimo, 1), ate)) {
      final = Number(imp.saldo_final);
    }
  }
  return { inicial, final };
}

/** Uma linha por mês com extrato, do mais antigo ao mais novo, com os saldos gravados ou sugeridos. */
export function montarFechamentos(movs: MovCaixa[], imports: ImportComSaldos[], salvos: FechamentoSalvo[]): LinhaDeFechamento[] {
  const comExtrato = new Set(movs.filter(m => m.origem === 'extrato').map(m => `${m.data.slice(0, 7)}-01`));
  const porMes = new Map(resumoPorMes(movs).map(m => [m.mes, m]));
  const gravado = new Map(salvos.map(f => [f.mes.slice(0, 10), f]));
  const datas = movs.map(m => m.data);
  const numero = (v: number | string | null | undefined) => (v == null ? null : Number(v));

  const out: LinhaDeFechamento[] = [];
  let finalAnterior: { mes: string; valor: number } | null = null;
  for (const mes of [...new Set([...comExtrato, ...gravado.keys()])].sort()) {
    const m = porMes.get(mes);
    const f = gravado.get(mes);
    const variacao = m?.variacaoDoSaldo ?? 0;
    const doExtrato = saldoDosImports(mes, imports, datas);
    const herdado: number | null = finalAnterior && somarMeses(finalAnterior.mes, 1) === mes ? finalAnterior.valor : null;
    const fechado = f?.status === 'fechado';

    const saldoInicial: number | null = numero(f?.saldo_inicial) ?? doExtrato.inicial ?? herdado;
    const saldoFinal: number | null = numero(f?.saldo_final) ?? doExtrato.final
      ?? (saldoInicial != null ? reais(centavos(saldoInicial) + centavos(variacao)) : null);
    const entradas = fechado ? Number(f!.entradas) : m?.entradas ?? 0;
    const saidas = fechado ? Number(f!.saidas) : m?.saidas ?? 0;

    out.push({
      mes, rotulo: rotuloMes(mes),
      status: fechado ? 'fechado' : 'aberto',
      entradas, saidas, resultado: reais(centavos(entradas) - centavos(saidas)),
      proprias: m?.proprias ?? { entradas: 0, saidas: 0 },
      variacaoDoSaldo: variacao,
      saldoInicial, saldoFinal,
      diferenca: saldoInicial != null && saldoFinal != null
        ? reais(centavos(saldoInicial) + centavos(variacao) - centavos(saldoFinal)) : null,
      mudouDepois: fechado && (centavos(entradas) !== centavos(m?.entradas ?? 0) || centavos(saidas) !== centavos(m?.saidas ?? 0)),
      observacao: f?.observacao ?? null,
      fechado_em: fechado ? f!.fechado_em : null,
    });
    if (saldoFinal != null) finalAnterior = { mes, valor: saldoFinal };
  }
  return out;
}

// ── Saldo atual e projeção ───────────────────────────────────────────────────
/** Até que dia o saldo do extrato vale (fim do período, nunca depois de hoje). */
export function dataDoSaldo(periodo: string | null | undefined, hoje: string): string {
  const p = lerPeriodo(periodo);
  if (!p) return hoje;
  const fim = isoDeNumero(p.fim);
  return fim < hoje ? fim : hoje;
}

export interface Recebivel {
  id?: string;
  project_id?: string | null;
  description?: string | null;
  total_amount: number | string | null;
  received_amount: number | string | null;
  due_date: string | null;
  status: string;
  received_at?: string | null;
}
export interface ContaAPagar {
  amount: number | string | null;
  due_date: string | null;
  status: string;
  fixed_cost_id: string | null;
  competencia: string | null;
}
export interface CustoFixo {
  id: string;
  name: string;
  amount: number | string;
  category: string | null;
  due_day: number | null;
  is_active: boolean | null;
}

export interface Horizonte {
  dias: number;
  ate: string;
  receber: number;
  receberVencido: number;
  pagar: number;
  pagarVencido: number;
  custosFixos: number;
  /** null quando não há saldo de extrato. */
  saldoProjetado: number | null;
}

const emAberto = (r: Recebivel) => r.status !== 'recebido' && r.status !== 'cancelado';
const faltaReceber = (r: Recebivel) => Math.max(0, centavos(r.total_amount) - centavos(r.received_amount));

export function projetarCaixa(e: {
  hoje: string;
  /** Saldo do extrato mais recente e o dia até o qual ele vale. */
  saldo: { valor: number; ate: string } | null;
  recebiveis: Recebivel[];
  contas: ContaAPagar[];
  custosFixos: CustoFixo[];
  horizontes?: number[];
}): Horizonte[] {
  const refSaldo = e.saldo?.ate ?? e.hoje;
  // Custo fixo que já tem conta a pagar naquela competência não é projetado de novo (qualquer status).
  const jaLancado = new Set(e.contas
    .filter(c => c.fixed_cost_id)
    .map(c => `${c.fixed_cost_id}|${(c.competencia ?? c.due_date ?? '').slice(0, 7)}`));

  return (e.horizontes ?? [60, 90]).map(dias => {
    const ate = somarDias(e.hoje, dias);
    let receber = 0, receberVencido = 0, pagar = 0, pagarVencido = 0, fixos = 0;

    for (const r of e.recebiveis) {
      if (!emAberto(r) || !r.due_date || r.due_date > ate) continue;
      const c = faltaReceber(r);
      receber += c;
      if (r.due_date < e.hoje) receberVencido += c;
    }
    for (const p of e.contas) {
      if (p.status !== 'pendente' || !p.due_date || p.due_date > ate) continue;
      const c = centavos(p.amount);
      pagar += c;
      if (p.due_date < e.hoje) pagarVencido += c;
    }
    for (let mes = `${refSaldo.slice(0, 7)}-01`; mes <= ate; mes = somarMeses(mes, 1)) {
      for (const f of e.custosFixos) {
        if (f.is_active === false || jaLancado.has(`${f.id}|${mes.slice(0, 7)}`)) continue;
        const dia = Math.min(Math.max(f.due_day ?? 1, 1), Number(ultimoDiaDoMes(mes).slice(8, 10)));
        const vence = `${mes.slice(0, 7)}-${String(dia).padStart(2, '0')}`;
        // Só o que vence depois do dia do saldo: antes disso, se foi pago, o saldo já descontou.
        if (vence > refSaldo && vence <= ate) fixos += centavos(f.amount);
      }
    }
    return {
      dias, ate,
      receber: reais(receber), receberVencido: reais(receberVencido),
      pagar: reais(pagar), pagarVencido: reais(pagarVencido),
      custosFixos: reais(fixos),
      saldoProjetado: e.saldo ? reais(centavos(e.saldo.valor) + receber - pagar - fixos) : null,
    };
  });
}

// ── Alertas ──────────────────────────────────────────────────────────────────
export interface ProjetoFinanceiro {
  project_id: string | null;
  nome: string;
  status_titulo: string | null;
  data_recebimento_negociada: string | null;
  data_recebido: string | null;
  cancelado_em: string | null;
}

export interface Alerta {
  id: 'recebivel_vencido' | 'recebido_incoerente' | 'custo_fixo' | 'saida_sem_categoria' | 'imposto_ausente';
  titulo: string;
  quantidade: number;
  detalhe: string;
  itens: string[];
  link: string;
}

const DATA_MINIMA_DE_RECEBIMENTO = '2020-01-01'; // mesma faixa de data_recebimento_valida no banco

/** Meses (AAAA-MM) com movimentação vinda do extrato, sem o mês corrente. */
export function mesesCobertosPeloExtrato(movs: MovCaixa[], hoje: string): string[] {
  const atual = hoje.slice(0, 7);
  return [...new Set(movs.filter(m => m.origem === 'extrato').map(m => m.data.slice(0, 7)))]
    .filter(m => m < atual)
    .sort();
}

const CATEGORIA_DO_CUSTO_FIXO: Record<string, string[]> = {
  equipe: ['Equipe fixa'],
  software: ['Software/assinaturas'],
  espaco: ['Aluguel/estrutura'],
  servicos: ['Contabilidade', 'Outros'],
};

function alertaRecebivelVencido(hoje: string, recebiveis: Recebivel[], projetos: ProjetoFinanceiro[]): Alerta | null {
  const parcelas = recebiveis.filter(r => emAberto(r) && r.due_date && r.due_date < hoje);
  const atrasados = projetos.filter(p => !p.cancelado_em && p.status_titulo !== 'pagamento_recebido'
    && p.data_recebimento_negociada && p.data_recebimento_negociada < hoje);
  if (parcelas.length === 0 && atrasados.length === 0) return null;
  const soma = parcelas.reduce((s, r) => s + faltaReceber(r), 0);
  const partes: string[] = [];
  if (parcelas.length) partes.push(`${parcelas.length} parcela${parcelas.length === 1 ? '' : 's'} em aberto (${brl(reais(soma))})`);
  if (atrasados.length) partes.push(`${atrasados.length} projeto${atrasados.length === 1 ? '' : 's'} com data negociada vencida`);
  return {
    id: 'recebivel_vencido', titulo: 'Recebível vencido',
    quantidade: parcelas.length + atrasados.length,
    detalhe: partes.join(' e ') + '.', itens: [],
    link: '/financeiro/contas?tab=receber',
  };
}

function alertaRecebidoIncoerente(hoje: string, recebiveis: Recebivel[], projetos: ProjetoFinanceiro[]): Alerta | null {
  const itens: string[] = [];
  for (const r of recebiveis) {
    const quando = dataEmSaoPaulo(r.received_at);
    if (r.status === 'recebido' && quando && quando > hoje) {
      itens.push(`Parcela "${r.description || 'sem descrição'}": recebida com data futura (${dataCurta(quando)}).`);
    }
  }
  for (const p of projetos) {
    if (p.cancelado_em || p.status_titulo !== 'pagamento_recebido') continue;
    const d = p.data_recebido;
    const parcelas = recebiveis.filter(r => r.project_id && r.project_id === p.project_id);
    if (!d) itens.push(`${p.nome}: marcado como recebido sem data de recebimento.`);
    else if (d > hoje) itens.push(`${p.nome}: recebido com data futura (${dataCurta(d)}).`);
    else if (d < DATA_MINIMA_DE_RECEBIMENTO) itens.push(`${p.nome}: data de recebimento impossível (${dataCurta(d)}).`);
    else if (parcelas.length > 0 && parcelas.every(r => r.status === 'cancelado')) {
      itens.push(`${p.nome}: marcado como recebido, mas todas as parcelas estão canceladas.`);
    }
  }
  if (itens.length === 0) return null;
  return {
    id: 'recebido_incoerente', titulo: 'Recebido com data futura ou incoerente',
    quantidade: itens.length, detalhe: 'Confira a data e o status de cada um.', itens,
    link: '/financeiro/custos-projeto',
  };
}

function alertaCustoFixo(meses: string[], custos: CustoFixo[], contas: ContaAPagar[], movs: MovCaixa[]): Alerta | null {
  const debitos = new Map<string, MovCaixa[]>();
  for (const m of movs) {
    if (centavos(m.valor) >= 0) continue;
    const mes = m.data.slice(0, 7);
    if (!debitos.has(mes)) debitos.set(mes, []);
    debitos.get(mes)!.push(m);
  }
  const itens: string[] = [];
  let quantidade = 0;
  for (const f of custos) {
    if (f.is_active === false) continue;
    const alvo = centavos(f.amount);
    if (alvo <= 0) continue;
    const diferentes: string[] = [], semDebito: string[] = [];
    for (const mes of meses) {
      const lancada = contas.find(c => c.fixed_cost_id === f.id && c.status !== 'cancelado'
        && (c.competencia ?? c.due_date ?? '').slice(0, 7) === mes);
      const doMes = debitos.get(mes) ?? [];
      const rotulo = rotuloMes(`${mes}-01`);
      if (lancada && Math.abs(centavos(lancada.amount) - alvo) > 1) { diferentes.push(rotulo); continue; }
      if (doMes.some(d => Math.abs(-centavos(d.valor) - alvo) <= 1)) continue;
      const folga = Math.max(Math.round(alvo * 0.05), 100);
      const categorias = CATEGORIA_DO_CUSTO_FIXO[f.category ?? ''] ?? [];
      const parecido = doMes.some(d => Math.abs(-centavos(d.valor) - alvo) <= folga
        && d.categoria_despesa != null && categorias.includes(d.categoria_despesa));
      (parecido ? diferentes : semDebito).push(rotulo);
    }
    const partes: string[] = [];
    if (diferentes.length) partes.push(`valor diferente em ${diferentes.join(', ')}`);
    if (semDebito.length) partes.push(`sem débito correspondente em ${semDebito.join(', ')}`);
    if (partes.length === 0) continue;
    quantidade += diferentes.length + semDebito.length;
    itens.push(`${f.name} (${brl(Number(f.amount))}): ${partes.join('; ')}.`);
  }
  if (itens.length === 0) return null;
  return {
    id: 'custo_fixo', titulo: 'Custo fixo diferente do extrato', quantidade,
    detalhe: 'Comparação só por valor no mês. Custo pago no cartão aparece como "sem débito correspondente", porque o extrato traz a fatura num débito só.',
    itens, link: '/financeiro/custos-fixos',
  };
}

function alertaSaidaSemCategoria(movs: MovCaixa[]): Alerta | null {
  const grandes = movs
    .filter(m => m.categoria_despesa == null && -centavos(m.valor) >= CATEGORIA_DESPESA_LIMITE_SAIDA_GRANDE * 100)
    .sort((a, b) => b.data.localeCompare(a.data));
  if (grandes.length === 0) return null;
  return {
    id: 'saida_sem_categoria', titulo: 'Saída grande sem categoria de despesa', quantidade: grandes.length,
    detalhe: `Débitos a partir de ${brl(CATEGORIA_DESPESA_LIMITE_SAIDA_GRANDE)} ainda sem categoria.`,
    itens: grandes.map(m => `${dataCurta(m.data)} · ${m.identificacao || m.descricao || 'sem nome'} · ${brl(Math.abs(Number(m.valor)))}`),
    link: '/financeiro/movimentacoes',
  };
}

function alertaImpostoAusente(meses: string[], movs: MovCaixa[]): Alerta | null {
  const comImposto = new Set(movs
    .filter(m => centavos(m.valor) < 0 && m.categoria_despesa === CATEGORIA_IMPOSTOS)
    .map(m => m.data.slice(0, 7)));
  const faltam = meses.filter(m => !comImposto.has(m));
  if (faltam.length === 0) return null;
  return {
    id: 'imposto_ausente', titulo: 'DAS/ISS não encontrado no mês', quantidade: faltam.length,
    detalhe: 'Nenhum débito categorizado como "Impostos" nestes meses (o ISS vai dentro do DAS).',
    itens: faltam.map(m => rotuloMes(`${m}-01`)),
    link: '/financeiro/movimentacoes',
  };
}

export function montarAlertas(e: {
  hoje: string;
  recebiveis: Recebivel[];
  projetos: ProjetoFinanceiro[];
  custosFixos: CustoFixo[];
  contas: ContaAPagar[];
  movs: MovCaixa[];
  /** false = migration da categoria de despesa pendente: os alertas que dependem dela ficam de fora. */
  temCategoria: boolean;
}): Alerta[] {
  const meses = mesesCobertosPeloExtrato(e.movs, e.hoje);
  return [
    alertaRecebivelVencido(e.hoje, e.recebiveis, e.projetos),
    alertaRecebidoIncoerente(e.hoje, e.recebiveis, e.projetos),
    alertaCustoFixo(meses, e.custosFixos, e.contas, e.movs),
    e.temCategoria ? alertaSaidaSemCategoria(e.movs) : null,
    e.temCategoria ? alertaImpostoAusente(meses, e.movs) : null,
  ].filter((a): a is Alerta => a !== null);
}
