// Regras PURAS da API do plugin de revisão (Premiere Pro / DaVinci Resolve): sem Deno, rede nem banco,
// para o teste rodar no Node. Quem usa: plugin-auth-start, plugin-auth-poll, plugin-auth-authorize,
// plugin-projects, plugin-video-comments e plugin-comment-resolve (e _shared/pluginSessao.ts).
//
// Contrato (nomes de campos e códigos de erro) é combinado com o plugin: não renomear.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const ehUuid = (valor) => typeof valor === 'string' && UUID.test(valor)

// ── Código de dispositivo ("LULU-XXXX") ─────────────────────────────────────────────────────────

/** Sem 0/O, 1/I: o código é lido de uma tela e digitado/conferido por gente. 32 símbolos: sem viés no sorteio por byte. */
export const ALFABETO_DO_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export const VALIDADE_DO_CODIGO_MS = 10 * 60 * 1000
export const VALIDADE_DA_SESSAO_MS = 30 * 24 * 60 * 60 * 1000
export const LIMITE_DE_CODIGOS_POR_IP = 20
export const JANELA_DO_LIMITE_MS = 10 * 60 * 1000
export const PREFIXO_DO_TOKEN = 'lulu_plg_'

const FORMATO_FINAL = /^LULU-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/

const bytesAleatorios = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))

export function gerarCodigo() {
  const bytes = bytesAleatorios(4)
  let s = ''
  for (const b of bytes) s += ALFABETO_DO_CODIGO[b % ALFABETO_DO_CODIGO.length]
  return `LULU-${s}`
}

/**
 * Aceita "lulu-7k3p", " LULU7K3P ", "LULU-7K3P" e devolve "LULU-7K3P". Qualquer outra coisa (ou caractere fora do
 * alfabeto) vira null, e quem chama trata como código inválido.
 */
export function normalizarCodigo(valor) {
  if (typeof valor !== 'string' || valor.length > 40) return null
  const limpo = valor.replace(/\s+/g, '').toUpperCase()
  const m = /^LULU-?([A-Z0-9]{4})$/.exec(limpo)
  if (!m) return null
  const codigo = `LULU-${m[1]}`
  return FORMATO_FINAL.test(codigo) ? codigo : null
}

// ── Segredo, token e hash ───────────────────────────────────────────────────────────────────────

export function base64url(bytes) {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** 32 bytes aleatórios em base64url (43 caracteres). */
export const gerarSegredo = () => base64url(bytesAleatorios(32))

/** Token opaco do plugin: não é um JWT e nunca vai para o Supabase Auth. */
export const gerarToken = () => PREFIXO_DO_TOKEN + base64url(bytesAleatorios(32))

/** SHA-256 em hexadecimal: é o que se guarda no banco (nunca o secret ou o token em claro). */
export async function sha256Hex(texto) {
  const dados = new TextEncoder().encode(String(texto))
  const h = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', dados))
  let s = ''
  for (const b of h) s += b.toString(16).padStart(2, '0')
  return s
}

/** Comparação que não para no primeiro byte diferente (para comparar hashes em JS). */
export function iguaisEmTempoConstante(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  let diff = a.length ^ b.length
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}

/** Pedaço do cabeçalho "Authorization: Bearer <token>"; vazio quando não há. */
export const tokenDoCabecalho = (cabecalho) => String(cabecalho ?? '').replace(/^Bearer\s+/i, '').trim()

export const limitarTexto = (valor, max) =>
  typeof valor === 'string' ? valor.trim().slice(0, max) || null : null

// ── Miniatura do Cloudflare Stream ──────────────────────────────────────────────────────────────

/**
 * Mesma regra de capaDoStream (src/lib/videoThumb.ts): só com stream_status = 'pronto' e hls no padrão
 * https://<host>/<uid>/manifest/...; devolve o prefixo "https://<host>/<uid>". O plugin acrescenta
 * "/thumbnails/thumbnail.jpg?time=<segundos>s&height=270".
 */
export function thumbnailBaseUrl(hls, status) {
  if (status !== 'pronto' || typeof hls !== 'string' || !hls) return null
  const m = /^(https:\/\/[^/]+\/[^/]+)\/manifest\//.exec(hls)
  return m ? m[1] : null
}

// ── Números e anotações ─────────────────────────────────────────────────────────────────────────

/** fps gravado: 0, nulo ou inválido = não medido → null. Vem como número ou como texto (numeric do Postgres). */
export function fpsOuNull(valor) {
  const n = typeof valor === 'string' ? Number(valor) : valor
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null
}

export function duracaoOuNull(valor) {
  const n = typeof valor === 'string' ? Number(valor) : valor
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && valor !== null && valor !== '' ? n : null
}

const numero01 = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * review_annotations → formato do plugin. A coluna é "type" ('draw'|'arrow'|'rect'|'image'); data é
 * { color, points: [{x, y}] } com x e y de 0 a 1 sobre o frame. 'image' nunca devolve o conteúdo da imagem.
 */
export function mapearAnotacao(linha) {
  const data = linha && typeof linha.data === 'object' && linha.data !== null ? linha.data : {}
  const tool = linha?.type
  const color = typeof data.color === 'string' && data.color ? data.color : null
  const pontos = tool === 'image' || !Array.isArray(data.points)
    ? []
    : data.points
      .filter(p => p && numero01(p.x) && numero01(p.y))
      .map(p => ({ x: p.x, y: p.y }))
  return { id: linha?.id ?? null, tool, color, points: pontos }
}

/** is_team = false é sempre 'cliente'; author_tipo nulo cai em equipe/cliente por is_team. */
export function tipoDoAutor(c) {
  if (c?.is_team === false) return 'cliente'
  if (c?.author_tipo === 'equipe' || c?.author_tipo === 'freela' || c?.author_tipo === 'cliente') return c.author_tipo
  return c?.is_team ? 'equipe' : 'cliente'
}

// ── Acesso do freela ────────────────────────────────────────────────────────────────────────────

/** ativo E (valido_ate nulo OU no futuro). */
export function acessoEstaValido(a, agora = new Date()) {
  if (!a || a.ativo !== true) return false
  if (a.valido_ate === null || a.valido_ate === undefined) return true
  const t = new Date(a.valido_ate).getTime()
  return Number.isFinite(t) && t > agora.getTime()
}

/**
 * Mesma regra de freela_acesso_para(p_project_id, p_task_id), mas pelo app_user_id (a função do banco usa auth.uid(),
 * que não existe aqui): junta (OR) a linha do projeto inteiro (task_id nulo) com a linha da tarefa do vídeo.
 * Com tarefa nula só vale o projeto inteiro. Sem nenhuma linha válida: null.
 * `acessos` = linhas de freela_acessos DESTE freela (project_id, task_id, ver_videos, ver_comentarios_cliente, ativo, valido_ate).
 */
export function acessoDoFreelaParaVideo(acessos, projectId, taskId, agora = new Date()) {
  let achou = false
  let ver_videos = false
  let ver_comentarios_cliente = false
  for (const a of acessos ?? []) {
    if (!acessoEstaValido(a, agora) || a.project_id !== projectId) continue
    if (a.task_id !== null && a.task_id !== undefined && a.task_id !== (taskId ?? null)) continue
    achou = true
    ver_videos = ver_videos || a.ver_videos === true
    ver_comentarios_cliente = ver_comentarios_cliente || a.ver_comentarios_cliente === true
  }
  return achou ? { ver_videos, ver_comentarios_cliente } : null
}

/**
 * Permissões sobre um vídeo (versão) para o plugin.
 *   equipe: vê tudo e resolve tudo;
 *   freela: precisa de ver_videos; vê comentário de cliente só com ver_comentarios_cliente; resolve o que vê
 *           (mesma regra de freela_marcar_resolvido).
 * Sem acesso: null (a Edge Function responde 404 sem_acesso).
 */
export function permissoesParaVideo(tipo, acessos, versao, agora = new Date()) {
  if (tipo === 'equipe') return { can_see_client_comments: true, can_resolve: true }
  const f = acessoDoFreelaParaVideo(acessos, versao?.project_id, versao?.task_id ?? null, agora)
  if (!f || !f.ver_videos) return null
  return { can_see_client_comments: f.ver_comentarios_cliente, can_resolve: true }
}

/** Freela sem ver_comentarios_cliente nunca enxerga comentário de cliente (is_team = false). */
export const comentarioVisivel = (c, permissoes) => permissoes.can_see_client_comments || c.is_team === true

/** O comentário pode ser resolvido por quem tem estas permissões? */
export const podeResolverComentario = (c, permissoes) => permissoes.can_resolve && comentarioVisivel(c, permissoes)

/** comment_count e unresolved_count de uma versão, já descontando o que o freela não pode ver. */
export function contarComentarios(comentarios, permissoes) {
  let total = 0
  let abertos = 0
  for (const c of comentarios ?? []) {
    if (!comentarioVisivel(c, permissoes)) continue
    total++
    if (c.resolved !== true) abertos++
  }
  return { comment_count: total, unresolved_count: abertos }
}

// ── Árvore projeto → vídeo → versões ────────────────────────────────────────────────────────────

const aTexto = (v) => String(v ?? '')
/** Sem acento e sem diferença de maiúscula, para a busca. */
export const semAcento = (v) => aTexto(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const porVersaoDesc = (a, b) =>
  (b.numero - a.numero) || aTexto(b.created_at).localeCompare(aTexto(a.created_at))

/**
 * Monta { projects: [...] } do contrato.
 *   projetos: [{ id, code, name, clients: { name } | null }]  (clients pode vir como lista de um item)
 *   versoes:  linhas de video_versions (id, project_id, group_id, versao, file_name, fps, duration_ms, stream_uid, created_at)
 *   contagens: { [version_id]: { comment_count, unresolved_count } }
 * Vídeo = COALESCE(group_id, id). Versões por versao DESC (depois created_at DESC); vídeos pelo created_at da versão
 * mais recente DESC; projetos por code DESC (sem code por último). Projeto sem versão não aparece.
 */
export function montarArvore({ projetos, versoes, contagens }) {
  const porProjeto = new Map()
  for (const v of versoes ?? []) {
    const lista = porProjeto.get(v.project_id) ?? []
    lista.push(v)
    porProjeto.set(v.project_id, lista)
  }

  const saida = []
  for (const p of projetos ?? []) {
    const doProjeto = porProjeto.get(p.id)
    if (!doProjeto?.length) continue

    const grupos = new Map()
    for (const v of doProjeto) {
      const chave = v.group_id ?? v.id
      const lista = grupos.get(chave) ?? []
      lista.push({
        id: v.id,
        numero: Number(v.versao),
        file_name: v.file_name ?? '',
        fps: fpsOuNull(v.fps),
        duration_ms: duracaoOuNull(v.duration_ms),
        stream_uid: v.stream_uid ?? null,
        created_at: v.created_at ?? null,
        comment_count: contagens?.[v.id]?.comment_count ?? 0,
        unresolved_count: contagens?.[v.id]?.unresolved_count ?? 0,
      })
      grupos.set(chave, lista)
    }

    const videos = [...grupos.entries()].map(([id, vs]) => {
      vs.sort(porVersaoDesc)
      return { id, titulo: vs[0].file_name, versoes: vs }
    })
    videos.sort((a, b) => aTexto(b.versoes[0].created_at).localeCompare(aTexto(a.versoes[0].created_at)))

    const cliente = Array.isArray(p.clients) ? p.clients[0] : p.clients
    saida.push({
      id: p.id,
      numero: p.code ?? null,
      nome: p.name ?? '',
      cliente_nome: cliente?.name ?? null,
      videos,
    })
  }

  saida.sort((a, b) => {
    if (a.numero === null && b.numero !== null) return 1
    if (b.numero === null && a.numero !== null) return -1
    return aTexto(b.numero).localeCompare(aTexto(a.numero), 'pt-BR', { numeric: true })
  })
  return { projects: saida }
}

/**
 * Busca (?q=): sem diferença de maiúscula/acento, em número, nome, cliente e file_name. Casou no projeto
 * (número/nome/cliente): fica o projeto inteiro. Casou só no nome do arquivo: ficam só os vídeos com versão que casou.
 */
export function filtrarPorBusca(arvore, q) {
  const termo = semAcento(typeof q === 'string' ? q.trim().slice(0, 100) : '')
  if (!termo) return arvore
  const projects = []
  for (const p of arvore.projects) {
    const noProjeto = [p.numero, p.nome, p.cliente_nome].some(t => semAcento(t).includes(termo))
    if (noProjeto) { projects.push(p); continue }
    const videos = p.videos.filter(v => v.versoes.some(x => semAcento(x.file_name).includes(termo)))
    if (videos.length) projects.push({ ...p, videos })
  }
  return { projects }
}

/** Preenche comment_count/unresolved_count de cada versão da árvore (contagens: { [version_id]: {...} }). */
export function aplicarContagens(arvore, contagens) {
  for (const p of arvore.projects) {
    for (const v of p.videos) {
      for (const x of v.versoes) {
        x.comment_count = contagens?.[x.id]?.comment_count ?? 0
        x.unresolved_count = contagens?.[x.id]?.unresolved_count ?? 0
      }
    }
  }
  return arvore
}

/** Quebra a lista em blocos (o filtro .in() do PostgREST vai na URL: lista grande estoura o limite). */
export function emBlocos(lista, tamanho = 100) {
  const saida = []
  for (let i = 0; i < lista.length; i += tamanho) saida.push(lista.slice(i, i + tamanho))
  return saida
}

// ── Vídeo e comentários (plugin-video-comments) ─────────────────────────────────────────────────

export function montarVersao(v) {
  return {
    id: v.id,
    numero: Number(v.versao),
    file_name: v.file_name ?? '',
    fps: fpsOuNull(v.fps),
    duration_ms: duracaoOuNull(v.duration_ms),
    stream_uid: v.stream_uid ?? null,
    thumbnail_base_url: thumbnailBaseUrl(v.stream_hls, v.stream_status),
  }
}

/**
 * Comentários no formato do plugin: só os visíveis, por timecode_ms e depois created_at; anotações de cada um
 * (já lidas e ordenadas por created_at) em `anotacoesPorComentario[comment_id]`.
 */
export function montarComentarios(comentarios, anotacoesPorComentario, permissoes) {
  return (comentarios ?? [])
    .filter(c => comentarioVisivel(c, permissoes))
    .sort((a, b) => (a.timecode_ms - b.timecode_ms) || aTexto(a.created_at).localeCompare(aTexto(b.created_at)))
    .map(c => ({
      id: c.id,
      timecode_ms: c.timecode_ms,
      author_name: c.author_name ?? '',
      author_tipo: tipoDoAutor(c),
      body: c.body ?? '',
      resolved: c.resolved === true,
      created_at: c.created_at,
      annotations: (anotacoesPorComentario?.[c.id] ?? []).map(mapearAnotacao),
    }))
}

// ── Corpo dos pedidos ───────────────────────────────────────────────────────────────────────────

/** Valida { comment_id: uuid, resolved: boolean }; null se inválido. */
export function lerPedidoDeResolver(corpo) {
  if (!corpo || typeof corpo !== 'object') return null
  if (!ehUuid(corpo.comment_id) || typeof corpo.resolved !== 'boolean') return null
  return { comment_id: corpo.comment_id, resolved: corpo.resolved }
}

/** Tradução do retorno de plugin_auth_autorizar em status HTTP. */
export const STATUS_DA_AUTORIZACAO = {
  codigo_invalido: 404,
  codigo_expirado: 410,
  codigo_ja_usado: 409,
  codigo_ja_autorizado: 409,
  sem_permissao: 403,
}

export const MENSAGENS_DE_ERRO = {
  pedido_invalido: 'Pedido inválido.',
  metodo_nao_permitido: 'Método não permitido.',
  nao_autenticado: 'Faça login para continuar.',
  sessao_invalida: 'Sessão do plugin inválida ou expirada. Conecte de novo.',
  sem_permissao: 'Sua conta não pode autorizar o plugin.',
  sem_acesso: 'Vídeo não encontrado ou sem acesso.',
  codigo_invalido: 'Código não encontrado.',
  codigo_expirado: 'Este código expirou.',
  codigo_ja_usado: 'Este código já foi usado.',
  codigo_ja_autorizado: 'Este código já foi autorizado por outra conta.',
  muitas_tentativas: 'Muitas tentativas. Aguarde alguns minutos.',
  erro_interno: 'Não foi possível concluir agora. Tente de novo.',
}
