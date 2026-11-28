// Nome da pasta de bruto de UMA diária, dentro da 01_Bruto do projeto. Usado pela edge function e pela
// tela (que mostra o nome antes de criar), para os dois nunca divergirem.
//
//   AAAA-MM-DD - Local - Nome da diária      (ex.: 2026-12-01 - Estúdio Central - Diária 2)
//
// A data vem primeiro para as pastas ficarem em ordem no Drive. Sem local, ou se o nome da diária já diz o
// local, ele não se repete. Nada em caixa alta: um trecho de várias palavras todo em maiúsculas vira só com a
// primeira maiúscula (siglas de uma palavra, como MASP, ficam como estão).

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function limpar(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\\/]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^[.\s-]+|[.\s-]+$/g, '')
}

function semGritar(s: string): string {
  const grito = s.includes(' ') && s !== s.toLowerCase() && s === s.toUpperCase()
  return grito ? s.charAt(0) + s.slice(1).toLowerCase() : s
}

export function nomeDaPastaDoBruto(d: { data?: string | null; nome?: string | null; local?: string | null }): string {
  const data = /^\d{4}-\d{2}-\d{2}$/.test(d.data ?? '') ? d.data! : 'Sem data'
  const nome = semGritar(limpar(d.nome ?? ''))
  const local = semGritar(limpar((d.local ?? '').slice(0, 60)))
  const partes = [data]
  if (local && !semAcento(nome).includes(semAcento(local))) partes.push(local)
  if (nome) partes.push(nome)
  return partes.join(' - ').slice(0, 150).trim()
}
