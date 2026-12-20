/**
 * LOGIN DO PLUGIN (Premiere Pro / DaVinci Resolve): regras puras da tela /plugin/conectar.
 * Sem imports (o teste em Node carrega este arquivo direto). O servidor aplica as mesmas regras de código
 * (supabase/functions/_shared/pluginNle.mjs): aqui só serve para a tela conferir antes de chamar a função.
 */

const FORMATO_DO_CODIGO = /^LULU-[A-Z2-9]{4}$/;

/** "lulu-7k3p", " LULU7K3P " e "LULU-7K3P" viram "LULU-7K3P"; qualquer outra coisa, null. */
export function normalizarCodigoDoPlugin(valor: string | null | undefined): string | null {
  if (typeof valor !== 'string' || valor.length > 40) return null;
  const m = /^LULU-?([A-Z0-9]{4})$/.exec(valor.replace(/\s+/g, '').toUpperCase());
  if (!m) return null;
  const codigo = `LULU-${m[1]}`;
  return FORMATO_DO_CODIGO.test(codigo) ? codigo : null;
}

const CAMINHO_DO_PLUGIN = /^\/plugin\/conectar\?code=(LULU-[A-Z2-9]{4})$/i;

/**
 * Destino válido do login: exatamente /plugin/conectar?code=LULU-XXXX, sem nenhum outro parâmetro, caminho extra,
 * host ou texto codificado. É assim que o login nunca vira redirecionamento aberto.
 */
export const ehCaminhoDeConectarPlugin = (destino: string | null | undefined): boolean =>
  typeof destino === 'string' && destino.length <= 40 && CAMINHO_DO_PLUGIN.test(destino);

/** Página do guia e do download do plugin. Como destino do login, só vale exatamente "/plugin" (sem barra final, sem query). */
export const CAMINHO_DO_GUIA_DO_PLUGIN = '/plugin';
export const ehCaminhoDoGuiaDoPlugin = (destino: string | null | undefined): boolean => destino === CAMINHO_DO_GUIA_DO_PLUGIN;

/** O destino guardado sempre com o código em maiúsculas. */
export const caminhoDeConectarPlugin = (codigo: string) => `/plugin/conectar?code=${codigo.toUpperCase()}`;

/** Mensagem da tela para cada erro da função plugin-auth-authorize. */
export function mensagemDoErroDoPlugin(codigo: string | null | undefined): string {
  switch (codigo) {
    case 'codigo_invalido': return 'Código não encontrado. Gere um novo código no plugin.';
    case 'codigo_expirado': return 'Este código expirou. Gere um novo código no plugin.';
    case 'codigo_ja_usado': return 'Este código já foi usado. Gere um novo código no plugin.';
    case 'codigo_ja_autorizado': return 'Este código já foi autorizado por outra conta.';
    case 'nao_autenticado':
    case 'sem_permissao': return 'Sua conta não pode autorizar o plugin.';
    default: return 'Não foi possível autorizar agora. Tente de novo.';
  }
}
