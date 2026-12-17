/**
 * Tudo o que o portal do freela pede ao servidor passa por aqui: as funções freela_* do banco
 * e a assinatura de vídeo. Nada de leitura direta de tabela.
 */
import { supabase } from '@/lib/supabase';
import type { AnotacaoNova, DetalheDoProjeto, FlagsDoAcesso, ProjetoDoFreela, Revisao, TarefaParaEnvio } from './tipos';

async function chamar<T>(funcao: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(funcao, args);
  if (error) throw error;
  return data as T;
}

export const meusProjetos = () => chamar<ProjetoDoFreela[]>('freela_meus_projetos');

export const detalheDoProjeto = (projectId: string) =>
  chamar<DetalheDoProjeto>('freela_projeto_detalhe', { p_project_id: projectId });

/** As tarefas atribuídas a este freela no projeto e se cada uma aceita envio de vídeo agora. */
export const tarefasParaEnvio = (projectId: string) =>
  chamar<TarefaParaEnvio[]>('freela_tarefas_para_envio', { p_project_id: projectId });

/**
 * O acesso do freela logado ao PROJETO INTEIRO (sem tarefa), só para mostrar ou esconder o envio sem tarefa.
 * A RPC devolve uma lista (RETURNS TABLE): vazia quando não há acesso válido. Quem decide o envio é o servidor.
 */
export async function acessoAoProjetoInteiro(projectId: string): Promise<FlagsDoAcesso | null> {
  const r = await chamar<Partial<FlagsDoAcesso>[] | Partial<FlagsDoAcesso> | null>('freela_acesso_para', { p_project_id: projectId, p_task_id: null });
  const linha = Array.isArray(r) ? r[0] : r;
  return linha ? { ver_videos: linha.ver_videos === true, ver_tarefas: linha.ver_tarefas === true } : null;
}

/** Traduz o token de um link público de revisão na versão que o portal abre (só devolve ids). */
export const resolverLinkDeRevisao = (token: string, versao?: number | null) =>
  chamar<{ version_id: string; project_id: string }>('freela_resolver_link_revisao', { p_token: token, p_versao: versao ?? null });

/** Traduz o id de uma tarefa no projeto do portal onde ela aparece. */
export const resolverTarefa = (taskId: string) =>
  chamar<{ project_id: string }>('freela_resolver_tarefa', { p_task_id: taskId });

export const revisaoDoVideo = (versionId: string) =>
  chamar<Revisao>('freela_get_review', { p_version_id: versionId });

export const comentar = (versionId: string, timecodeMs: number, texto: string, anotacoes: AnotacaoNova[]) =>
  chamar<string>('freela_add_comment', {
    p_version_id: versionId, p_timecode_ms: timecodeMs, p_body: texto, p_annotations: anotacoes,
  });

export const marcarResolvido = (commentId: string, resolvido: boolean) =>
  chamar<void>('freela_marcar_resolvido', { p_comment_id: commentId, p_resolvido: resolvido });

/** Endereço temporário do arquivo: para tocar (6 h) ou para baixar (10 min, só com permissão). */
export async function assinarVideo(versionId: string, download = false): Promise<string> {
  const { data, error } = await supabase.functions.invoke('review-stream', {
    body: { action: 'freela_assinar', version_id: versionId, download },
  });
  if (error) {
    // O motivo ('sem_acesso', 'sem_permissao') vem no corpo da resposta, não na mensagem do erro.
    const resposta = (error as { context?: Response }).context;
    const corpo = await resposta?.json?.().catch(() => null);
    throw new Error(corpo?.error || error.message);
  }
  if (!data?.url) throw new Error('resposta sem endereço');
  return data.url as string;
}
