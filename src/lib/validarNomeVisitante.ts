/**
 * NOME DO VISITANTE NA REVISÃO PÚBLICA (/revisao/:token).
 *
 * A tela pedia "Seu nome" e só conferia se não estava vazio, então muita gente
 * digitava "A" para pular a etapa — e o navegador lembrava esse "A" para sempre.
 * Aqui mora a regra única, pura e testável. O servidor (review_identify, migration
 * 2026121903) aplica a MESMA regra essencial; se mudar uma, mude a outra.
 *
 * Regra:
 *  - espaços normalizados (trim + colapsar), no máximo 80 caracteres;
 *  - pelo menos uma palavra com 2 letras ou mais que não seja a mesma letra repetida
 *    ("aa", "xxx"): bloqueia "A", "\", "123", "...", "A B";
 *  - a entrada INTEIRA não pode ser um placeholder óbvio ("oi", "ok", "teste"…).
 *    "Caio Teste" e "Robô de Testes" passam: só bloqueia quando o placeholder é tudo.
 */

export const NOME_VISITANTE_MAX = 80;
export const MENSAGEM_NOME_INVALIDO =
  'Informe seu nome (pelo menos 2 letras) para identificar seus comentários.';

// Letras: latinas (com acentos e extensões) e as demais escritas. Mesma classe usada no SQL,
// para cliente e servidor concordarem. Fica de fora a pontuação geral e os símbolos (U+2000–U+2BFF).
const LETRA = 'A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u0370-\\u1FFF\\u2C00-\\uD7FF';
const NAO_LETRA = new RegExp(`[^${LETRA}]`, 'g');
const NAO_LETRA_NEM_ESPACO = new RegExp(`[^${LETRA} ]`, 'g');

// Chaves já sem acento, em minúsculas e sem pontuação ("Não!" vira "nao").
const PLACEHOLDERS = new Set([
  'oi', 'ola', 'ok', 'sim', 'nao', 'asdf', 'qwer', 'zxcv', 'abc', 'abcd',
  'cliente', 'anonimo', 'nome', 'usuario', 'ninguem', 'teste', 'test',
]);

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Tira espaços das pontas e colapsa os do meio. */
export function normalizarNomeVisitante(bruto: unknown): string {
  return typeof bruto === 'string' ? bruto.replace(/\s+/g, ' ').trim() : '';
}

/** Letras de uma palavra, sem acento e em minúsculas. */
const letrasDa = (palavra: string) => semAcento(palavra).toLowerCase().replace(NAO_LETRA, '');

const ehMesmaLetraRepetida = (letras: string) => letras.length > 0 && [...letras].every(c => c === letras[0]);

export type ResultadoNomeVisitante =
  | { ok: true; nome: string }
  | { ok: false; nome: string; mensagem: string };

export function validarNomeVisitante(bruto: unknown): ResultadoNomeVisitante {
  const nome = normalizarNomeVisitante(bruto);
  const invalido = { ok: false as const, nome, mensagem: MENSAGEM_NOME_INVALIDO };

  if (!nome || nome.length > NOME_VISITANTE_MAX) return invalido;

  const temPalavraBoa = nome.split(' ').some(p => {
    const letras = letrasDa(p);
    return letras.length >= 2 && !ehMesmaLetraRepetida(letras);
  });
  if (!temPalavraBoa) return invalido;

  const chave = semAcento(nome).toLowerCase().replace(NAO_LETRA_NEM_ESPACO, '').replace(/ +/g, ' ').trim();
  if (PLACEHOLDERS.has(chave)) return invalido;

  return { ok: true, nome };
}

export const nomeVisitanteValido = (bruto: unknown): boolean => validarNomeVisitante(bruto).ok;
