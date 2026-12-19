/**
 * ONDE FICA O CARTÃO DO TOUR.
 *
 * Regra de ouro: o cartão NUNCA sai da tela, nem no celular com o alvo colado na borda.
 * Tenta embaixo do alvo, em cima, à direita, à esquerda; se nenhum lado cabe (alvo enorme,
 * como o player no desktop), fica por cima do alvo, encostado no rodapé da tela.
 * Sem alvo (não está visível), centraliza.
 */

export interface Retangulo { top: number; left: number; width: number; height: number }
export interface Tamanho { width: number; height: number }
export type Lado = 'abaixo' | 'acima' | 'direita' | 'esquerda' | 'sobre' | 'centro';
export interface PosicaoDoCartao { top: number; left: number; lado: Lado }

export const FOLGA_DO_TOUR = 12;

const entre = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

export function posicionarCartao(alvo: Retangulo | null, cartao: Tamanho, tela: Tamanho, folga = FOLGA_DO_TOUR): PosicaoDoCartao {
  const maxTop = tela.height - cartao.height - folga;
  const maxLeft = tela.width - cartao.width - folga;
  const centroDe = (valor: number, tamanho: number) => valor - tamanho / 2;

  if (!alvo) {
    return { top: entre(centroDe(tela.height / 2, cartao.height), folga, maxTop), left: entre(centroDe(tela.width / 2, cartao.width), folga, maxLeft), lado: 'centro' };
  }

  const alvoBottom = alvo.top + alvo.height;
  const alvoRight = alvo.left + alvo.width;
  const alinhadoNoX = entre(centroDe(alvo.left + alvo.width / 2, cartao.width), folga, maxLeft);
  const alinhadoNoY = entre(centroDe(alvo.top + alvo.height / 2, cartao.height), folga, maxTop);

  // Em todo caso o resultado é preso à tela: alvo parcialmente fora dela (rolagem em andamento) não arrasta o cartão junto.
  const preso = (top: number, left: number, lado: Lado): PosicaoDoCartao =>
    ({ top: entre(top, folga, maxTop), left: entre(left, folga, maxLeft), lado });

  if (tela.height - alvoBottom - folga * 2 >= cartao.height) return preso(alvoBottom + folga, alinhadoNoX, 'abaixo');
  if (alvo.top - folga * 2 >= cartao.height) return preso(alvo.top - cartao.height - folga, alinhadoNoX, 'acima');
  if (tela.width - alvoRight - folga * 2 >= cartao.width) return preso(alinhadoNoY, alvoRight + folga, 'direita');
  if (alvo.left - folga * 2 >= cartao.width) return preso(alinhadoNoY, alvo.left - cartao.width - folga, 'esquerda');
  return preso(maxTop, alinhadoNoX, 'sobre');
}

/** O alvo está desenhado de fato (não escondido por display:none nem com tamanho zero)? */
export const alvoVisivel = (r: Pick<Retangulo, 'width' | 'height'>): boolean => r.width > 0 && r.height > 0;
