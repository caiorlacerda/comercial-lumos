// Metas por horizonte (3, 6 e 12 meses) — parte pura, sem acesso ao banco.
// Tabela: public.metas_horizonte (uma linha por referência × horizonte × indicador).

export const HORIZONTES = [3, 6, 12] as const;
export type Horizonte = (typeof HORIZONTES)[number];

export const INDICADORES = ['projetos', 'faturamento', 'lucro'] as const;
export type Indicador = (typeof INDICADORES)[number];

export const INDICADOR_LABEL: Record<Indicador, string> = {
  projetos: 'Nº de projetos',
  faturamento: 'Faturamento (R$)',
  lucro: 'Lucro (R$)',
};

export interface LinhaMeta {
  referencia: string; // AAAA-MM-01
  horizonte_meses: number;
  indicador: string;
  valor: number | string | null;
}

/** Valores digitados: grade[indicador][horizonte]. Vazio = 0 (a tabela não aceita nulo). */
export type Grade = Record<Indicador, Record<Horizonte, number>>;

export function gradeVazia(): Grade {
  return {
    projetos: { 3: 0, 6: 0, 12: 0 },
    faturamento: { 3: 0, 6: 0, 12: 0 },
    lucro: { 3: 0, 6: 0, 12: 0 },
  };
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** 'AAAA-MM-DD' → 'AAAA-MM-01' (o plano sempre começa no dia 1). */
export function primeiroDiaDoMes(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

/** Soma meses a uma referência 'AAAA-MM-01', sem passar por fuso. */
export function somarMeses(referencia: string, n: number): string {
  const a = Number(referencia.slice(0, 4));
  const m = Number(referencia.slice(5, 7)) - 1 + n;
  const ano = a + Math.floor(m / 12);
  const mes = ((m % 12) + 12) % 12;
  return `${ano}-${String(mes + 1).padStart(2, '0')}-01`;
}

/** 'AAAA-MM-01' → 'dez/26'. */
export function rotuloMes(referencia: string): string {
  const mes = Number(referencia.slice(5, 7)) - 1;
  return `${MESES[mes]}/${referencia.slice(2, 4)}`;
}

/** Janela de um horizonte: referência dez/26, 3 meses → 'dez/26–fev/27' (inclui o mês de referência). */
export function janelaDoHorizonte(referencia: string, meses: number): { inicio: string; fim: string; rotulo: string } {
  const inicio = primeiroDiaDoMes(referencia);
  const fim = somarMeses(inicio, meses - 1);
  return { inicio, fim, rotulo: `${rotuloMes(inicio)}–${rotuloMes(fim)}` };
}

/** Linhas do banco → grade. Ignora horizonte/indicador desconhecidos e valor inválido. */
export function montarGrade(linhas: LinhaMeta[]): Grade {
  const g = gradeVazia();
  for (const l of linhas) {
    const h = Number(l.horizonte_meses) as Horizonte;
    const i = l.indicador as Indicador;
    if (!HORIZONTES.includes(h) || !INDICADORES.includes(i)) continue;
    const v = Number(l.valor);
    g[i][h] = Number.isFinite(v) && v >= 0 ? v : 0;
  }
  return g;
}

/** Grade → 9 linhas para o upsert (onConflict: 'referencia,horizonte_meses,indicador'). */
export function gradeParaLinhas(referencia: string, grade: Grade, atualizadoPor: string | null) {
  const linhas: { referencia: string; horizonte_meses: Horizonte; indicador: Indicador; valor: number; updated_by: string | null }[] = [];
  for (const indicador of INDICADORES) {
    for (const h of HORIZONTES) {
      const bruto = Number(grade[indicador][h]);
      const valor = Number.isFinite(bruto) && bruto > 0 ? bruto : 0;
      // Nº de projetos é inteiro.
      linhas.push({
        referencia: primeiroDiaDoMes(referencia),
        horizonte_meses: h,
        indicador,
        valor: indicador === 'projetos' ? Math.round(valor) : Math.round(valor * 100) / 100,
        updated_by: atualizadoPor,
      });
    }
  }
  return linhas;
}

/** Referências distintas (mais recente primeiro), sempre incluindo a escolhida/atual para o seletor. */
export function listarReferencias(existentes: string[], atual: string): string[] {
  const set = new Set(existentes.map(primeiroDiaDoMes));
  set.add(primeiroDiaDoMes(atual));
  return [...set].sort().reverse();
}

/** A referência anterior mais recente que a escolhida (para copiar quando a escolhida está vazia). */
export function referenciaAnterior(existentes: string[], escolhida: string): string | null {
  const alvo = primeiroDiaDoMes(escolhida);
  const anteriores = [...new Set(existentes.map(primeiroDiaDoMes))].filter(r => r < alvo).sort();
  return anteriores.length ? anteriores[anteriores.length - 1] : null;
}

/** Margem esperada (lucro ÷ faturamento) em %, ou null se não há faturamento digitado. */
export function margemEsperada(lucro: number, faturamento: number): number | null {
  if (!(faturamento > 0)) return null;
  return (lucro / faturamento) * 100;
}

/** Erro de "tabela não existe" do PostgREST/Postgres para metas_horizonte (migration ainda não aplicada). */
export function ehTabelaInexistente(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  return /metas_horizonte/i.test(err.message || '');
}
