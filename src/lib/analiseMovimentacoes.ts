// Análises do Financeiro a partir do extrato (Movimentações). Parte pura, sem acesso ao banco.
// Critério de entrada/saída: o SINAL de `valor` (crédito +, débito −), não a coluna `tipo`.

// Imports relativos com .ts: o teste roda no Node puro (sem o alias @/ do Vite).
import { CATEGORIAS_MOV, ICP_LABEL } from './icp.ts';
import { rotuloMes, somarMeses } from './metasHorizonte.ts';

export interface MovAnalise {
  data: string; // AAAA-MM-DD
  valor: number | string | null;
  categoria: string | null;
  icp: string | null;
}

export interface LinhaAgrupada {
  chave: string;
  rotulo: string;
  entradas: number;
  saidas: number;
  resultado: number;
  /** Parte das entradas do período que cabe a esta linha (0–100). 0 quando o período não tem entrada. */
  pctEntradas: number;
  qtd: number;
}

export interface LinhaMes {
  mes: string; // AAAA-MM-01
  rotulo: string; // dez/26
  entradas: number;
  saidas: number;
  resultado: number;
  qtd: number;
}

export interface Analise {
  totais: { entradas: number; saidas: number; resultado: number; qtd: number };
  porCategoria: LinhaAgrupada[];
  porIcp: LinhaAgrupada[];
  porMes: LinhaMes[];
  semCategoria: { qtd: number; valor: number };
}

export const SEM_CATEGORIA = 'Sem categoria';
export const SEM_ICP = 'Sem classificação';

// Soma em centavos inteiros: some 0,1 + 0,2 sem o ruído do ponto flutuante.
const centavos = (v: number | string | null): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const reais = (c: number) => c / 100;

interface Acum { entradas: number; saidas: number; qtd: number }
const novo = (): Acum => ({ entradas: 0, saidas: 0, qtd: 0 });
function somar(a: Acum, c: number) {
  a.qtd += 1;
  if (c > 0) a.entradas += c;
  else if (c < 0) a.saidas += -c;
}

function linha(chave: string, rotulo: string, a: Acum, totalEntradas: number): LinhaAgrupada {
  return {
    chave, rotulo,
    entradas: reais(a.entradas),
    saidas: reais(a.saidas),
    resultado: reais(a.entradas - a.saidas),
    pctEntradas: totalEntradas > 0 ? (a.entradas / totalEntradas) * 100 : 0,
    qtd: a.qtd,
  };
}

/** Meses de `de` a `ate` (AAAA-MM-01, inclusivos). */
function mesesEntre(de: string, ate: string): string[] {
  const out: string[] = [];
  for (let m = de; m <= ate; m = somarMeses(m, 1)) out.push(m);
  return out;
}

export function analisarMovimentacoes(movs: MovAnalise[]): Analise {
  const total = novo();
  const porCat = new Map<string, Acum>(); // chave = categoria ou SEM_CATEGORIA
  const ordemCategorias: string[] = [...CATEGORIAS_MOV, SEM_CATEGORIA];
  ordemCategorias.forEach(c => porCat.set(c, novo()));
  const icps = [...Object.keys(ICP_LABEL), SEM_ICP];
  const porIcp = new Map<string, Acum>();
  icps.forEach(i => porIcp.set(i, novo()));
  const porMes = new Map<string, Acum>();

  for (const m of movs) {
    const c = centavos(m.valor);
    somar(total, c);

    const cat = m.categoria && (CATEGORIAS_MOV as readonly string[]).includes(m.categoria) ? m.categoria : SEM_CATEGORIA;
    somar(porCat.get(cat)!, c);

    const icp = m.icp && m.icp in ICP_LABEL ? m.icp : SEM_ICP;
    somar(porIcp.get(icp)!, c);

    const mes = `${String(m.data).slice(0, 7)}-01`;
    if (!porMes.has(mes)) porMes.set(mes, novo());
    somar(porMes.get(mes)!, c);
  }

  // Evolução mensal: do primeiro ao último mês COM movimentação; mês vazio no meio aparece zerado.
  const mesesComDado = [...porMes.keys()].sort();
  const meses = mesesComDado.length ? mesesEntre(mesesComDado[0], mesesComDado[mesesComDado.length - 1]) : [];

  const semCat = porCat.get(SEM_CATEGORIA)!;

  return {
    totais: {
      entradas: reais(total.entradas),
      saidas: reais(total.saidas),
      resultado: reais(total.entradas - total.saidas),
      qtd: total.qtd,
    },
    porCategoria: ordemCategorias.map(c => linha(c, c, porCat.get(c)!, total.entradas)),
    porIcp: icps.map(i => linha(i, i in ICP_LABEL ? ICP_LABEL[i as keyof typeof ICP_LABEL] : SEM_ICP, porIcp.get(i)!, total.entradas)),
    porMes: meses.map(mes => {
      const a = porMes.get(mes) ?? novo();
      return {
        mes, rotulo: rotuloMes(mes),
        entradas: reais(a.entradas), saidas: reais(a.saidas),
        resultado: reais(a.entradas - a.saidas), qtd: a.qtd,
      };
    }),
    // Volume movimentado sem categoria (entradas + saídas): dá a medida do que falta classificar.
    semCategoria: { qtd: semCat.qtd, valor: reais(semCat.entradas + semCat.saidas) },
  };
}
