/**
 * Pendências Caio & Vini: as regras da lista (ordem, filtros, o que ainda aparece).
 * Quem enxerga é decidido no banco (tabela socios_todo_acesso + RLS), não aqui.
 * Sem imports com "@/", para o teste em node rodar direto.
 */

export type Apelido = 'caio' | 'vini';
export type Responsavel = Apelido | 'ambos';
export type TipoPendencia = 'fazer' | 'discutir' | 'tirar_da_frente';
export type FiltroPendencias = 'todos' | 'meus' | 'do_outro' | 'pauta';

export interface Pendencia {
  id: string;
  titulo: string;
  responsavel: Responsavel;
  tipo: TipoPendencia;
  prazo: string | null;          // AAAA-MM-DD
  concluido_em: string | null;
  concluido_por: string | null;
  pego_por: string | null;
  criado_por: string | null;
  created_at: string;
  updated_at: string;
}

export const NOME: Record<Responsavel, string> = { caio: 'Caio', vini: 'Vini', ambos: 'Ambos' };
export const ROTULO_TIPO: Record<TipoPendencia, string> = { fazer: 'Fazer', discutir: 'Discutir', tirar_da_frente: 'Tirar da frente' };

/** Por quanto tempo um item concluído continua na tela, riscado. No banco ele fica para sempre. */
const DIAS_RISCADO = 7;
const UM_DIA = 86_400_000;

export const outroSocio = (eu: Apelido): Apelido => (eu === 'caio' ? 'vini' : 'caio');
export const rotuloDoOutro = (eu: Apelido) => `Do ${NOME[outroSocio(eu)]}`;

const doisDigitos = (n: number) => String(n).padStart(2, '0');

export function hojeLocal(agora: Date = new Date()): string {
  return `${agora.getFullYear()}-${doisDigitos(agora.getMonth() + 1)}-${doisDigitos(agora.getDate())}`;
}

export function urgencia(p: Pendencia, hoje: string): 'atrasado' | 'hoje' | null {
  if (p.concluido_em || !p.prazo) return null;
  if (p.prazo < hoje) return 'atrasado';
  return p.prazo === hoje ? 'hoje' : null;
}

export function visivel(p: Pendencia, agora: Date): boolean {
  if (!p.concluido_em) return true;
  return agora.getTime() - new Date(p.concluido_em).getTime() < DIAS_RISCADO * UM_DIA;
}

function noFiltro(p: Pendencia, filtro: FiltroPendencias, eu: Apelido): boolean {
  if (filtro === 'meus') return p.responsavel === eu || p.responsavel === 'ambos';
  if (filtro === 'do_outro') return p.responsavel === outroSocio(eu);
  if (filtro === 'pauta') return p.tipo === 'discutir';
  return true;
}

/**
 * Abertas primeiro, por prazo (o que já venceu e o que vence hoje caem naturalmente no topo) e as sem
 * prazo por último, na ordem em que entraram. Concluídas no fim, a mais recente primeiro.
 */
function comparar(a: Pendencia, b: Pendencia): number {
  if (!a.concluido_em !== !b.concluido_em) return a.concluido_em ? 1 : -1;
  if (a.concluido_em && b.concluido_em) return b.concluido_em.localeCompare(a.concluido_em);
  const porPrazo = (a.prazo || '9999-99-99').localeCompare(b.prazo || '9999-99-99');
  return porPrazo || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}

export function listar(itens: Pendencia[], filtro: FiltroPendencias, eu: Apelido, agora: Date = new Date()): Pendencia[] {
  return itens.filter(p => visivel(p, agora) && noFiltro(p, filtro, eu)).sort(comparar);
}

export const contarAbertas = (itens: Pendencia[]) => itens.filter(p => !p.concluido_em).length;

export const podePegar = (p: Pendencia, eu: Apelido) => !p.concluido_em && p.responsavel === outroSocio(eu);

export function rotuloDoPrazo(prazo: string, hoje: string): string {
  if (prazo === hoje) return 'Hoje';
  const [a, m, d] = hoje.split('-').map(Number);
  if (prazo === hojeLocal(new Date(a, m - 1, d + 1))) return 'Amanhã';
  const [ano, mes, dia] = prazo.split('-');
  const curta = ano === hoje.slice(0, 4) ? `${dia}/${mes}` : `${dia}/${mes}/${ano}`;
  return prazo < hoje ? `Atrasado · ${curta}` : curta;
}
