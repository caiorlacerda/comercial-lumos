// Quanto do vídeo a review-stream entrega por pedido. Sem Deno nem rede, para o teste rodar no Node.
//
// O navegador pede "do byte N até o fim" e abandona o pedido quando já tem o que precisa (ao abrir, ao avançar, ao
// fechar). Só que o arquivo inteiro continuava saindo pela cota de egress do Supabase: um vídeo de 200 MB aberto com
// três avanços gastava perto de 800 MB. Responder só um trecho é o que o HTTP prevê (206 com Content-Range): o player
// pede o próximo sozinho quando precisa, e o que foi abandonado custa no máximo um trecho.
//
// 24 MB são uns 10 segundos de um master a 20 Mbps: dá folga para o pedido seguinte, que leva cerca de 2 segundos.
export const TRECHO_BYTES = 24 * 1024 * 1024

/** Limita só o pedido aberto ("bytes=N-"). Qualquer outro formato passa como veio. */
export function limitarTrecho(range) {
  const m = /^bytes=(\d+)-$/.exec((range ?? '').trim())
  if (!m) return range ?? null
  const inicio = Number(m[1])
  return Number.isSafeInteger(inicio) ? `bytes=${inicio}-${inicio + TRECHO_BYTES - 1}` : range
}
