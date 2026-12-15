// Aviso de "pasta de revisão na lixeira" sem repetição. O scan roda a cada 3 minutos e antes gravava a MESMA linha de
// erro em toda rodada (480 por dia por projeto, 91% da tabela drive_sync_log). Agora grava no máximo uma por dia.
//
// `db` é o cliente do Supabase (injetado nos testes). Devolve true se gravou, false se já havia a mesma linha recente.

export const JANELA_AVISO_MS = 24 * 60 * 60 * 1000
export const ACAO_PASTA_LIXEIRA = 'pasta_revisao_lixeira'

export const detalheDaPastaNaLixeira = (pastaId) =>
  `Pasta de revisão ${pastaId} está na lixeira e não há substituta: uploads não serão registrados`

export async function logarUmaVezPorDia(db, { entityId, action, detail, agora = Date.now(), status = 'error', entityType = 'video' }) {
  const texto = String(detail).slice(0, 900)
  const desde = new Date(agora - JANELA_AVISO_MS).toISOString()
  try {
    // Mesmo projeto e mesmo texto nas últimas 24 h (qualquer `action`: as linhas antigas, gravadas como 'error', também contam).
    const { data, error } = await db.from('drive_sync_log').select('id')
      .eq('entity_id', entityId).eq('detail', texto).gte('created_at', desde).limit(1)
    if (!error && data?.length) return false
  } catch (_) { /* na dúvida, grava: esconder o problema é pior que repeti-lo */ }
  try { await db.from('drive_sync_log').insert([{ entity_type: entityType, entity_id: entityId, action, detail: texto, status }]) } catch (_) { /* log nunca derruba a varredura */ }
  return true
}
