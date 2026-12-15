/**
 * Regras do portal do freela que não dependem de tela nem de banco.
 * Só pode ter `import type` aqui: o teste em scripts/testes/freelaPortal.test.mjs carrega este
 * arquivo direto no Node.
 */
import type { AutorTipo, ComentarioDaRevisao, MotivoDeBloqueio, ProjetoDoFreela, TarefaDoFreela, TarefaParaEnvio, VideoDoFreela } from './tipos';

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

// ---------------------------------------------------------------------------------------------------
// Enviar vídeo pela tarefa. A regra DE VERDADE mora no banco (freela_envio_permitido); aqui só o que a
// tela precisa para mostrar ou esconder o botão e explicar o porquê. Se esta lista mudar, mude também
// freela_status_fecha_envio na migration (um teste compara as duas).
// ---------------------------------------------------------------------------------------------------
export const STATUS_QUE_BLOQUEIAM_ENVIO = ['concluido', 'entregue', 'revisao_cliente', 'aprov_interna'] as const;

export const MENSAGEM_TAREFA_FECHADA =
  'Esta tarefa está fechada ou com o cliente. Fale com a equipe da Lumos se precisar enviar mesmo assim.';
export const MENSAGEM_PROJETO_INATIVO = 'Este projeto não está ativo para novos envios.';
export const MENSAGEM_SEM_ACESSO_ENVIO = 'Seu acesso a esta tarefa não está liberado para envio. Fale com a equipe da Lumos.';
export const MENSAGEM_SEM_TAREFA_PARA_ENVIAR =
  'Você ainda não foi escalado para nenhuma tarefa deste projeto. Peça para a equipe da Lumos te atribuir à tarefa; quando isso acontecer, o botão de enviar vídeo aparece aqui.';

export const statusFechaEnvio = (status: string | null | undefined) =>
  (STATUS_QUE_BLOQUEIAM_ENVIO as readonly string[]).includes(status ?? '');

/** Mesmo critério do banco, em cima do que a tela já tem: tarefa dele, projeto ativo, acesso a vídeos e tarefa aberta. */
export function motivoDoBloqueio(
  tarefa: Pick<TarefaDoFreela, 'id' | 'status'>,
  { projeto, paraEnvio }: { projeto: Pick<ProjetoDoFreela, 'status' | 'ver_videos' | 'ver_tarefas'> | null; paraEnvio: TarefaParaEnvio[] },
): MotivoDeBloqueio | 'nao_atribuida' | null {
  const linha = paraEnvio.find(l => l.task_id === tarefa.id);
  if (!linha) return 'nao_atribuida';
  // O banco é quem manda: se ele já deu um motivo, vale o dele.
  if (linha.motivo_bloqueio) return linha.motivo_bloqueio;
  if (!projeto || !projeto.ver_videos || !projeto.ver_tarefas) return 'sem_acesso';
  if (projeto.status !== 'ativo') return 'projeto_inativo';
  if (statusFechaEnvio(tarefa.status)) return 'fechada';
  return null;
}

export const podeEnviarNaTarefa = (...args: Parameters<typeof motivoDoBloqueio>) => motivoDoBloqueio(...args) === null;

export function mensagemDoBloqueio(motivo: ReturnType<typeof motivoDoBloqueio>): string {
  if (motivo === 'fechada') return MENSAGEM_TAREFA_FECHADA;
  if (motivo === 'projeto_inativo') return MENSAGEM_PROJETO_INATIVO;
  if (motivo === 'sem_acesso') return MENSAGEM_SEM_ACESSO_ENVIO;
  return '';
}

/** As tarefas do detalhe que o banco diz serem deste freela, na ordem do banco (prazo, título). */
export function tarefasParaEntregar(tarefas: TarefaDoFreela[] | undefined, paraEnvio: TarefaParaEnvio[]): TarefaDoFreela[] {
  const porId = new Map((tarefas ?? []).map(t => [t.id, t]));
  return paraEnvio.map(l => porId.get(l.task_id)).filter((t): t is TarefaDoFreela => !!t);
}

export const ajudaDoEnvio = (tituloDaTarefa: string) =>
  `Envie o arquivo exportado (.mp4). Tarefa: ${tituloDaTarefa}. Use o padrão NN_Curso_H_V1.mp4; para uma nova versão do mesmo vídeo, mantenha o nome e só troque o V (V2, V3…). Tamanho máximo: 10 GB por arquivo. Não feche esta aba até chegar a 100%.`;
