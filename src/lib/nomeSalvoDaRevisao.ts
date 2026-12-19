import { nomeVisitanteValido } from './validarNomeVisitante.ts';

/**
 * O QUE O NAVEGADOR LEMBRA SOBRE QUEM É O VISITANTE DA REVISÃO.
 *
 * Três chaves no localStorage:
 *  - rev_nome            o nome da PESSOA, reaproveitado em vídeos futuros (o portal do cliente lê a mesma);
 *  - rev_name_<token>    o nome usado NESTE link;
 *  - rev_viewer_<token>  o registro de acesso (review_viewers.id) deste link.
 *
 * Antes da validação, quem tinha entrado como "A" ficava "A" para sempre. Ao abrir a
 * página, se qualquer nome lembrado for inválido, as três chaves são limpas e a pessoa
 * volta à tela de identificação.
 */

export const CHAVE_NOME_GLOBAL = 'rev_nome';
export const chaveNomeDoLink = (token: string) => `rev_name_${token}`;
export const chaveViewerDoLink = (token: string) => `rev_viewer_${token}`;

/** O que a revisão usa de Storage (o localStorage do navegador cumpre). */
export interface ArmazenamentoMinimo {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

export interface NomesSalvos {
  viewerId: string | null;
  /** Nome a exibir: o deste link, senão o da pessoa. */
  nome: string;
  /** Nome da pessoa, para preencher o campo e entrar sozinho. */
  nomeGlobal: string;
  /** true quando havia um nome inválido e as chaves foram limpas. */
  descartou: boolean;
}

const VAZIO: NomesSalvos = { viewerId: null, nome: '', nomeGlobal: '', descartou: false };

/** Lê o que está salvo e descarta (apaga) o que for nome inválido. Nunca lança. */
export function higienizarNomesSalvos(token: string, armazenamento: ArmazenamentoMinimo): NomesSalvos {
  try {
    const doLink = armazenamento.getItem(chaveNomeDoLink(token)) || '';
    const global = armazenamento.getItem(CHAVE_NOME_GLOBAL) || '';
    const invalido = (doLink !== '' && !nomeVisitanteValido(doLink)) || (global !== '' && !nomeVisitanteValido(global));
    if (invalido) {
      armazenamento.removeItem(CHAVE_NOME_GLOBAL);
      armazenamento.removeItem(chaveViewerDoLink(token));
      armazenamento.removeItem(chaveNomeDoLink(token));
      return { ...VAZIO, descartou: true };
    }
    return {
      viewerId: armazenamento.getItem(chaveViewerDoLink(token)),
      nome: doLink || global,
      nomeGlobal: global,
      descartou: false,
    };
  } catch {
    return VAZIO;   // aba privada do Safari etc.: sem memória, a página funciona igual
  }
}

/** Guarda a identificação feita agora (nome já validado). Falha de armazenamento é ignorada. */
export function gravarIdentificacao(token: string, viewerId: string, nome: string, armazenamento: ArmazenamentoMinimo): void {
  try {
    armazenamento.setItem(chaveViewerDoLink(token), viewerId);
    armazenamento.setItem(chaveNomeDoLink(token), nome);
    armazenamento.setItem(CHAVE_NOME_GLOBAL, nome);
  } catch { /* só não lembra */ }
}

/** "Trocar de nome": esquece a identificação deste link e o nome da pessoa. */
export function esquecerIdentificacao(token: string, armazenamento: ArmazenamentoMinimo): void {
  try {
    armazenamento.removeItem(CHAVE_NOME_GLOBAL);
    armazenamento.removeItem(chaveViewerDoLink(token));
    armazenamento.removeItem(chaveNomeDoLink(token));
  } catch { /* idem */ }
}

/** Nome lembrado que pode entrar sozinho (válido), ou ''. */
export function nomeParaEntrarSozinho(armazenamento: ArmazenamentoMinimo): string {
  try {
    const salvo = armazenamento.getItem(CHAVE_NOME_GLOBAL) || '';
    return nomeVisitanteValido(salvo) ? salvo : '';
  } catch { return ''; }
}
