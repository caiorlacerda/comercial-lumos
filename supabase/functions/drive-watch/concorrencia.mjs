// Roda `fn` sobre os itens com no máximo `limite` ao mesmo tempo. Cada item é independente: uma falha de um item NÃO
// derruba os outros (o erro vai para `onErro`, se houver) e a função só termina quando todos acabam.
// Usada na varredura do drive-watch (um projeto por vez demorava ~16 s; o cron espera 8 s).
export async function emConcorrencia(itens, limite, fn, onErro) {
  const fila = [...itens]
  const n = Math.max(1, Math.min(Number(limite) || 1, fila.length || 1))
  const trabalhador = async () => {
    for (let item = fila.shift(); item !== undefined; item = fila.shift()) {
      try { await fn(item) } catch (e) { onErro?.(e, item) }
    }
  }
  await Promise.all(Array.from({ length: n }, trabalhador))
}
