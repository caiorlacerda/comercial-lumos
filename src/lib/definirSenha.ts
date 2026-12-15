/**
 * Convite e recuperação de senha: quem chega por um link do Supabase (type=invite ou type=recovery) tem de passar por
 * /definir-senha (ou /redefinir-senha) ANTES de qualquer redirecionamento por papel. Sem isso o freela convidado
 * entrava direto em /freela, sem nunca criar a senha, e depois não conseguia logar.
 *
 * Regras PURAS (sem imports, o teste carrega este arquivo direto no Node). O supabase-js limpa o hash da URL assim que
 * estabelece a sessão, então a decisão é guardada em sessionStorage (chave abaixo) logo na carga da página, e só
 * é apagada depois de a senha ser salva (ou quando o link se mostra inválido / a pessoa sai).
 */

export const CHAVE_PRECISA_DEFINIR_SENHA = 'lulu_precisa_definir_senha';
/** Passado esse tempo sem salvar a senha, a marca é ignorada (não prende o login normal da mesma aba). */
export const VALIDADE_DA_MARCA_MS = 60 * 60 * 1000;

export type TipoDeLink = 'invite' | 'recovery';

export const CAMINHO_DEFINIR_SENHA = '/definir-senha';
export const CAMINHO_REDEFINIR_SENHA = '/redefinir-senha';

/** `type=` do hash do link (`#access_token=…&type=invite`). Outros tipos (signup, magiclink…) não contam. */
export function tipoDoHash(hash: string | null | undefined): TipoDeLink | null {
  const bruto = String(hash ?? '').replace(/^#/, '');
  if (!bruto) return null;
  const tipo = new URLSearchParams(bruto).get('type');
  return tipo === 'invite' || tipo === 'recovery' ? tipo : null;
}

/** O que pede a definição de senha: o hash do link ou o evento PASSWORD_RECOVERY do supabase.auth. */
export function tipoPedido(a: { hash?: string | null; evento?: string | null }): TipoDeLink | null {
  return tipoDoHash(a.hash) ?? (a.evento === 'PASSWORD_RECOVERY' ? 'recovery' : null);
}

export const serializarMarca = (tipo: TipoDeLink, agora: number): string => JSON.stringify({ t: tipo, em: agora });

/** Lê a marca guardada; valor ruim ou vencido vale como "sem marca". */
export function lerMarca(valor: string | null | undefined, agora: number): TipoDeLink | null {
  if (!valor) return null;
  try {
    const m = JSON.parse(valor) as { t?: unknown; em?: unknown };
    if ((m.t !== 'invite' && m.t !== 'recovery') || typeof m.em !== 'number') return null;
    if (agora - m.em > VALIDADE_DA_MARCA_MS || m.em - agora > 5 * 60 * 1000) return null;
    return m.t;
  } catch { return null; }
}

/** Convite → /definir-senha. Recuperação → /redefinir-senha (a mesma tela, com o texto de "nova senha", sem o aviso de "entrou na Lumos"). */
export const caminhoDeSenha = (tipo: TipoDeLink): string => (tipo === 'invite' ? CAMINHO_DEFINIR_SENHA : CAMINHO_REDEFINIR_SENHA);

/**
 * Para onde mandar agora. Só com a sessão estabelecida e fora das telas de senha; vale ANTES de qualquer
 * redirecionamento por papel (freela → /freela, equipe → painel). Sem marca: null (o login normal não muda).
 */
export function redirecionamentoDeSenha(a: { marca: string | null | undefined; agora: number; temSessao: boolean; caminho: string }): string | null {
  if (!a.temSessao) return null;
  const tipo = lerMarca(a.marca, a.agora);
  if (!tipo) return null;
  if (a.caminho === CAMINHO_DEFINIR_SENHA || a.caminho === CAMINHO_REDEFINIR_SENHA) return null;
  return caminhoDeSenha(tipo);
}

/** Depois de salvar a senha: freela para o portal dele, o resto para a home. */
export const destinoAposDefinirSenha = (papel: string | null | undefined): string => (papel === 'freela' ? '/freela' : '/');

// ── sessionStorage (fino; a decisão fica nas funções acima) ─────────────────────────────────────────
type Armazem = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const armazem = (): Armazem | null => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; } };

export function guardarMarca(tipo: TipoDeLink, agora = Date.now(), onde: Armazem | null = armazem()): void {
  try { onde?.setItem(CHAVE_PRECISA_DEFINIR_SENHA, serializarMarca(tipo, agora)); } catch { /* sem storage: segue sem a marca */ }
}
export function marcaGuardada(onde: Armazem | null = armazem()): string | null {
  try { return onde?.getItem(CHAVE_PRECISA_DEFINIR_SENHA) ?? null; } catch { return null; }
}
export function limparMarca(onde: Armazem | null = armazem()): void {
  try { onde?.removeItem(CHAVE_PRECISA_DEFINIR_SENHA); } catch { /* idem */ }
}
