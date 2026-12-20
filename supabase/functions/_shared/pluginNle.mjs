// Regras PURAS da API do plugin de revisão (Premiere Pro / DaVinci Resolve): sem Deno, rede nem banco,
// para o teste rodar no Node. Quem usa: plugin-auth-start, plugin-auth-poll, plugin-auth-authorize,
// plugin-projects, plugin-video-comments e plugin-comment-resolve (e _shared/pluginSessao.ts).
//
// Contrato (nomes de campos e códigos de erro) é combinado com o plugin: não renomear.
// V2 (respostas e envio de nova versão): plugin-comment-reply, plugin-video-upload-init e plugin-video-upload-complete.

import { LIMITE_DE_TAMANHO_BYTES, nomeSeguroDoArquivo } from './envioFreela.mjs'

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

/** Resposta (review_comment_replies) no formato do plugin e das telas do app. */
export function montarResposta(r) {
  return {
    id: r.id,
    author_name: r.author_name ?? '',
    author_tipo: tipoDoAutor(r),
    is_team: r.is_team === true,
    body: r.body ?? '',
    created_at: r.created_at ?? null,
  }
}

/** Respostas de um comentário, por created_at e depois id (estável quando o horário empata). */
export function montarRespostas(linhas) {
  return [...(linhas ?? [])]
    .sort((a, b) => aTexto(a.created_at).localeCompare(aTexto(b.created_at)) || aTexto(a.id).localeCompare(aTexto(b.id)))
    .map(montarResposta)
}

/**
 * Comentários no formato do plugin: só os visíveis, por timecode_ms e depois created_at; anotações de cada um
 * (já lidas e ordenadas por created_at) em `anotacoesPorComentario[comment_id]`.
 * `respostasPorComentario[comment_id]` = linhas de review_comment_replies (4º argumento, opcional): vira `replies`
 * (sempre uma lista; vazia quando não há). Resposta de comentário que não é visível nunca sai, porque o comentário
 * nem entra na lista.
 */
export function montarComentarios(comentarios, anotacoesPorComentario, permissoes, respostasPorComentario = {}) {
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
      replies: montarRespostas(respostasPorComentario?.[c.id]),
    }))
}

// ── Corpo dos pedidos ───────────────────────────────────────────────────────────────────────────

/** Valida { comment_id: uuid, resolved: boolean }; null se inválido. */
export function lerPedidoDeResolver(corpo) {
  if (!corpo || typeof corpo !== 'object') return null
  if (!ehUuid(corpo.comment_id) || typeof corpo.resolved !== 'boolean') return null
  return { comment_id: corpo.comment_id, resolved: corpo.resolved }
}

// ── V2: respostas a comentários ─────────────────────────────────────────────────────────────────

/** Mesmo limite dos comentários do app (review_comments / freela_add_comment) e da tabela review_comment_replies. */
export const LIMITE_DO_TEXTO = 5000
/** Nota que acompanha a nova versão enviada pelo plugin. */
export const LIMITE_DA_NOTA = 2000

const tamanhoEmCaracteres = (texto) => Array.from(texto).length

/** Valida { comment_id: uuid, body: 1..5000 caracteres depois do trim }; null se inválido. */
export function lerPedidoDeResposta(corpo) {
  if (!corpo || typeof corpo !== 'object') return null
  if (!ehUuid(corpo.comment_id) || typeof corpo.body !== 'string') return null
  const body = corpo.body.trim()
  const n = tamanhoEmCaracteres(body)
  if (n < 1 || n > LIMITE_DO_TEXTO) return null
  return { comment_id: corpo.comment_id, body }
}

/**
 * Pode responder: o comentário existe, o vídeo é acessível (permissoes != null) e o comentário é visível para quem
 * pergunta (freela sem ver_comentarios_cliente nunca responde comentário de cliente). Equipe responde tudo.
 */
export const podeResponderComentario = (comentario, permissoes) =>
  !!comentario && !!permissoes && comentarioVisivel(comentario, permissoes)

// ── V2: enviar nova versão pelo plugin ──────────────────────────────────────────────────────────

/** Só estes dois formatos (por extensão E por tipo): é o que o Premiere e o Resolve exportam para revisão. */
export const TIPOS_DE_VIDEO_DO_PLUGIN = { mp4: 'video/mp4', mov: 'video/quicktime' }

/** Estados que o plugin-video-upload-complete devolve em `status`. */
export const STATUS_DO_UPLOAD = { INCOMPLETO: 'incompleto', PROCESSANDO: 'processando', REGISTRADA: 'registrada' }

export const LIMITE_DE_UPLOADS_POR_HORA = 20
/** Folga para trás ao procurar o vídeo registrado pelo nome (relógio do banco x do Drive). */
export const FOLGA_DA_BUSCA_DO_UPLOAD_MS = 10 * 60 * 1000
/** Upload sem versão registrada há mais que isto não segura mais o nome (a sessão do Drive já venceu). */
export const VALIDADE_DO_UPLOAD_PENDENTE_MS = 24 * 60 * 60 * 1000

/** { video_version_id, file_name, mime_type, size_bytes } só com o formato certo; a regra do arquivo é validarArquivoDoUpload. */
export function lerPedidoDeUploadInit(corpo) {
  if (!corpo || typeof corpo !== 'object') return null
  if (!ehUuid(corpo.video_version_id)) return null
  if (typeof corpo.file_name !== 'string' || typeof corpo.mime_type !== 'string') return null
  if (typeof corpo.size_bytes !== 'number' || !Number.isFinite(corpo.size_bytes)) return null
  const nome = nomeSeguroDoArquivo(corpo.file_name)
  if (!nome) return null
  return {
    video_version_id: corpo.video_version_id,
    file_name: nome,
    mime_type: corpo.mime_type.trim().toLowerCase().slice(0, 100),
    size_bytes: corpo.size_bytes,
  }
}

/** Extensão (minúscula, sem ponto) de até 5 letras/números; '' quando não há. */
export const extensaoDoArquivo = (nome) => /\.([A-Za-z0-9]{1,5})$/.exec(String(nome ?? ''))?.[1]?.toLowerCase() ?? ''

/**
 * MP4 ou MOV (extensão E tipo), tamanho inteiro > 0 e até LIMITE_DE_TAMANHO_BYTES.
 *   { ok: false, status, error: 'arquivo_nao_e_video' | 'tamanho_invalido' | 'arquivo_grande_demais' }
 *   { ok: true, extensao: 'mp4'|'mov', mime }   (o tipo vem da extensão, nunca do que o plugin disse)
 */
export function validarArquivoDoUpload({ file_name, mime_type, size_bytes }) {
  const extensao = extensaoDoArquivo(file_name)
  const mimeOk = Object.values(TIPOS_DE_VIDEO_DO_PLUGIN).includes(String(mime_type ?? '').trim().toLowerCase())
  if (!Object.hasOwn(TIPOS_DE_VIDEO_DO_PLUGIN, extensao) || !mimeOk) {
    return { ok: false, status: 400, error: 'arquivo_nao_e_video' }
  }
  if (!Number.isSafeInteger(size_bytes) || size_bytes <= 0) return { ok: false, status: 400, error: 'tamanho_invalido' }
  if (size_bytes > LIMITE_DE_TAMANHO_BYTES) return { ok: false, status: 413, error: 'arquivo_grande_demais' }
  return { ok: true, extensao, mime: TIPOS_DE_VIDEO_DO_PLUGIN[extensao] }
}

/** { upload_id: uuid, nota: texto de até 2000 caracteres | null }; nota vazia vira null; tipo errado ou nota longa: null. */
export function lerPedidoDeUploadComplete(corpo) {
  if (!corpo || typeof corpo !== 'object' || !ehUuid(corpo.upload_id)) return null
  let nota = null
  if (corpo.nota !== undefined && corpo.nota !== null) {
    if (typeof corpo.nota !== 'string') return null
    const limpa = corpo.nota.trim()
    if (tamanhoEmCaracteres(limpa) > LIMITE_DA_NOTA) return null
    nota = limpa || null
  }
  return { upload_id: corpo.upload_id, nota }
}

/**
 * Quem pode enviar nova versão a partir de uma versão: a equipe sempre; o freela só se a versão tem tarefa E o banco
 * (freela_envio_permitido) diz que ele pode enviar nela. Versão inexistente: ninguém.
 */
export function podeEnviarVersao({ tipo, versao, freelaPermitido }) {
  if (!versao) return false
  if (tipo === 'equipe') return true
  if (tipo === 'freela') return !!versao.task_id && freelaPermitido === true
  return false
}

/** O upload é desta sessão do plugin? (outra sessão, mesmo da mesma pessoa, não o enxerga) */
export const podeSessaoUsarUpload = (upload, sessaoId) =>
  !!upload && typeof sessaoId === 'string' && sessaoId !== '' && upload.plugin_session_id === sessaoId

/** "Desde quando" procurar o vídeo registrado: o início do envio menos a folga. */
export const desdeDoUpload = (createdAt) => {
  const t = Date.parse(String(createdAt ?? ''))
  return new Date((Number.isFinite(t) ? t : Date.now()) - FOLGA_DA_BUSCA_DO_UPLOAD_MS).toISOString()
}

/**
 * Resposta do Google à consulta de status da sessão resumível (PUT sem corpo, com o cabeçalho Content-Range "bytes ASTERISCO/tamanho").
 *   200/201 → { tipo: 'completo' }   308 → { tipo: 'incompleto', received }
 *   404/410 → { tipo: 'encerrado' } (sessão vencida ou inexistente)   outro → { tipo: 'indisponivel' }
 */
export function interpretarConsultaDoUpload(status, cabecalhoRange) {
  if (status === 200 || status === 201) return { tipo: 'completo' }
  if (status === 308) {
    const m = /^bytes=0-(\d+)$/.exec(String(cabecalhoRange ?? '').trim())
    return { tipo: 'incompleto', received: m ? Number(m[1]) + 1 : 0 }
  }
  if (status === 404 || status === 410) return { tipo: 'encerrado' }
  return { tipo: 'indisponivel' }
}

/** Estado devolvido pelo complete: arquivo incompleto no Drive, completo mas sem registro ainda, ou registrado. */
export const estadoDoComplete = ({ completo, versao }) =>
  !completo ? STATUS_DO_UPLOAD.INCOMPLETO : versao ? STATUS_DO_UPLOAD.REGISTRADA : STATUS_DO_UPLOAD.PROCESSANDO

// ── V2: nome e grupo da próxima versão (espelham o gatilho autolink_video_to_task) ───────────────

// public.unaccent_safe: translate() só destes caracteres. Sem normalização Unicode, de propósito (o banco não faz).
const COM_ACENTO = 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ'
const SEM_ACENTO = 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'
const TABELA_SEM_ACENTO = new Map(Array.from(COM_ACENTO).map((c, i) => [c, SEM_ACENTO[i]]))

/** public.norm_label: sem acento (lista do banco), minúsculas, só [a-z0-9]. */
export function normLabel(texto) {
  return Array.from(String(texto ?? ''))
    .map(c => TABELA_SEM_ACENTO.get(c) ?? c)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

/** Nome sem extensão e sem sufixo de versão (_v01, -v2, " v03"…): as duas regexp_replace do gatilho. */
export const nomeBaseDaVersao = (nome) =>
  String(nome ?? '').replace(/\.[^.]+$/, '').replace(/[ _-]*v[0-9]+$/i, '')

/**
 * Próximo nome: "<base>_v<NN>.<ext>", NN = versaoMax + 1 com 2 dígitos (3 a partir de 100). A extensão é a do arquivo
 * ENVIADO (padrão: a do nome atual, ou mp4). Se o nome já existir (sem diferença de maiúscula), avança o número.
 * "Filme.mp4" (v1, sem sufixo) → "Filme_v02.mp4"; "Filme_v03.mp4" com versaoMax 3 → "Filme_v04.mp4".
 * null quando o nome-base fica vazio (ex.: "v02.mp4"): o gatilho não agruparia, então não dá para montar o nome.
 */
export function proximoNomeDeVersao(nomeAtual, versaoMax, nomesExistentes = [], extensao) {
  // 180 caracteres de base deixam espaço para "_vNNN.ext" dentro dos 200 do nomeSeguroDoArquivo (sem cortar o sufixo).
  const base = nomeBaseDaVersao(nomeAtual).trim().slice(0, 180).trim()
  if (!normLabel(base)) return null
  const ext = String(extensao ?? '').replace(/^\./, '').toLowerCase() || extensaoDoArquivo(nomeAtual) || 'mp4'
  const usados = new Set((nomesExistentes ?? []).map(n => String(n ?? '').toLowerCase()))
  let n = Math.max(0, Math.floor(Number(versaoMax) || 0)) + 1
  for (let tentativas = 0; tentativas < 10000; tentativas++, n++) {
    const nome = nomeSeguroDoArquivo(`${base}_v${String(n).padStart(2, '0')}.${ext}`)
    if (!usados.has(nome.toLowerCase())) return nome
  }
  return null
}

/**
 * Qual grupo e qual número o gatilho vai dar ao arquivo novo, e que nome ele deve ter.
 * O gatilho (BEFORE INSERT em video_versions) agrupa pelo NOME-BASE normalizado, no projeto todo: pega o vídeo de maior
 * `versao` com o mesmo nome-base e usa o grupo dele (COALESCE(group_id, id)); a versão nova é max(versao do grupo) + 1.
 * Em empate de `versao` entre grupos diferentes o banco escolhe um qualquer; aqui preferimos o grupo da versão de origem.
 *   versoesDoProjeto: [{ id, group_id, versao, file_name }] de TODAS as versões do projeto
 *   nomesPendentes:   nomes de envios abertos do plugin que ainda não viraram versão (evita dois nomes iguais)
 * → { ok: true, file_name_final, group_id, versao_max } | { ok: false, error: 'nome_base_invalido' }
 */
export function planejarProximaVersao({ nomeAtual, versaoAtualId, versoesDoProjeto, nomesPendentes = [], extensao }) {
  const chave = normLabel(nomeBaseDaVersao(nomeAtual))
  if (!chave) return { ok: false, error: 'nome_base_invalido' }

  const lista = versoesDoProjeto ?? []
  const grupoDe = (v) => v.group_id ?? v.id
  const doMesmoNome = lista.filter(v => normLabel(nomeBaseDaVersao(v.file_name)) === chave)

  let grupo = null
  if (doMesmoNome.length) {
    const maior = Math.max(...doMesmoNome.map(v => Number(v.versao) || 0))
    const empatadas = doMesmoNome.filter(v => (Number(v.versao) || 0) === maior)
    const origem = lista.find(v => v.id === versaoAtualId)
    const escolhida = (origem && empatadas.find(v => grupoDe(v) === grupoDe(origem))) ?? empatadas[0]
    grupo = grupoDe(escolhida)
  }

  const doGrupo = grupo ? lista.filter(v => grupoDe(v) === grupo) : []
  const versaoMax = doGrupo.reduce((m, v) => Math.max(m, Number(v.versao) || 0), 0)
  const nomes = [...doMesmoNome, ...doGrupo].map(v => v.file_name).concat(nomesPendentes ?? [])

  const file_name_final = proximoNomeDeVersao(nomeAtual, versaoMax, nomes, extensao)
  if (!file_name_final) return { ok: false, error: 'nome_base_invalido' }
  return { ok: true, file_name_final, group_id: grupo, versao_max: versaoMax }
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
  // V2 (respostas e envio de nova versão)
  sem_permissao_responder: 'Você não tem permissão para responder a este comentário.',
  sem_permissao_enviar: 'Você não tem permissão para enviar uma nova versão deste vídeo.',
  arquivo_nao_e_video: 'Envie um arquivo de vídeo MP4 ou MOV.',
  tamanho_invalido: 'Não foi possível ler o tamanho do arquivo.',
  arquivo_grande_demais: 'O arquivo passa do limite de 10 GB.',
  nome_base_invalido: 'Não foi possível montar o nome da nova versão a partir do nome do vídeo atual.',
  upload_invalido: 'Envio não encontrado ou já encerrado. Comece o envio de novo.',
  drive_indisponivel: 'O Google Drive não respondeu agora. Tente de novo em instantes.',
  sem_pasta_revisao: 'Este projeto ainda não tem pasta de revisão no Drive.',
  pasta_revisao_na_lixeira: 'A pasta de revisão deste projeto está na lixeira do Drive. Avise a equipe.',
  pasta_revisao_indeterminada: 'Não foi possível confirmar a pasta de revisão no Drive agora. Tente de novo em instantes.',
}
