// Regras de paginação do PDF da proposta, conferidas sobre o texto de cada página (pdftotext).
const linhasUteis = pagina => pagina.split('\n').map(l => l.trim()).filter(Boolean);

const TITULOS_FINANCEIRO = ['PROPOSTA FINANCEIRA DETALHADA', 'DETAILED FINANCIAL PROPOSAL'];
const CABECALHO_TABELA = /^ITEM\s*\/\s*SERVI[CÇ]O|^ITEM\s*\/\s*SERVICE/i;
const TITULO_SECAO_ESCOPO = /^(\d+\.\s+\S|Condições$|ESCOPO E BRIEFING$|SCOPE & BRIEF$)/;
const TOTAL = /^(INVESTIMENTO TOTAL|TOTAL PROJECT INVESTMENT)/i;
const SUBTOTAL = /^(SUBTOTAL|SUBTOTAL)\s/i;
const GRUPOS = /^(EQUIPE|EQUIPAMENTOS|PRODUÇÃO|PÓS-PRODUÇÃO|CREW|EQUIPMENT|PRODUCTION|POST-PRODUCTION)$/i;
// Linha de item = termina em "<qtd> <unidade>" (ou em valores, na versão detalhada) e não é subtotal/total.
const LINHA_DE_ITEM = /\bItem (equipe|equipamentos|producao|edicao) \d+|^(Diretor|Assistente|Técnico|Produtor|Maquinista|Câmera|Kit|Tripé|Gravador|Monitor|Estabilizador|Produção executiva|Locação|Alimentação|Transporte|Figurino|Edição|Color|Motion|Mixagem|Finalização)/;

// Devolve a lista de problemas (vazia = tudo certo). `ultimaEhCondicoes`: a última página é a de Condições.
export function violacoes(paginas) {
  const erros = [];
  const n = paginas.length;
  paginas.forEach((pg, i) => {
    const num = i + 1;
    const ls = linhasUteis(pg);
    const ehCondicoes = num === n;
    if (!ehCondicoes) {
      // (a) nenhuma página termina num título solto (título da proposta, cabeçalho da tabela, título de categoria ou de seção)
      const ultima = ls[ls.length - 1] ?? '';
      if (TITULOS_FINANCEIRO.some(t => ultima.startsWith(t))) erros.push(`p${num}: termina só com o título da proposta financeira`);
      if (CABECALHO_TABELA.test(ultima)) erros.push(`p${num}: termina só com o cabeçalho da tabela`);
      if (GRUPOS.test(ultima)) erros.push(`p${num}: termina com título de categoria solto ("${ultima}")`);
      if (TITULO_SECAO_ESCOPO.test(ultima)) erros.push(`p${num}: termina com título de seção solto ("${ultima.slice(0, 30)}")`);
      // (b) nenhuma página (exceto a de Condições) fica quase vazia: menos de ~15% das linhas de uma página cheia
      // (a página que FECHA a tabela, com "Investimento total", pode ter só o resto da última categoria: a
      // página de Condições é obrigatoriamente separada, então esse resto não tem como ser evitado.)
      if (ls.length < 8 && !ls.some(l => TOTAL.test(l))) erros.push(`p${num}: quase vazia (${ls.length} linhas)`);
      // título da proposta ou cabeçalho no começo da página sem nenhuma linha de item/categoria depois
      const iTitulo = ls.findIndex(l => TITULOS_FINANCEIRO.some(t => l.startsWith(t)));
      if (iTitulo >= 0) {
        const depois = ls.slice(iTitulo + 1);
        if (!depois.some(l => GRUPOS.test(l))) erros.push(`p${num}: título da proposta sem nenhuma categoria depois`);
      }
    }
    // (c) "INVESTIMENTO TOTAL" nunca fica numa página sem linha de item
    if (ls.some(l => TOTAL.test(l))) {
      const temItem = ls.some(l => LINHA_DE_ITEM.test(l)) || ls.some(l => SUBTOTAL.test(l));
      if (!temItem) erros.push(`p${num}: "INVESTIMENTO TOTAL" sem nenhuma linha de item/subtotal`);
      if (!ls.some(l => SUBTOTAL.test(l))) erros.push(`p${num}: "INVESTIMENTO TOTAL" sem o subtotal da última categoria`);
    }
    // (d) subtotal nunca é a primeira linha da página (tem que vir com a última linha da categoria)
    const primeiraDoCorpo = ls.find(l => !/Lumos|CNPJ|R\. Jaceru|São Paulo|comercial@|\+55|www\./i.test(l));
    if (primeiraDoCorpo && SUBTOTAL.test(primeiraDoCorpo) && !ehCondicoes) erros.push(`p${num}: começa com um subtotal solto`);
  });
  return erros;
}

export const contarLinhas = pagina => linhasUteis(pagina).length;
export { linhasUteis };
