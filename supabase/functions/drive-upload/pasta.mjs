// Resolve a pasta de revisão (01_Revisao) de um projeto SEM nunca devolver uma pasta na lixeira.
//
// Por quê: o Drive aceita upload pelo ID de uma pasta que está na lixeira. O arquivo sobe, a barra some, mas o
// scan (que só olha pastas vivas) nunca o registra e a entrega "some". Foi o que aconteceu no Continuada (#14).
//
// O campo `trashed` do Drive já vale também para pasta cujo PAI está na lixeira, então uma checagem só cobre os dois.
//
// Este arquivo é IDÊNTICO em supabase/functions/drive-upload/ e supabase/functions/drive-watch/ (cada função é
// publicada sozinha); o teste scripts/testes-drive/pasta-revisao.test.mjs confere que as duas cópias não divergem.
//
// `drive` é injetado (testável sem rede):
//   estaViva(id)        -> um de TRÊS estados (ESTADO_PASTA):
//                            'viva'          a pasta existe, é pasta e NÃO está na lixeira (nem por pai)
//                            'morta'         o Drive respondeu 404, ou trashed:true, ou o ID não é de pasta
//                            'indeterminada' qualquer outro erro (403, 429, 5xx, rede...): não dá para saber
//                         Só 'morta' autoriza procurar substituta e trocar a pasta. Em 'indeterminada' NADA é concluído:
//                         o resultado é { ok:false, codigo: ERRO_PASTA_INDETERMINADA, motivo } e quem chamou tenta de novo depois.
//                         `motivo` ("HTTP 403", "sem resposta (rede)") só vem quando o erro chegou aqui como exceção; quando é o
//                         estaViva que devolve 'indeterminada', quem o montou sabe o motivo (ver motivoDoErro).
//                         Qualquer outro valor (inclusive boolean) vale como 'indeterminada' (o caminho seguro).
//   achar(paiId, nome)  -> id da subpasta viva com esse nome, ou null. Se LANÇAR erro, o resultado também é indeterminado.
//
// classificarPasta(arquivo) e classificarStatus(status) são as regras puras para montar o estaViva em cima da API do Drive.

export const ERRO_PASTA_LIXEIRA = 'pasta_revisao_na_lixeira'
export const ERRO_SEM_PASTA = 'sem_pasta_revisao'
export const ERRO_PASTA_INDETERMINADA = 'pasta_revisao_indeterminada'

/** Motivo curto e ESTÁVEL de um erro do Drive (vai no aviso do log): "HTTP 403", ou "sem resposta (rede)" quando não há status. */
export const motivoDoErro = (e) => (e?.status ? `HTTP ${e.status}` : 'sem resposta (rede)')

export const ESTADO_PASTA = { VIVA: 'viva', MORTA: 'morta', INDETERMINADA: 'indeterminada' }
export const FOLDER_MIME = 'application/vnd.google-apps.folder'

/** Resposta 200 de files/<id>?fields=id,mimeType,trashed. Só afirma 'viva' ou 'morta' com certeza. */
export function classificarPasta(arquivo) {
  if (!arquivo || typeof arquivo !== 'object') return ESTADO_PASTA.INDETERMINADA
  if (arquivo.trashed === true) return ESTADO_PASTA.MORTA
  if (typeof arquivo.mimeType === 'string' && arquivo.mimeType !== FOLDER_MIME) return ESTADO_PASTA.MORTA
  if (arquivo.mimeType === FOLDER_MIME && arquivo.trashed === false) return ESTADO_PASTA.VIVA
  return ESTADO_PASTA.INDETERMINADA
}

/** Resposta de erro do Drive: só o 404 (não existe) é "morta". 403, 429, 5xx e rede (sem status) são indeterminados. */
export const classificarStatus = (status) => (status === 404 ? ESTADO_PASTA.MORTA : ESTADO_PASTA.INDETERMINADA)

/** Caminho da pasta de revisão dentro da pasta do projeto, por layout (v2 com o nome novo: só a primeira letra maiúscula). */
export const caminhoRevisao = (layout) => (layout === 'v2' ? ['03_Export', '01_Revisao'] : ['06_ENTREGA', '01_REVISAO'])

/**
 * Procura a subpasta pelo nome novo e, se não achar, pelo nome antigo em caixa alta (as pastas criadas antes de 16/11,
 * ex.: 03_EXPORT). Assim nada depende de o Drive diferenciar maiúsculas e minúsculas na busca.
 */
async function acharComVariantes(drive, paiId, nome) {
  for (const variante of new Set([nome, nome.toUpperCase()])) {
    const id = await drive.achar(paiId, variante)
    if (id) return id
  }
  return null
}

/** ID salvo no banco para a pasta de revisão (v2 guarda em drive_pastas.revisao). */
export const idSalvo = (proj) =>
  (proj?.drive_layout === 'v2' ? (proj?.drive_pastas?.revisao ?? proj?.drive_upload_folder_id) : proj?.drive_upload_folder_id) ?? null

/** O que gravar em `projects` quando a pasta muda (mantém os dois campos do v2 em sincronia). */
export function camposParaGravar(proj, folderId) {
  if (proj?.drive_layout === 'v2') {
    return { drive_upload_folder_id: folderId, drive_pastas: { ...(proj?.drive_pastas || {}), revisao: folderId } }
  }
  return { drive_upload_folder_id: folderId }
}

const indeterminada = (salvo, erro) => ({
  ok: false, codigo: ERRO_PASTA_INDETERMINADA, salvo: salvo ?? null, transitorio: true,
  // Só vem preenchido quando o erro chegou até aqui como exceção; quando é o estaViva que devolve 'indeterminada', quem
  // montou o estaViva sabe o motivo (o drive-watch guarda por ID de pasta).
  motivo: erro === undefined ? null : motivoDoErro(erro),
  mensagem: 'Não consegui confirmar a pasta de revisão no Drive agora (erro passageiro). Tente de novo em instantes.',
})

// Devolve { estado, erro }: o erro só existe se o estaViva lançou.
async function estadoDaPasta(drive, id) {
  try { return { estado: (await drive.estaViva(id)) ?? ESTADO_PASTA.INDETERMINADA } } catch (erro) { return { estado: ESTADO_PASTA.INDETERMINADA, erro: erro ?? new Error('erro') } }
}

export async function resolverPastaRevisao({ proj, drive }) {
  const salvo = idSalvo(proj)
  if (salvo) {
    const { estado, erro } = await estadoDaPasta(drive, salvo)
    if (estado === ESTADO_PASTA.VIVA) return { ok: true, folderId: salvo, mudou: false }
    // Só 'morta' continua (procura substituta). Qualquer dúvida para aqui, sem trocar nem concluir "lixeira".
    if (estado !== ESTADO_PASTA.MORTA) return indeterminada(salvo, erro)
  }

  // v2 sem nenhum ID salvo nunca procura por nome (decisão da migração v2). Com ID salvo que morreu, procura.
  const podeProcurar = proj?.drive_layout !== 'v2' || !!salvo
  let achada = null
  if (podeProcurar && proj?.drive_folder_id) {
    try {
      let atual = proj.drive_folder_id
      for (const nome of caminhoRevisao(proj.drive_layout)) {
        atual = await acharComVariantes(drive, atual, nome)
        if (!atual) break
      }
      achada = atual
    } catch (erro) { return indeterminada(salvo, erro ?? new Error('erro')) } // a busca falhou: não dá para dizer que não há substituta
  }
  if (achada) {
    return { ok: true, folderId: achada, mudou: true, trocouDe: salvo, gravar: camposParaGravar(proj, achada) }
  }
  if (salvo) {
    return {
      ok: false, codigo: ERRO_PASTA_LIXEIRA, salvo,
      mensagem: 'A pasta de revisão deste projeto está na lixeira do Drive e não há outra no lugar. Restaure a pasta no Drive (ou avise a equipe de tecnologia) e tente de novo. Nada foi enviado.',
    }
  }
  return { ok: false, codigo: ERRO_SEM_PASTA, salvo: null, mensagem: 'Projeto sem pasta de revisão (01_Revisao)' }
}
