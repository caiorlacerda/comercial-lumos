/**
 * E-MAIL DO VISITANTE NA REVISÃO PÚBLICA (/revisao/:token).
 *
 * Quem se identifica informa nome E e-mail: o e-mail controla os acessos e começa uma base de contatos de clientes.
 * Regra única, pura e testável. O servidor (review_identify, migration 2026121904) aplica a MESMA regra;
 * se mudar uma, mude a outra.
 *
 * Regra (depois de trim + minúsculas):
 *  - até 254 caracteres, sem espaço, exatamente um "@";
 *  - parte local de 1 a 64 caracteres (letras, números e . ! # $ % & ' * + / = ? ^ _ ` { | } ~ -),
 *    sem começar nem terminar em ponto e sem pontos seguidos;
 *  - domínio com pelo menos um ponto, rótulos de 1 a 63 caracteres (letras, números e hífen, sem hífen nas pontas)
 *    e final (TLD) com 2 ou mais letras: "a@a.a" e "teste@teste" não passam.
 */

export const EMAIL_VISITANTE_MAX = 254;
export const MENSAGEM_EMAIL_INVALIDO = 'Informe um e-mail válido para continuar.';

const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const ROTULO = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
const TLD = /^([a-z]{2,}|xn--[a-z0-9-]{2,})$/;

/** Minúsculas, sem espaços nas pontas. */
export const normalizarEmailVisitante = (bruto: unknown): string =>
  typeof bruto === 'string' ? bruto.trim().toLowerCase() : '';

export type ResultadoEmailVisitante =
  | { ok: true; email: string }
  | { ok: false; email: string; mensagem: string };

export function validarEmailVisitante(bruto: unknown): ResultadoEmailVisitante {
  const email = normalizarEmailVisitante(bruto);
  const invalido = { ok: false as const, email, mensagem: MENSAGEM_EMAIL_INVALIDO };

  if (!email || email.length > EMAIL_VISITANTE_MAX || /\s/.test(email)) return invalido;
  const partes = email.split('@');
  if (partes.length !== 2) return invalido;
  const [local, dominio] = partes;
  if (local.length < 1 || local.length > 64 || !LOCAL.test(local)) return invalido;

  const rotulos = dominio.split('.');
  if (rotulos.length < 2) return invalido;
  if (!rotulos.every(r => r.length >= 1 && r.length <= 63 && ROTULO.test(r))) return invalido;
  if (!TLD.test(rotulos[rotulos.length - 1])) return invalido;

  return { ok: true, email };
}

export const emailVisitanteValido = (bruto: unknown): boolean => validarEmailVisitante(bruto).ok;
