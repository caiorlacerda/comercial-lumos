/**
 * Pendências Caio & Vini: as regras do quadro (colunas, ordem, filtros, o que muda ao mover).
 * Quem enxerga é decidido no banco (tabela socios_todo_acesso + RLS), não aqui.
 * Sem imports com "@/", para o teste em node rodar direto.
 */

export type Apelido = 'caio' | 'vini';
export type Responsavel = Apelido | 'ambos';
export type TipoPendencia = 'fazer' | 'discutir' | 'tirar_da_frente';
export type Prioridade = 'alta' | 'media' | 'baixa';

export interface Pendencia {
  id: string;
  titulo: string;
  responsavel: Responsavel;
  tipo: TipoPendencia;
  prioridade: Prioridade;
  prazo: string | null;          // AAAA-MM-DD
  concluido_em: string | null;
  concluido_por: string | null;
  pego_por: string | null;
  criado_por: string | null;
  created_at: string;
  updated_at: string;
}

export type CamposEditaveis = Pick<Pendencia, 'titulo' | 'responsavel' | 'prioridade' | 'tipo' | 'prazo'>;

/** O que toda pendência tem, dos sócios ou pessoal: as regras de dia, Arquivo, filtro e ordem só olham isto. */
export type PendenciaBase = Pick<Pendencia, 'id' | 'titulo' | 'tipo' | 'prioridade' | 'prazo' | 'concluido_em' | 'created_at'>;
/** "Minhas pendências": lista de uma pessoa só (sem responsável nem "pego por"). */
export type CamposPessoais = Pick<Pendencia, 'titulo' | 'prioridade' | 'tipo' | 'prazo'>;
export interface PendenciaPessoal extends PendenciaBase { dono_id: string; updated_at: string }

/** As colunas do quadro, na ordem em que aparecem. */
export const COLUNAS: Responsavel[] = ['caio', 'vini', 'ambos'];
export const PRIORIDADES: Prioridade[] = ['alta', 'media', 'baixa'];

export const NOME: Record<Responsavel, string> = { caio: 'Caio', vini: 'Vini', ambos: 'Ambos' };
export const ROTULO_TIPO: Record<TipoPendencia, string> = { fazer: 'Fazer', discutir: 'Discutir', tirar_da_frente: 'Tirar da frente' };
export const ROTULO_PRIORIDADE: Record<Prioridade, string> = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };

export interface Filtros {
  prioridades: Prioridade[];         // vazio = todas
  tipo: TipoPendencia | 'todos';
  soAtrasados: boolean;
}
export const SEM_FILTRO: Filtros = { prioridades: [], tipo: 'todos', soAtrasados: false };

const UM_DIA = 86_400_000;
/** Concluída/arquivada: apagada de vez 14 dias depois de CRIADA. Aberta nunca é apagada. */
export const DIAS_ATE_APAGAR = 14;
const FUSO = 'America/Sao_Paulo';

const doisDigitos = (n: number) => String(n).padStart(2, '0');

export function hojeLocal(agora: Date = new Date()): string {
  return `${agora.getFullYear()}-${doisDigitos(agora.getMonth() + 1)}-${doisDigitos(agora.getDate())}`;
}

const formatoDoDia = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });

/** O dia (AAAA-MM-DD) em que um instante cai no horário de São Paulo, qualquer que seja o fuso de quem olha. */
export const diaEmSaoPaulo = (instante: Date | string): string => formatoDoDia.format(new Date(instante));

/** O instante em que o dia de São Paulo de `agora` começou (o Brasil não tem horário de verão desde 2019: UTC-3 fixo). */
export const inicioDoDiaEmSaoPaulo = (agora: Date): Date => new Date(`${diaEmSaoPaulo(agora)}T00:00:00-03:00`);

export function urgencia(p: Pick<Pendencia, 'prazo' | 'concluido_em'>, hoje: string): 'atrasado' | 'hoje' | null {
  if (p.concluido_em || !p.prazo) return null;
  if (p.prazo < hoje) return 'atrasado';
  return p.prazo === hoje ? 'hoje' : null;
}

/** No quadro: tudo que está aberto e o que foi concluído HOJE (dia de São Paulo), riscado. Depois das 23:59 vai para o Arquivo. */
export function visivel(p: Pick<PendenciaBase, 'concluido_em'>, agora: Date): boolean {
  if (!p.concluido_em) return true;
  return diaEmSaoPaulo(p.concluido_em) === diaEmSaoPaulo(agora);
}

/** Já passou do prazo de vida (14 dias desde a criação)? Só vale para concluída. */
const passouDoPrazoDeVida = (p: Pick<PendenciaBase, 'created_at'>, agora: Date) =>
  agora.getTime() - new Date(p.created_at).getTime() >= DIAS_ATE_APAGAR * UM_DIA;

/** Concluída em um dia anterior ao de hoje: saiu do quadro e mora no Arquivo. */
const estaArquivada = (p: Pick<PendenciaBase, 'concluido_em'>, agora: Date) => !!p.concluido_em && diaEmSaoPaulo(p.concluido_em) < diaEmSaoPaulo(agora);

/** O que o Arquivo mostra: concluídas de dias anteriores que ainda não venceram, a concluída mais recente primeiro. */
export function arquivo<T extends Pick<PendenciaBase, 'id' | 'concluido_em' | 'created_at'>>(itens: T[], agora: Date = new Date()): T[] {
  return itens
    .filter(p => estaArquivada(p, agora) && !passouDoPrazoDeVida(p, agora))
    .sort((a, b) => (b.concluido_em || '').localeCompare(a.concluido_em || '') || a.id.localeCompare(b.id));
}

/** Arquivadas que já passaram dos 14 dias desde a criação: podem (e devem) ser apagadas. Nunca inclui item aberto nem concluído hoje. */
export const vencidasParaApagar = <T extends Pick<PendenciaBase, 'id' | 'concluido_em' | 'created_at'>>(itens: T[], agora: Date = new Date()): T[] =>
  itens.filter(p => estaArquivada(p, agora) && passouDoPrazoDeVida(p, agora));

/** Os cortes que a apagada manda ao banco, para ele conferir de novo (um item reaberto nesse meio-tempo não é apagado). */
export const cortesDaLimpeza = (agora: Date = new Date()) => ({
  criadasAntesDe: new Date(agora.getTime() - DIAS_ATE_APAGAR * UM_DIA).toISOString(),
  concluidasAntesDe: inicioDoDiaEmSaoPaulo(agora).toISOString(),
});

export function passaNosFiltros(p: Pick<Pendencia, 'prioridade' | 'tipo' | 'prazo' | 'concluido_em'>, f: Filtros, hoje: string): boolean {
  if (f.prioridades.length && !f.prioridades.includes(p.prioridade)) return false;
  if (f.tipo !== 'todos' && p.tipo !== f.tipo) return false;
  return !f.soAtrasados || urgencia(p, hoje) === 'atrasado';
}

/**
 * Abertas primeiro: atrasadas, depois por prioridade, depois por prazo (sem prazo por último) e, no
 * empate, na ordem em que entraram. Concluídas no fim, a mais recente primeiro.
 */
function comparar(a: PendenciaBase, b: PendenciaBase, hoje: string): number {
  if (!a.concluido_em !== !b.concluido_em) return a.concluido_em ? 1 : -1;
  if (a.concluido_em && b.concluido_em) return b.concluido_em.localeCompare(a.concluido_em);
  const atrasada = (p: PendenciaBase) => (urgencia(p, hoje) === 'atrasado' ? 0 : 1);
  return atrasada(a) - atrasada(b)
    || PRIORIDADES.indexOf(a.prioridade) - PRIORIDADES.indexOf(b.prioridade)
    || (a.prazo || '9999-99-99').localeCompare(b.prazo || '9999-99-99')
    || a.created_at.localeCompare(b.created_at)
    || a.id.localeCompare(b.id);
}

export function quadro(itens: Pendencia[], filtros: Filtros, agora: Date = new Date()): Record<Responsavel, Pendencia[]> {
  const hoje = hojeLocal(agora);
  const mostrados = itens
    .filter(p => visivel(p, agora) && passaNosFiltros(p, filtros, hoje))
    .sort((a, b) => comparar(a, b, hoje));
  const coluna = (r: Responsavel) => mostrados.filter(p => p.responsavel === r);
  return { caio: coluna('caio'), vini: coluna('vini'), ambos: coluna('ambos') };
}

export const contarAbertas = (itens: Pick<PendenciaBase, 'concluido_em'>[]) => itens.filter(p => !p.concluido_em).length;

/**
 * Levar um item para outra coluna troca o responsável. Para a própria coluna, fica registrado quem
 * pegou; para qualquer outra, o registro é limpo. Na mesma coluna não há o que gravar.
 */
export function camposAoMover(p: Pendencia, destino: Responsavel, eu: Apelido, meuId: string | null) {
  if (destino === p.responsavel) return null;
  return { responsavel: destino, pego_por: destino === eu ? meuId : null };
}

/** O que gravar ao salvar a edição: só o que a pessoa mudou em relação ao item como ela o abriu. */
export function camposAlterados(original: Pendencia, novo: CamposEditaveis, eu: Apelido, meuId: string | null): Partial<Pendencia> {
  const mudou: Partial<Pendencia> = {};
  const titulo = novo.titulo.trim();
  if (titulo && titulo !== original.titulo) mudou.titulo = titulo;
  if (novo.prioridade !== original.prioridade) mudou.prioridade = novo.prioridade;
  if (novo.tipo !== original.tipo) mudou.tipo = novo.tipo;
  if (novo.prazo !== original.prazo) mudou.prazo = novo.prazo;
  return { ...mudou, ...camposAoMover(original, novo.responsavel, eu, meuId) };
}

export function dataCurta(prazo: string, hoje: string): string {
  const [ano, mes, dia] = prazo.split('-');
  return ano === hoje.slice(0, 4) ? `${dia}/${mes}` : `${dia}/${mes}/${ano}`;
}

export function rotuloDoPrazo(prazo: string, hoje: string): string {
  if (prazo === hoje) return 'Hoje';
  const [a, m, d] = hoje.split('-').map(Number);
  if (prazo === hojeLocal(new Date(a, m - 1, d + 1))) return 'Amanhã';
  return prazo < hoje ? `Atrasado · ${dataCurta(prazo, hoje)}` : dataCurta(prazo, hoje);
}

// ── Minhas pendências (lista pessoal, uma pessoa só) ──────────────────

/** O dia de hoje no horário de São Paulo (AAAA-MM-DD): usado para "atrasado", "hoje" e "amanhã" na lista pessoal. */
export const hojeEmSaoPaulo = (agora: Date = new Date()): string => diaEmSaoPaulo(agora);

/** Lista pessoal na tela: abertas e concluídas de hoje, já filtradas e na mesma ordem do quadro dos sócios. */
export function listaPessoal<T extends PendenciaBase>(itens: T[], filtros: Filtros, agora: Date = new Date()): T[] {
  const hoje = hojeEmSaoPaulo(agora);
  return itens
    .filter(p => visivel(p, agora) && passaNosFiltros(p, filtros, hoje))
    .sort((a, b) => comparar(a, b, hoje));
}

/** O que gravar ao salvar a edição da lista pessoal: só o que a pessoa mudou. */
export function camposAlteradosPessoais(original: PendenciaBase, novo: CamposPessoais): Partial<PendenciaBase> {
  const mudou: Partial<PendenciaBase> = {};
  const titulo = novo.titulo.trim();
  if (titulo && titulo !== original.titulo) mudou.titulo = titulo;
  if (novo.prioridade !== original.prioridade) mudou.prioridade = novo.prioridade;
  if (novo.tipo !== original.tipo) mudou.tipo = novo.tipo;
  if (novo.prazo !== original.prazo) mudou.prazo = novo.prazo;
  return mudou;
}

/** A tabela ainda não existe no banco (migration não aplicada)? Aí a lista pessoal simplesmente não aparece. */
export const semTabelaDePendenciasPessoais = (erro: { message?: string | null; code?: string | null } | null | undefined) =>
  !!erro && (erro.code === '42P01' || erro.code === 'PGRST205' || /pendencias_pessoais/.test(String(erro.message || '')) && /does not exist|could not find|schema cache/i.test(String(erro.message || '')));

/**
 * O que a Home (e o número do menu) mostra: sócio (acesso === 'sim') só o quadro dos sócios; membro interno ativo que
 * NÃO é sócio (acesso === 'nao') a lista pessoal; enquanto a checagem de acesso não termina, nada (sem piscar a lista errada).
 */
export function pendenciasDaHome(acesso: 'verificando' | 'nao' | 'sim', statusDoUsuario: string | null | undefined): 'socios' | 'pessoais' | null {
  if (acesso === 'sim') return 'socios';
  if (acesso === 'nao' && statusDoUsuario === 'ativo') return 'pessoais';
  return null;
}
