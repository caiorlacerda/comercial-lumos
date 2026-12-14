// Gestão de acesso dos freelancers, usada pela EQUIPE (Equipe › Freelas e aba Equipe do projeto).
// O portal do freela não importa nada daqui: ele só fala com o banco pelas RPCs (src/lib/freela).
import { supabase } from '@/lib/supabase';
import { logAudit } from '@/hooks/useAuditLog';
import { formatName } from '@/lib/format';

/**
 * Quem pode criar (e reenviar) o LOGIN de um freela. Dar acesso a um projeto é liberado para toda a
 * equipe interna. Manter em sincronia com supabase/functions/_shared/papeis.ts.
 */
export const PAPEIS_QUE_CONVIDAM_FREELA = ['admin', 'producao'];
export const podeConvidarFreela = (role?: string | null) => !!role && PAPEIS_QUE_CONVIDAM_FREELA.includes(role);

export const FLAGS = [
  { chave: 'ver_videos', rotulo: 'Ver vídeos e revisões', padrao: true, soProjetoInteiro: false },
  { chave: 'ver_comentarios_cliente', rotulo: 'Ver comentários do cliente', padrao: false, soProjetoInteiro: false },
  { chave: 'ver_tarefas', rotulo: 'Ver tarefas e entregas', padrao: true, soProjetoInteiro: false },
  { chave: 'ver_diarias', rotulo: 'Ver diárias', padrao: false, soProjetoInteiro: true },
  { chave: 'ver_ordem_do_dia', rotulo: 'Ver ordem do dia', padrao: false, soProjetoInteiro: true },
  { chave: 'ver_brutos', rotulo: 'Ver brutos e arquivos', padrao: false, soProjetoInteiro: true },
  { chave: 'pode_baixar', rotulo: 'Baixar vídeos', padrao: false, soProjetoInteiro: false },
] as const;

export type FlagChave = (typeof FLAGS)[number]['chave'];
export const DICA_SO_PROJETO_INTEIRO = 'só vale para acesso ao projeto inteiro';

export interface FreelaAcesso extends Record<FlagChave, boolean> {
  id: string;
  app_user_id: string;
  project_id: string;
  task_id: string | null;
  valido_ate: string | null;
  ativo: boolean;
  project?: { name: string; code: string | null } | null;
  task?: { titulo: string } | null;
  freela?: { full_name: string; status: string } | null;
}

// `!app_user_id` porque a tabela tem dois vínculos com app_users (o freela e quem criou).
export const SELECT_ACESSO = '*, project:projects(name, code), task:project_tasks(titulo), freela:app_users!app_user_id(full_name, status)';

export const escopoDoAcesso = (a: FreelaAcesso) => (a.task_id ? `Tarefa: ${a.task?.titulo ?? 'sem título'}` : 'Projeto inteiro');

/** A data escolhida vale até o fim do dia, no horário de São Paulo. */
export const prazoParaBanco = (data: string) => (data ? `${data}T23:59:59-03:00` : null);
export const prazoParaCampo = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso)) : '';
export const prazoVencido = (iso: string | null) => !!iso && new Date(iso).getTime() <= Date.now();

/** `last_seen` nasce igual a `joined_at` (os dois no convite): enquanto forem iguais, a pessoa não entrou. */
export function ultimoAcesso(login: { joined_at: string | null; last_seen: string | null }): string {
  if (!login.last_seen || login.last_seen === login.joined_at) return 'Ainda não entrou';
  const quando = new Date(login.last_seen).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  return `Último acesso em ${quando}`;
}

export function mensagemDoAcesso(error: { code?: string; message: string }): string {
  if (error.code === '23505') return 'Já existe um acesso para esse projeto e escopo';
  if (error.code === '23514') return error.message;
  return `Não foi possível salvar o acesso: ${error.message}`;
}

/** Chama uma edge function e devolve a mensagem de erro (ou null se deu certo). */
async function chamar(funcao: string, body: Record<string, unknown>): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke(funcao, { body });
  if (error) {
    // Em erro HTTP a mensagem de verdade vem no corpo da resposta, não em error.message.
    try { const b = await (error as any).context?.json?.(); if (b?.error) return b.error as string; } catch { /* sem corpo */ }
    return error.message;
  }
  return data?.error ?? null;
}

export async function convidarFreela(f: { id: string; nome: string; email: string | null }): Promise<string | null> {
  const erro = await chamar('invite-user', { role: 'freela', fornecedor_id: f.id, email: f.email, full_name: formatName(f.nome) });
  // Sem notify(): freela não recebe notificação interna.
  if (!erro) logAudit('freela_convidado', `Convite de freela enviado para "${f.nome}"`, { fornecedor_id: f.id });
  return erro;
}

export const reenviarAcessoFreela = (appUserId: string) => chamar('resend-invite', { id: appUserId });
