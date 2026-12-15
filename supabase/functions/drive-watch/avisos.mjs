// Aviso de "pasta de revisão na lixeira" sem repetição. O scan roda a cada 3 minutos e antes gravava a MESMA linha de
// erro em toda rodada (480 por dia por projeto, 91% da tabela drive_sync_log). Agora grava no máximo uma por dia.
//
// `db` é o cliente do Supabase (injetado nos testes). Devolve true se gravou, false se já havia a mesma linha recente.

export const JANELA_AVISO_MS = 24 * 60 * 60 * 1000
export const ACAO_PASTA_LIXEIRA = 'pasta_revisao_lixeira'

export const ACAO_PASTA_INDETERMINADA = 'pasta_revisao_indeterminada'

/** Texto do aviso de erro passageiro. O motivo (ex.: "HTTP 403") é o código do Drive, curto e estável. */
export const detalheDaPastaIndeterminada = (pastaId, motivo) =>
  `Não consegui confirmar a pasta de revisão ${pastaId ?? '(sem ID salvo)'} (${motivo || 'motivo desconhecido'}): projeto pulado nesta rodada, tenta de novo na próxima`

export const detalheDaPastaNaLixeira = (pastaId) =>
  `Pasta de revisão ${pastaId} está na lixeira e não há substituta: uploads não serão registrados`

// `chave`: 'detalhe' (padrão) = mesmo projeto e mesmo texto, em qualquer `action`; 'acao' = mesmo projeto e mesma `action`,
// qualquer texto (o erro passageiro muda de motivo — 403, depois 500 — e continua sendo um aviso só por dia).
export async function logarUmaVezPorDia(db, { entityId, action, detail, chave = 'detalhe', agora = Date.now(), status = 'error', entityType = 'video' }) {
  const texto = String(detail).slice(0, 900)
  const desde = new Date(agora - JANELA_AVISO_MS).toISOString()
  try {
    // Mesmo projeto e mesmo texto nas últimas 24 h (qualquer `action`: as linhas antigas, gravadas como 'error', também contam).
    let q = db.from('drive_sync_log').select('id').eq('entity_id', entityId)
    q = chave === 'acao' ? q.eq('action', action) : q.eq('detail', texto)
    const { data, error } = await q.gte('created_at', desde).limit(1)
    if (!error && data?.length) return false
  } catch (_) { /* na dúvida, grava: esconder o problema é pior que repeti-lo */ }
  try { await db.from('drive_sync_log').insert([{ entity_type: entityType, entity_id: entityId, action, detail: texto, status }]) } catch (_) { /* log nunca derruba a varredura */ }
  return true
}
