// Porta das rotas de DADOS do plugin (plugin-projects, plugin-video-comments, plugin-comment-resolve).
//
// O token do plugin é opaco (não é JWT): aqui ele vira SHA-256, procura-se a sessão em plugin_sessions e
// recarrega-se o cadastro em app_users. Nunca passa pelo supabase.auth nem pelo gateway (deploy com --no-verify-jwt).

import { sha256Hex, tokenDoCabecalho } from './pluginNle.mjs'

export type SessaoDoPlugin = {
  sessaoId: string
  appUserId: string
  /** Recalculado pelo papel ATUAL em app_users (se o papel mudou depois do login, vale o de agora). */
  tipo: 'equipe' | 'freela'
}

/**
 * Devolve a sessão, ou a resposta de erro pronta:
 *   401 { error: 'nao_autenticado' }  sem token
 *   401 { error: 'sessao_invalida' }  token desconhecido, revogado, vencido ou conta inativa/removida
 */
export async function exigirSessaoDoPlugin(
  req: Request,
  // deno-lint-ignore no-explicit-any
  db: any,
  cors: Record<string, string>,
): Promise<SessaoDoPlugin | Response> {
  const responder = (error: string, message: string) =>
    new Response(JSON.stringify({ error, message }), {
      status: 401,
      headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })

  const token = tokenDoCabecalho(req.headers.get('Authorization'))
  if (!token) return responder('nao_autenticado', 'Faça login para continuar.')

  const { data: sessao } = await db.from('plugin_sessions')
    .select('id, app_user_id, expires_at, revoked_at, last_used_at')
    .eq('token_hash', await sha256Hex(token))
    .maybeSingle()
  if (!sessao || sessao.revoked_at || new Date(sessao.expires_at).getTime() <= Date.now()) {
    return responder('sessao_invalida', 'Sessão do plugin inválida ou expirada. Conecte de novo.')
  }

  const { data: perfil } = await db.from('app_users')
    .select('id, role, status')
    .eq('id', sessao.app_user_id)
    .maybeSingle()
  if (!perfil || perfil.status !== 'ativo' || String(perfil.role) === 'revisor') {
    return responder('sessao_invalida', 'Sessão do plugin inválida ou expirada. Conecte de novo.')
  }

  // No máximo uma escrita por minuto, para não gravar a cada chamada. Falha aqui não derruba a requisição.
  const agora = Date.now()
  if (!sessao.last_used_at || agora - new Date(sessao.last_used_at).getTime() > 60_000) {
    await db.from('plugin_sessions').update({ last_used_at: new Date(agora).toISOString() }).eq('id', sessao.id)
  }

  return {
    sessaoId: sessao.id,
    appUserId: perfil.id,
    tipo: String(perfil.role) === 'freela' ? 'freela' : 'equipe',
  }
}

/**
 * O PostgREST devolve no máximo 1000 linhas por consulta: lê página a página (ordene por uma coluna estável na
 * consulta!) para não cortar projetos, versões ou comentários em silêncio.
 */
export async function lerPaginado<T>(
  // deno-lint-ignore no-explicit-any
  consulta: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: any }>,
  pagina = 1000,
): Promise<T[]> {
  const todas: T[] = []
  for (let de = 0; ; de += pagina) {
    const { data, error } = await consulta(de, de + pagina - 1)
    if (error) throw new Error(`consulta: ${error.code ?? 'erro'}`)
    todas.push(...(data ?? []))
    if (!data || data.length < pagina) return todas
  }
}
