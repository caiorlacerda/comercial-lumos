// Porta das funções que são só da equipe interna da Lumos.
//
// O gateway do Supabase (verify-jwt) só garante que existe ALGUM login, e isso inclui o freela e o
// cliente que entra no portal por link no e-mail. Aqui conferimos o cadastro: passa quem está ativo
// em app_users e não é freela.

export type PerfilInterno = {
  id: string
  role: string
  status: string
  custom_permissions: Record<string, boolean> | null
}

/**
 * Devolve o perfil de quem chamou, ou a resposta de erro pronta:
 *   401 { error: 'nao_autenticado' }  sem login válido
 *   403 { error: 'sem_permissao' }    freela, inativo ou sem cadastro
 *
 * Uso:  const quem = await exigirEquipeInterna(req, db, CORS)
 *       if (quem instanceof Response) return quem
 *
 * `db` é o client service-role da própria função; `cors` são os cabeçalhos dela.
 */
export async function exigirEquipeInterna(
  req: Request,
  // deno-lint-ignore no-explicit-any
  db: any,
  cors: Record<string, string>,
): Promise<PerfilInterno | Response> {
  const responder = (error: string, status: number) =>
    new Response(JSON.stringify({ error }), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!jwt) return responder('nao_autenticado', 401)

  const { data: auth, error: erroLogin } = await db.auth.getUser(jwt)
  if (erroLogin || !auth?.user) return responder('nao_autenticado', 401)

  const { data: perfil } = await db.from('app_users')
    .select('id, role, status, custom_permissions')
    .eq('auth_user_id', auth.user.id)
    .maybeSingle()
  if (!perfil || perfil.status !== 'ativo' || perfil.role === 'freela') return responder('sem_permissao', 403)

  return perfil as PerfilInterno
}
