// Peças comuns da fluxo-api: validação do pedido, respostas e erros do banco. Sem dependências.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/

export class Recusa extends Error {
  constructor(erro, campo) { super(erro); this.erro = erro; this.campo = campo }
}
export const invalido = (campo) => { throw new Recusa('campo_invalido', campo) }

export const uuid = (c, campo) => (typeof c[campo] === 'string' && UUID.test(c[campo]) ? c[campo] : invalido(campo))
export const texto = (c, campo, max) => {
  const v = c[campo]
  return typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : invalido(campo)
}
export const data = (c, campo) => {
  const v = c[campo]
  if (typeof v !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(v)) return invalido(campo)
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : invalido(campo)
}
export const hora = (c, campo) => (typeof c[campo] === 'string' && HORA.test(c[campo]) ? c[campo] : invalido(campo))
export const umDe = (lista) => (c, campo) => (lista.includes(c[campo]) ? c[campo] : invalido(campo))
export const ate = (max) => (c, campo) => texto(c, campo, max)

export const dinheiro = (c, campo) => {
  const v = c[campo]
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 10_000_000 && Math.round(v * 100) / 100 === v ? v : invalido(campo)
}
export const simNao = (c, campo) => (typeof c[campo] === 'boolean' ? c[campo] : invalido(campo))
/** O que foi combinado, com quem e onde. Curto demais não explica nada. */
export const motivo = (c, campo) => {
  const v = texto(c, campo, 1000)
  return v.length >= 10 ? v : invalido(campo)
}
export const exigirMotivo = (dados) => { if (!dados.motivo) throw new Recusa('falta_motivo', 'motivo') }

/** Lê só os campos que vieram. Campo desconhecido é erro: o bot precisa saber que ele não teve efeito. */
export function opcionais(corpo, leitores) {
  const saida = {}
  for (const [campo, ler] of Object.entries(leitores)) if (corpo[campo] !== undefined) saida[campo] = ler(corpo, campo)
  return saida
}
export function soConhece(corpo, campos) {
  for (const k of Object.keys(corpo)) if (k !== 'acao' && !campos.includes(k)) throw new Recusa('campo_desconhecido', k)
}
export function lista(corpo, campo, leitores, obrigatorio) {
  const v = corpo[campo]
  if (!Array.isArray(v) || !v.length || v.length > 40) return invalido(campo)
  return v.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return invalido(campo)
    for (const k of Object.keys(item)) if (!leitores[k]) throw new Recusa('campo_desconhecido', `${campo}.${k}`)
    const lido = opcionais(item, leitores)
    if (!lido[obrigatorio]) return invalido(`${campo}.${obrigatorio}`)
    return lido
  })
}

export class ErroDoBanco extends Error {
  constructor(onde, causa) { super(`fluxo-api: erro no banco (${onde})`); this.onde = onde; this.codigo = causa?.code ?? '' }
}
export function conferido({ data: d, error }, onde) {
  if (error) throw new ErroDoBanco(onde, error)
  return d
}
export const r = (status, corpo) => ({ status, corpo })
export const erro = (status, codigo, extra = {}) => r(status, { error: codigo, ...extra })
