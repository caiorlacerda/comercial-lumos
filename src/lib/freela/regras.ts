/**
 * Regras do portal do freela que não dependem de tela nem de banco.
 * Só pode ter `import type` aqui: o teste em scripts/testes/freelaPortal.test.mjs carrega este
 * arquivo direto no Node.
 */
import type { AutorTipo, ComentarioDaRevisao, ProjetoDoFreela, TarefaDoFreela, VideoDoFreela } from './tipos';

export const SEM_ACESSO = 'Você não tem mais acesso a este conteúdo';

export function rotuloDoAutor(tipo: AutorTipo | string | null | undefined): string {
  if (tipo === 'cliente') return 'Cliente';
  if (tipo === 'freela') return 'Freela';
  return 'Equipe Lumos';
}

export type FiltroDeOrigem = 'todos' | AutorTipo;

/** Comentários visíveis com os filtros da tela, em ordem de timecode. */
export function filtrarComentarios(
  lista: ComentarioDaRevisao[],
  { origem, mostrarResolvidos }: { origem: FiltroDeOrigem; mostrarResolvidos: boolean },
): ComentarioDaRevisao[] {
  return lista
    .filter(c => (origem === 'todos' || (c.author_tipo ?? 'equipe') === origem) && (mostrarResolvidos || !c.resolved))
    .sort((a, b) => a.timecode_ms - b.timecode_ms || a.created_at.localeCompare(b.created_at));
}

/** O banco recusa com 'sem_acesso' ou 'sem_permissao' (acesso retirado, vencido ou login que não é de freela). */
export function ehSemAcesso(erro: unknown): boolean {
  const texto = (erro as { message?: string } | null)?.message ?? String(erro ?? '');
  return /sem_acesso|sem_permissao/.test(texto);
}

export function mensagemDeErro(erro: unknown, padrao = 'Não foi possível carregar. Tente de novo.'): string {
  if (ehSemAcesso(erro)) return SEM_ACESSO;
  const texto = (erro as { message?: string } | null)?.message;
  // Recusas do próprio banco ao comentar já vêm escritas em português.
  if (texto && /^(comentário|anotações)/.test(texto)) return texto.charAt(0).toUpperCase() + texto.slice(1) + '.';
  return padrao;
}

/** Só endereço http(s) vira link: o conteúdo vem do banco e não pode virar "javascript:". */
export function linkSeguro(url: string | null | undefined): string | null {
  const limpo = (url ?? '').trim();
  return /^https?:\/\//i.test(limpo) ? limpo : null;
}

export const rotuloDaVersao = (n: number) => `v${String(n).padStart(2, '0')}`;

const STATUS_DO_VIDEO: Record<string, string> = {
  EM_REVISAO_INTERNA: 'Revisão interna',
  ALTERACOES_INTERNAS: 'Alterações internas',
  EM_REVISAO_CLIENTE: 'Com o cliente',
  ALTERACOES_CLIENTE: 'Alterações do cliente',
  APROVADO: 'Aprovado',
};
export const rotuloDoStatusDoVideo = (s: string | null | undefined) => (s ? STATUS_DO_VIDEO[s] ?? s : '');

export const rotuloDoStatusDoProjeto = (s: string | null | undefined) =>
  s === 'concluido' ? 'Concluído' : s === 'ativo' ? 'Em andamento' : s ?? '';

/** O que está liberado no projeto, para os chips do cartão. */
export function liberadosNoProjeto(p: ProjetoDoFreela): string[] {
  return [
    p.ver_videos && 'Vídeos',
    p.ver_tarefas && 'Tarefas',
    p.ver_diarias && 'Diárias',
    p.ver_ordem_do_dia && 'Ordem do dia',
    p.ver_brutos && 'Brutos',
    p.pode_baixar && 'Download',
  ].filter((x): x is string => !!x);
}

export interface GrupoDeVideos {
  taskId: string | null;
  titulo: string;
  videos: VideoDoFreela[];
}

/** Vídeos agrupados pela tarefa; os sem tarefa (ou sem nome de tarefa liberado) vão para o fim. */
export function agruparVideosPorTarefa(videos: VideoDoFreela[], tarefas: TarefaDoFreela[] = []): GrupoDeVideos[] {
  const titulos = new Map(tarefas.map(t => [t.id, t.titulo]));
  const grupos = new Map<string, GrupoDeVideos>();
  for (const v of videos) {
    const titulo = v.task_id ? titulos.get(v.task_id) : undefined;
    const chave = titulo ? v.task_id! : '';
    const grupo = grupos.get(chave) ?? { taskId: titulo ? v.task_id : null, titulo: titulo ?? 'Outros vídeos', videos: [] };
    grupo.videos.push(v);
    grupos.set(chave, grupo);
  }
  return [...grupos.values()].sort((a, b) =>
    Number(!a.taskId) - Number(!b.taskId) || a.titulo.localeCompare(b.titulo, 'pt-BR'));
}

/** '2026-12-10' → '10/12/2026'. Sem passar por Date, para o fuso não trocar o dia. */
export function dataCurta(d: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** '14:00:00' → '14:00'. */
export const horaCurta = (h: string | null | undefined) => (h ? h.slice(0, 5) : '');
