// Resposta do cliente pelo link público /aprovar/:token. Tudo vai pelo token do link; o banco é
// quem garante que só proposta em negociação aceita resposta (2026122400).

export const MENSAGEM_PROPOSTA_INDISPONIVEL = 'Esta proposta não está mais disponível para aprovação.';

export function aceitaResposta(status: string | null | undefined): boolean {
  return status === 'em_negociacao';
}

type ErroRpc = { message: string; code?: string };

/** O pedaço do cliente Supabase usado aqui (os testes passam um de mentira). */
export interface BancoRpc {
  rpc(funcao: string, argumentos: Record<string, unknown>): PromiseLike<{ data: unknown; error: ErroRpc | null }>;
}

export function ehPropostaIndisponivel(erro: ErroRpc | null | undefined): boolean {
  return !!erro?.message?.includes('não está mais disponível para aprovação');
}

export type ResultadoDaResposta = 'aprovada' | 'recusada' | 'indisponivel';

/** Registra a resposta e, se for aprovação, aprova o orçamento. Erro inesperado é lançado. */
export async function responderProposta(
  db: BancoRpc,
  token: string,
  resposta: { aprovado: boolean; nome: string; observacoes: string },
): Promise<ResultadoDaResposta> {
  const registro = await db.rpc('insert_budget_approval_publico', {
    p_token: token,
    p_approved: resposta.aprovado,
    p_approver_name: resposta.nome.trim() || null,
    p_approver_notes: resposta.observacoes.trim() || null,
  });
  if (registro.error) {
    if (ehPropostaIndisponivel(registro.error)) return 'indisponivel';
    throw registro.error;
  }
  if (!resposta.aprovado) return 'recusada';

  const aprovacao = await db.rpc('aprovar_orcamento_publico', { p_token: token });
  if (aprovacao.error) {
    if (ehPropostaIndisponivel(aprovacao.error)) return 'indisponivel';
    throw aprovacao.error;
  }
  const retorno = aprovacao.data as { ok?: boolean; error?: string } | null;
  if (!retorno?.ok) throw new Error(retorno?.error || 'aprovacao_nao_concluida');
  return 'aprovada';
}
