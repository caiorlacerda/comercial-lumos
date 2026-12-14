// Formatação de EXIBIÇÃO padronizada, independente de como o dado foi digitado.
// Não altera o que está salvo no banco — só normaliza o que aparece na tela.

// Partículas que ficam em minúsculas (exceto na primeira palavra), mesmo vindas em CAIXA ALTA.
const LOWER = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'di', 'du']);
// Sufixos de empresa: "LTDA" vira "Ltda"; ME/EPP/MEI/SA continuam em maiúsculas.
const SUFIXO_TITULO = new Set(['ltda', 'eireli']);
const SUFIXO_MAIUSCULO = new Set(['me', 'epp', 'mei', 'sa']);

const LETRA_MAIUSCULA = /[A-ZÀ-ÖØ-Þ]/;
const LETRA_MINUSCULA = /[a-zß-öø-ÿ]/;
const VOGAL = /[AEIOUÀ-ÅÈ-ÏÒ-ÖÙ-Ý]/i;

// Nome em Caixa Alta/Título consistente: "joão DA silva" -> "João da Silva".
// Preserva siglas ("TP", "JBS", "MK" — maiúsculas sem vogal; e, quando o nome não
// está todo em maiúsculas, as de até 3 letras). Não mexe em números nem pontuação.
export function formatName(raw?: string | null): string {
  if (!raw) return '';
  const words = raw.trim().replace(/\s+/g, ' ').split(' ');
  if (words.length === 1 && words[0] === '') return '';
  const todoEmCaixaAlta = LETRA_MAIUSCULA.test(raw) && !LETRA_MINUSCULA.test(raw);
  return words
    .map((w, i) => {
      const lw = w.toLowerCase();
      // 1) partícula (antes da checagem de sigla: "DE" não é sigla)
      if (i > 0 && LOWER.has(lw)) return lw;
      // 2) sufixo de empresa
      const sufixo = lw.match(/^([a-zà-ÿ]+)([.,;]*)$/);
      if (i > 0 && sufixo) {
        if (SUFIXO_TITULO.has(sufixo[1])) return sufixo[1].charAt(0).toUpperCase() + sufixo[1].slice(1) + sufixo[2];
        if (SUFIXO_MAIUSCULO.has(sufixo[1]) && w === w.toUpperCase()) return w;
      }
      if (i > 0 && /^s\.a\.?$/i.test(w) && w === w.toUpperCase()) return w;
      // 3) sigla: maiúsculas sem vogal; ou até 3 letras quando o nome tem outras palavras em minúsculas
      const letras = w.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, '');
      const ehMaiuscula = letras.length > 0 && w === w.toUpperCase() && LETRA_MAIUSCULA.test(w);
      if (ehMaiuscula && !VOGAL.test(letras)) return w;
      if (ehMaiuscula && letras.length <= 3 && !todoEmCaixaAlta) return w;
      // 4) palavra comum: Primeira Maiúscula (palavra sem letras, como "59.393.283", fica igual)
      if (letras.length === 0) return w;
      return lw.charAt(0).toUpperCase() + lw.slice(1);
    })
    .join(' ');
}

// CPF (000.000.000-00) ou CNPJ (00.000.000/0000-00), detectado pela qtd de dígitos.
export function formatDoc(raw?: string | null): string {
  if (!raw) return '';
  const d = raw.replace(/\D/g, '');
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return raw.trim();
}

// Telefone BR: (11) 91234-5678 ou (11) 1234-5678. Ignora +55 e caracteres soltos.
export function formatPhone(raw?: string | null): string {
  if (!raw) return '';
  let d = raw.replace(/\D/g, '');
  if ((d.length === 13 || d.length === 12) && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return d.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
  if (d.length === 10) return d.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
  return raw.trim();
}
