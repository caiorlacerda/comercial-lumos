/**
 * Data da diária (testada em scripts/testes/dataDaDiaria.test.mjs).
 *
 * O campo de data do navegador entrega valores enquanto o ano ainda está sendo digitado:
 * "2026" passa por 0002, 0020 e 0202. Se um dígito faltar, o ano fica assim e, sem esta
 * trava, era gravado. Não se "adivinha" o ano certo: só se recusa o que não pode ser.
 */

export const DATA_MINIMA = '2000-01-01';
export const DATA_MAXIMA = '2099-12-31';

/** Preenchida com um ano que não pode ser de uma gravação? Vazia não é problema ("data a definir"). */
export const anoDaDiariaInvalido = (data: string | null | undefined): boolean =>
  !!data && !(/^\d{4}-\d{2}-\d{2}$/.test(data) && data >= DATA_MINIMA && data <= DATA_MAXIMA);

export const avisoDoAno = (data: string) => `Confira o ano da data (ficou ${data.split('-')[0]}). Digite os quatro números, como 2026.`;
