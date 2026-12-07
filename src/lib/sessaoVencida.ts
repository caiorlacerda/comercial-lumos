/**
 * Sessão vencida no meio do uso.
 *
 * Quando o token do login vence (ou a sessão foi derrubada), o banco responde 401 "JWT expired" e a tela
 * recebe um erro de leitura: a página abria vazia em vez de pedir o login. Aqui a camada de rede do
 * cliente do banco trata isso para TODAS as páginas de uma vez:
 *
 *  1. renova a sessão (uma só vez, mesmo com várias leituras falhando juntas) e refaz a leitura que falhou;
 *  2. se a sessão não tem mais volta, sai dela: o app já manda quem não está logado para /login (guardando
 *     a página, para voltar nela depois de entrar);
 *  3. sem internet (falha de rede ao renovar), não derruba ninguém.
 *
 * Só olha as chamadas de dados (/rest/v1/). As de login (/auth/v1/) não passam por aqui, para a renovação
 * nunca esperar por ela mesma.
 */

type Entrada = Parameters<typeof fetch>[0];
type Opcoes = Parameters<typeof fetch>[1];

export interface DependenciasDaSessao {
  fetch: typeof fetch;
  /** A chave pública do projeto: quem não está logado chama o banco com ela. */
  chaveAnonima: string;
  /** Renova a sessão e devolve o token novo. null = não deu (se a sessão morreu, quem renova já saiu dela). */
  renovar: () => Promise<string | null>;
  agora?: () => number;
}

/** Depois de uma renovação que falhou, não tenta de novo por este tempo (as leituras em voo não repetem a saída). */
const PAUSA_APOS_FALHA_MS = 10_000;

const CODIGOS_DE_TOKEN = ['PGRST301', 'PGRST303'];

const urlDe = (e: Entrada) => (typeof e === 'string' ? e : e instanceof URL ? e.href : e.url);

/** A resposta 401 é do token (vencido ou inválido), e não de uma permissão negada? */
export async function respostaDeTokenVencido(resp: Response): Promise<boolean> {
  if (resp.status !== 401) return false;
  try {
    const corpo = await resp.clone().json() as { code?: string; message?: string } | null;
    return CODIGOS_DE_TOKEN.includes(String(corpo?.code)) || /jwt/i.test(String(corpo?.message || ''));
  } catch {
    return false;
  }
}

export function criarFetchComSessao({ fetch: chamar, chaveAnonima, renovar, agora = Date.now }: DependenciasDaSessao): typeof fetch {
  let renovando: Promise<string | null> | null = null;
  let maisNovo: string | null = null;     // o último token que conseguimos renovar
  let falhouEm = -Infinity;

  const renovarUmaVez = () => {
    renovando ??= renovar()
      .catch(() => null)
      .then(t => { if (t) maisNovo = t; else falhouEm = agora(); return t; })
      .finally(() => { renovando = null; });
    return renovando;
  };

  return async (entrada, opcoes) => {
    const resp = await chamar(entrada, opcoes);
    if (resp.status !== 401 || !urlDe(entrada).includes('/rest/v1/')) return resp;

    const usado = new Headers(opcoes?.headers ?? (entrada instanceof Request ? entrada.headers : undefined))
      .get('Authorization')?.replace(/^Bearer\s+/i, '') ?? null;
    // Sem login (chave pública) ou outro tipo de 401: não é sessão vencida.
    if (!usado || usado === chaveAnonima || !(await respostaDeTokenVencido(resp))) return resp;
    if (agora() - falhouEm < PAUSA_APOS_FALHA_MS) return resp;

    // Uma leitura que saiu antes da renovação e voltou depois dela: já existe token novo, é só reenviar.
    const novo = maisNovo && maisNovo !== usado ? maisNovo : await renovarUmaVez();
    if (!novo || novo === usado) return resp;

    // Só refaz o que dá para refazer igual (a chamada falhou antes de ser executada, então não duplica nada).
    const corpoSimples = opcoes?.body == null || typeof opcoes.body === 'string';
    if ((typeof entrada !== 'string' && !(entrada instanceof URL)) || !corpoSimples) return resp;
    const cabecalhos = new Headers(opcoes?.headers);
    cabecalhos.set('Authorization', `Bearer ${novo}`);
    return chamar(entrada, { ...opcoes, headers: cabecalhos });
  };
}
