// Porta das funções que são só da equipe interna da Lumos.
//
// O gateway do Supabase (verify-jwt) só garante que existe ALGUM login, e isso inclui o freela e o
// cliente que entra no portal por link no e-mail. Aqui conferimos o cadastro: passa quem está ativo
// em app_users e não é freela nem o bot (papel 'revisor', que só entra pela revisor-api).
//
// Exceção controlada: o FREELA pode enviar vídeo (exigirEquipeOuFreelaParaEnvio, usada só por drive-upload e
// review-scan). Dois casos:
//   - para a tarefa dele (exigirEquipeOuFreelaDaTarefa): a regra de quem pode enviar em qual tarefa é do banco
//     (freela_envio_permitido); aqui só se pergunta a ela;
//   - para o PROJETO INTEIRO, sem tarefa: quem tem acesso ao projeto inteiro (com vídeos e tarefas) envia sem escolher
//     tarefa; a regra é podeEnviarSemTarefa (envioFreela.mjs), aplicada aqui sobre o que o service role leu.

import { ehUuid, podeEnviarSemTarefa } from './envioFreela.mjs'

export type PerfilInterno = {
  id: string
  role: string
  status: string
  custom_permissions: Record<string, boolean> | null
}

/**
 * Devolve o perfil de quem chamou, ou a resposta de erro pronta:
 *   401 { error: 'nao_autenticado' }  sem login válido
 *   403 { error: 'sem_permissao' }    freela, bot, inativo ou sem cadastro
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
  if (!perfil || perfil.status !== 'ativo' || perfil.role === 'freela' || perfil.role === 'revisor') {
    return responder('sem_permissao', 403)
  }

  return perfil as PerfilInterno
}

export type QuemEnvia = {
  perfil: PerfilInterno & { full_name?: string | null; fornecedor_id?: string | null }
  ehFreela: boolean
  /** Para freela: o projeto da tarefa, lido do BANCO (nunca o que o navegador mandou). Para a equipe: null. */
  projectId: string | null
  tarefa: { id: string; titulo: string | null; project_id: string } | null
  /** Freela que enviou para o projeto inteiro, sem tarefa (projectId já validado; tarefa = null). */
  semTarefa?: boolean
}

/**
 * Equipe interna passa como em exigirEquipeInterna. Freela ativo só passa se o banco disser que ele pode
 * enviar vídeo NESTA tarefa (atribuída a ele, projeto ativo, acesso válido, tarefa não fechada).
 *   401 { error: 'nao_autenticado' }  sem login válido
 *   403 { error: 'sem_permissao' }    inativo, sem cadastro, freela sem task_id ou sem permissão na tarefa
 * Fecha por padrão: se a função do banco não existir (migration pendente) ou der erro, nega.
 */
export async function exigirEquipeOuFreelaDaTarefa(
  req: Request,
  // deno-lint-ignore no-explicit-any
  db: any,
  cors: Record<string, string>,
  taskId: string | null | undefined,
): Promise<QuemEnvia | Response> {
  const responder = (error: string, status: number) =>
    new Response(JSON.stringify({ error }), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!jwt) return responder('nao_autenticado', 401)

  const { data: auth, error: erroLogin } = await db.auth.getUser(jwt)
  if (erroLogin || !auth?.user) return responder('nao_autenticado', 401)

  const { data: perfil } = await db.from('app_users')
    .select('id, role, status, custom_permissions, full_name, fornecedor_id')
    .eq('auth_user_id', auth.user.id)
    .maybeSingle()
  if (!perfil || perfil.status !== 'ativo' || perfil.role === 'revisor') return responder('sem_permissao', 403)

  if (perfil.role !== 'freela') return { perfil, ehFreela: false, projectId: null, tarefa: null }

  if (!taskId || !ehUuid(taskId)) return responder('sem_permissao', 403)
  const { data: permitido, error: erroRegra } = await db.rpc('freela_envio_permitido', {
    p_auth_user_id: auth.user.id,
    p_task_id: taskId,
  })
  if (erroRegra) console.error('freela_envio_permitido falhou:', erroRegra.message)
  if (erroRegra || permitido !== true) return responder('sem_permissao', 403)

  const { data: tarefa } = await db.from('project_tasks').select('id, titulo, project_id').eq('id', taskId).maybeSingle()
  if (!tarefa) return responder('sem_permissao', 403)
  return { perfil, ehFreela: true, projectId: tarefa.project_id, tarefa }
}

/**
 * Porta do ENVIO de vídeo (drive-upload e review-scan).
 *   - com taskId: idêntica a exigirEquipeOuFreelaDaTarefa (sem fallback: freela que manda tarefa que não é dele
 *     toma 403 mesmo tendo acesso ao projeto inteiro);
 *   - sem taskId: equipe interna passa; freela só passa com projeto ativo e com pasta, e com acesso ao PROJETO
 *     INTEIRO (ativo, não vencido, vídeos e tarefas liberados). Qualquer erro de consulta nega.
 *   401 { error: 'nao_autenticado' }  sem login válido
 *   403 { error: 'sem_permissao' }    inativo, sem cadastro, ou freela sem permissão
 */
export async function exigirEquipeOuFreelaParaEnvio(
  req: Request,
  // deno-lint-ignore no-explicit-any
  db: any,
  cors: Record<string, string>,
  { taskId, projectId }: { taskId?: string | null; projectId?: string | null },
): Promise<QuemEnvia | Response> {
  if (taskId) return exigirEquipeOuFreelaDaTarefa(req, db, cors, taskId)

  const responder = (error: string, status: number) =>
    new Response(JSON.stringify({ error }), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!jwt) return responder('nao_autenticado', 401)

  const { data: auth, error: erroLogin } = await db.auth.getUser(jwt)
  if (erroLogin || !auth?.user) return responder('nao_autenticado', 401)

  const { data: perfil } = await db.from('app_users')
    .select('id, role, status, custom_permissions, full_name, fornecedor_id')
    .eq('auth_user_id', auth.user.id)
    .maybeSingle()
  if (!perfil || perfil.status !== 'ativo' || perfil.role === 'revisor') return responder('sem_permissao', 403)

  if (perfil.role !== 'freela') return { perfil, ehFreela: false, projectId: null, tarefa: null }

  if (!projectId || !ehUuid(projectId)) return responder('sem_permissao', 403)
  try {
    const { data: projeto, error: erroProjeto } = await db.from('projects')
      .select('status, drive_folder_id').eq('id', projectId).maybeSingle()
    if (erroProjeto) throw erroProjeto
    // Só a linha de PROJETO INTEIRO (task_id nulo): o acesso por tarefa não vale para enviar sem tarefa.
    const { data: acesso, error: erroAcesso } = await db.from('freela_acessos')
      .select('task_id, ativo, valido_ate, ver_videos, ver_tarefas')
      .eq('app_user_id', perfil.id).eq('project_id', projectId).is('task_id', null)
      .maybeSingle()
    if (erroAcesso) throw erroAcesso
    if (!podeEnviarSemTarefa({ perfil, projeto, acesso })) return responder('sem_permissao', 403)
  } catch (e) {
    console.error('envio sem tarefa: consulta falhou:', (e as { message?: string })?.message ?? e)
    return responder('sem_permissao', 403)
  }
  return { perfil, ehFreela: true, projectId, tarefa: null, semTarefa: true }
}
