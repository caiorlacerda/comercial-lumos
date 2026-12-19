import { nomeVisitanteValido } from './validarNomeVisitante.ts';
import { emailVisitanteValido } from './validarEmailVisitante.ts';

/**
 * O QUE O NAVEGADOR LEMBRA SOBRE QUEM É O VISITANTE DA REVISÃO.
 *
 * Três chaves no localStorage:
 *  - rev_nome            o nome da PESSOA, reaproveitado em vídeos futuros (o portal do cliente lê a mesma);
 *  - rev_name_<token>    o nome usado NESTE link;
 *  - rev_viewer_<token>  o registro de acesso (review_viewers.id) deste link;
 *  - rev_email           o e-mail da PESSOA (como rev_nome; o portal do cliente grava a mesma chave) e
 *                        rev_email_<token> o usado NESTE link.
 *
 * Quem já tem nome válido salvo mas NÃO tem e-mail (entrou antes do campo existir) continua entrando direto: o e-mail
 * só é exigido quando a tela de identificação aparece.
 *
 * Antes da validação, quem tinha entrado como "A" ficava "A" para sempre. Ao abrir a
 * página, se qualquer nome lembrado for inválido, as três chaves são limpas e a pessoa
 * volta à tela de identificação.
 */

export const CHAVE_NOME_GLOBAL = 'rev_nome';
export const chaveNomeDoLink = (token: string) => `rev_name_${token}`;
export const chaveViewerDoLink = (token: string) => `rev_viewer_${token}`;
export const CHAVE_EMAIL_GLOBAL = 'rev_email';
export const chaveEmailDoLink = (token: string) => `rev_email_${token}`;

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
  /** E-mail válido lembrado (o deste link, senão o da pessoa), ou '' (legado sem e-mail ou e-mail lixo). */
  email: string;
  /** true quando havia um nome inválido e as chaves foram limpas. */
  descartou: boolean;
}

const VAZIO: NomesSalvos = { viewerId: null, nome: '', nomeGlobal: '', email: '', descartou: false };

/** Lê o que está salvo e descarta (apaga) o que for nome inválido. Nunca lança. */
export function higienizarNomesSalvos(token: string, armazenamento: ArmazenamentoMinimo): NomesSalvos {
  try {
    const doLink = armazenamento.getItem(chaveNomeDoLink(token)) || '';
    const global = armazenamento.getItem(CHAVE_NOME_GLOBAL) || '';
    const invalido = (doLink !== '' && !nomeVisitanteValido(doLink)) || (global !== '' && !nomeVisitanteValido(global));

    // E-mail lixo salvo NUNCA derruba o nome: quem tem nome bom segue entrando, só sem e-mail. O deste link (nosso) é
    // apagado; o global (rev_email) só é ignorado, porque o portal do cliente (Diárias) grava a mesma chave.
    let emailDoLink = armazenamento.getItem(chaveEmailDoLink(token)) || '';
    const emailGlobal = armazenamento.getItem(CHAVE_EMAIL_GLOBAL) || '';
    if (emailDoLink !== '' && !emailVisitanteValido(emailDoLink)) { armazenamento.removeItem(chaveEmailDoLink(token)); emailDoLink = ''; }
    const email = [emailDoLink, emailGlobal].find(e => e !== '' && emailVisitanteValido(e))?.trim().toLowerCase() ?? '';

    if (invalido) {
      armazenamento.removeItem(CHAVE_NOME_GLOBAL);
      armazenamento.removeItem(chaveViewerDoLink(token));
      armazenamento.removeItem(chaveNomeDoLink(token));
      // O e-mail bom fica para preencher o campo: a tela de identificação vai pedir nome e e-mail.
      return { ...VAZIO, email, descartou: true };
    }
    return {
      viewerId: armazenamento.getItem(chaveViewerDoLink(token)),
      nome: doLink || global,
      nomeGlobal: global,
      email,
      descartou: false,
    };
  } catch {
    return VAZIO;   // aba privada do Safari etc.: sem memória, a página funciona igual
  }
}

/** Guarda a identificação feita agora (nome já validado). Falha de armazenamento é ignorada. */
export function gravarIdentificacao(
  token: string, viewerId: string, nome: string, email: string | null, armazenamento: ArmazenamentoMinimo,
): void {
  try {
    armazenamento.setItem(chaveViewerDoLink(token), viewerId);
    armazenamento.setItem(chaveNomeDoLink(token), nome);
    armazenamento.setItem(CHAVE_NOME_GLOBAL, nome);
    if (email && emailVisitanteValido(email)) {
      armazenamento.setItem(chaveEmailDoLink(token), email);
      armazenamento.setItem(CHAVE_EMAIL_GLOBAL, email);
    }
  } catch { /* só não lembra */ }
}

/** "Trocar de nome": esquece a identificação deste link e o nome e o e-mail da pessoa. */
export function esquecerIdentificacao(token: string, armazenamento: ArmazenamentoMinimo): void {
  try {
    armazenamento.removeItem(CHAVE_NOME_GLOBAL);
    armazenamento.removeItem(chaveViewerDoLink(token));
    armazenamento.removeItem(chaveNomeDoLink(token));
    armazenamento.removeItem(CHAVE_EMAIL_GLOBAL);
    armazenamento.removeItem(chaveEmailDoLink(token));
  } catch { /* idem */ }
}

/** Nome lembrado que pode entrar sozinho (válido), ou ''. */
export function nomeParaEntrarSozinho(armazenamento: ArmazenamentoMinimo): string {
  try {
    const salvo = armazenamento.getItem(CHAVE_NOME_GLOBAL) || '';
    return nomeVisitanteValido(salvo) ? salvo : '';
  } catch { return ''; }
}

/** E-mail lembrado que pode acompanhar a entrada sozinha (válido), ou '' (legado sem e-mail: entra com e-mail nulo). */
export function emailParaEntrarSozinho(token: string, armazenamento: ArmazenamentoMinimo): string {
  try {
    const salvo = armazenamento.getItem(chaveEmailDoLink(token)) || armazenamento.getItem(CHAVE_EMAIL_GLOBAL) || '';
    return emailVisitanteValido(salvo) ? salvo.trim().toLowerCase() : '';
  } catch { return ''; }
}
