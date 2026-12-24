// Arquivos de pastas privadas do Storage (notas fiscais e reembolsos): abrem só por URL assinada,
// gerada na hora. A URL assinada vence e nunca é gravada no banco; o que se grava é o caminho.
// Registros antigos guardam a URL pública inteira: o caminho é tirado dela.

export type PastaPrivada = 'notas-fiscais' | 'reembolsos';

export const VALIDADE_DA_URL_SEGUNDOS = 3600;

const EH_ENDERECO_WEB = /^https?:\/\//i;

/**
 * Caminho do arquivo dentro da pasta, a partir do que está gravado: o próprio caminho ou uma URL do
 * Storage (pública, assinada ou autenticada). Devolve null se for um endereço de outro lugar.
 */
export function caminhoNaPasta(valor: string | null | undefined, pasta: PastaPrivada): string | null {
  const texto = String(valor ?? '').trim();
  if (!texto) return null;
  if (!EH_ENDERECO_WEB.test(texto)) return texto.replace(/^\/+/, '') || null;

  let caminho: string;
  try { caminho = new URL(texto).pathname; } catch { return null; }
  const partes = caminho.match(/\/storage\/v1\/object\/(?:public\/|sign\/|authenticated\/)?([^/]+)\/(.+)$/);
  if (!partes || partes[1] !== pasta) return null;
  try { return decodeURIComponent(partes[2]); } catch { return partes[2]; }
}

/** O pedaço do cliente Supabase usado aqui (os testes passam um de mentira). */
export interface BancoStorage {
  storage: {
    from(pasta: string): {
      createSignedUrl(caminho: string, segundos: number): PromiseLike<{ data: { signedUrl: string } | null; error: unknown }>;
    };
  };
}

/**
 * Endereço para abrir o anexo agora. Arquivo da pasta privada: URL assinada de 1 hora. Endereço de
 * outro lugar (anexos antigos no Google Drive): o próprio endereço. Null quando não dá para abrir.
 */
export async function urlParaAbrir(db: BancoStorage, pasta: PastaPrivada, valor: string | null | undefined): Promise<string | null> {
  const caminho = caminhoNaPasta(valor, pasta);
  if (caminho === null) {
    const texto = String(valor ?? '').trim();
    return EH_ENDERECO_WEB.test(texto) ? texto : null;
  }
  try {
    const { data, error } = await db.storage.from(pasta).createSignedUrl(caminho, VALIDADE_DA_URL_SEGUNDOS);
    return error ? null : data?.signedUrl ?? null;
  } catch {
    return null;
  }
}

type JanelaDoNavegador = {
  open(url: string, alvo: string): { opener: unknown; close(): void; location: { replace(url: string): void } } | null;
  location: { assign(url: string): void };
};

/**
 * Abre o anexo em outra aba. A aba nasce já no clique (antes de pedir a URL), senão o navegador
 * bloqueia como pop-up. Devolve false quando não foi possível abrir.
 */
export async function abrirArquivoPrivado(
  db: BancoStorage,
  pasta: PastaPrivada,
  valor: string | null | undefined,
  janela: JanelaDoNavegador = window as unknown as JanelaDoNavegador,
): Promise<boolean> {
  const aba = janela.open('', '_blank');
  if (aba) aba.opener = null;
  const url = await urlParaAbrir(db, pasta, valor);
  if (!url) { aba?.close(); return false; }
  if (aba) aba.location.replace(url); else janela.location.assign(url);
  return true;
}

/** O que identifica o arquivo num anexo de reembolso: o caminho (novos) ou a URL (antigos). */
export function referenciaDoAnexo(anexo: { path?: unknown; url?: unknown } | null | undefined): string | null {
  for (const valor of [anexo?.path, anexo?.url]) {
    if (typeof valor === 'string' && valor.trim()) return valor;
  }
  return null;
}
