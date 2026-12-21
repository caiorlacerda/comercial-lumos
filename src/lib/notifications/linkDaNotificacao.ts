// Para onde o clique numa notificação leva. Quase sempre é o `link` gravado; a exceção é o aviso de
// autocadastro de fornecedor, que abre direto a aba "Para aprovar". As notificações antigas, já gravadas
// com o link da lista inteira, também são redirecionadas aqui (o banco não é alterado).

const LINK_ANTIGO = '/producao/fornecedores';
export const LINK_PARA_APROVAR = '/producao/fornecedores?tab=aprovar';

export function linkDaNotificacao(item: { event_type?: string | null; link?: string | null }): string | null {
  const link = item.link ?? null;
  if (item.event_type === 'fornecedor_autocadastro' && (!link || link === LINK_ANTIGO)) return LINK_PARA_APROVAR;
  return link;
}
