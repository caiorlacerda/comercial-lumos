/**
 * O link /revisao/<token> é o link ÚNICO do vídeo, para todo mundo. Regras PURAS (sem imports, para o teste
 * rodar no Node) de para onde cada pessoa vai:
 *   cliente / anônimo     → a página pública, como sempre
 *   freela logado         → /freela/revisao/<id> (decidido no servidor pelo resolvedor; ver RevisaoPublica)
 *   equipe interna logada → a revisão interna do vídeo (a tela do time), a não ser com ?cliente=1
 * O acesso em si NÃO é decidido aqui: a tela interna continua protegida por RLS e pelo PermissionGuard, e o
 * conteúdo público continua vindo das mesmas RPCs. Isto só escolhe o destino.
 */

/** `?cliente=1` pede a página pública mesmo para quem é da equipe ("Ver como o cliente"). */
export const ehModoCliente = (busca: string | null | undefined): boolean =>
  new URLSearchParams(String(busca ?? '')).get('cliente') === '1';

/** Caminho do link do cliente em modo "ver como o cliente" (não redireciona). */
export const caminhoComoCliente = (token: string): string => `/revisao/${encodeURIComponent(token)}?cliente=1`;

/** Revisão interna do vídeo: a aba Entregas do projeto, já com o player aberto (e na versão `versao`, se pedida). */
export function caminhoDaRevisaoInterna(a: { projectId: string; versionId: string; versao?: number | null }): string {
  const v = a.versao && a.versao > 0 ? `&rv=${Math.floor(a.versao)}` : '';
  return `/producao/projetos?projectId=${encodeURIComponent(a.projectId)}&review=${encodeURIComponent(a.versionId)}${v}`;
}

export type AberturaDoLink =
  | { tipo: 'esperar' }
  | { tipo: 'publica' }
  | { tipo: 'interna'; caminho: string };

/**
 * Decide o que a página /revisao/<token> mostra quando o vídeo já carregou.
 *  quem: 'pendente' (ainda olhando a sessão) | 'externo' (cliente, anônimo, ou sem cadastro ativo) | 'interno'
 *  perfilPronto / podeRevisar: o perfil do app já carregou, e ele tem a permissão da tela interna
 *  esperaAcabou: tempo máximo de espera esgotado → cai na página pública em vez de ficar girando
 */
export function aberturaDoLink(a: {
  modoCliente: boolean; quem: 'pendente' | 'externo' | 'interno'; perfilPronto: boolean; podeRevisar: boolean;
  esperaAcabou: boolean; projectId: string | null; versionId: string; versao?: number | null;
}): AberturaDoLink {
  if (a.modoCliente || a.quem === 'externo') return { tipo: 'publica' };
  if (a.quem === 'pendente') return a.esperaAcabou ? { tipo: 'publica' } : { tipo: 'esperar' };
  // interno: sem vídeo→projeto, ou sem permissão da tela interna, fica na pública (com a faixa de aviso de sempre).
  if (!a.projectId) return { tipo: 'publica' };
  if (!a.perfilPronto) return a.esperaAcabou ? { tipo: 'publica' } : { tipo: 'esperar' };
  if (!a.podeRevisar) return { tipo: 'publica' };
  return { tipo: 'interna', caminho: caminhoDaRevisaoInterna({ projectId: a.projectId, versionId: a.versionId, versao: a.versao }) };
}
