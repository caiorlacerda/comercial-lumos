// Paginação do PDF da proposta (BudgetPDF). Rodar: node --test scripts/testes/budgetPdfLayout.test.mjs
// Renderiza o componente de verdade (@react-pdf/renderer em Node) com dados FICTÍCIOS e confere, lendo o texto
// de cada página com `pdftotext`, que não sobram títulos soltos nem páginas quase vazias.
// Precisa de: `pdftotext`/`pdfinfo` (poppler) e de rede para baixar as fontes do PDF (CDN) — sem isso, pula.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarBudgetPDF, renderizar, temPdftotext } from './auxiliares/renderBudgetPdf.mjs';
import { fixtures, itensLongos, itensReferencia } from './auxiliares/fixturesBudgetPdf.mjs';
import { violacoes, linhasUteis } from './auxiliares/regrasDeLayout.mjs';

const fontesNoAr = async () => {
  try {
    const r = await fetch('https://cdn.jsdelivr.net/fontsource/fonts/poppins@latest/latin-400-normal.ttf', { method: 'HEAD', signal: AbortSignal.timeout(8000) });
    return r.ok;
  } catch { return false; }
};
const motivoParaPular = !temPdftotext() ? 'pdftotext/pdfinfo (poppler) não instalado' : !(await fontesNoAr()) ? 'sem rede para baixar as fontes do PDF' : false;
const opts = { skip: motivoParaPular };

// BUDGET_PDF_COMPONENTE: caminho de outra versão do componente (para comparar antes/depois).
const ctx = motivoParaPular ? null : await carregarBudgetPDF(process.env.BUDGET_PDF_COMPONENTE || undefined);
const F = fixtures();
const juntar = paginas => paginas.join('\n');
const contar = (texto, re) => (texto.match(re) ?? []).length;

// ---------------------------------------------------------------------------------------------
// O detector das regras: confere que ele reclama dos defeitos que a correção elimina.
// ---------------------------------------------------------------------------------------------
test('o detector reclama de título solto, página quase vazia e total sozinho (e aceita o layout bom)', () => {
  const corpo = n => Array.from({ length: n }, (_, i) => `Item equipe ${i} Descrição fictícia 1 diária`).join('\n');
  const bom = [
    `ESCOPO E BRIEFING\n${corpo(20)}`,
    `PROPOSTA FINANCEIRA DETALHADA\nITEM / SERVIÇO DESCRIÇÃO QTD UNID.\nEQUIPE\n${corpo(10)}\nSUBTOTAL EQUIPE R$ 1,00\nINVESTIMENTO TOTAL DO PROJETO R$ 2,00`,
    'CONDIÇÕES GERAIS\nTermo de aceite',
  ];
  assert.deepEqual(violacoes(bom), []);
  // o bug: página só com "7. Veiculação" e "Condições" + título e cabeçalho da tabela sozinhos
  const ruim = [
    `ESCOPO E BRIEFING\n${corpo(20)}`,
    '7. Veiculação\nCondições\nTexto curto',
    'PROPOSTA FINANCEIRA DETALHADA\nITEM / SERVIÇO DESCRIÇÃO QTD UNID.',
    `EQUIPE\n${corpo(10)}\nSUBTOTAL EQUIPE R$ 1,00\nINVESTIMENTO TOTAL DO PROJETO R$ 2,00`,
    'CONDIÇÕES GERAIS\nTermo de aceite',
  ];
  const v = violacoes(ruim).join(' | ');
  assert.match(v, /p2: quase vazia/);
  assert.match(v, /p3: termina só com o cabeçalho da tabela/);
  assert.match(v, /p3: quase vazia/);
  assert.match(v, /p3: título da proposta sem nenhuma categoria depois/);
  // total sozinho / sem subtotal
  assert.match(violacoes([`${corpo(20)}`, 'INVESTIMENTO TOTAL DO PROJETO R$ 2,00', 'CONDIÇÕES GERAIS']).join('|'), /INVESTIMENTO TOTAL" sem nenhuma linha/);
  // título de categoria solto no fim da página
  assert.match(violacoes([`${corpo(20)}\nPRODUÇÃO`, 'CONDIÇÕES GERAIS']).join('|'), /título de categoria solto/);
  // título de seção do escopo solto no fim da página
  assert.match(violacoes([`${corpo(20)}\n7. Veiculação`, 'CONDIÇÕES GERAIS']).join('|'), /título de seção solto/);
});

// ---------------------------------------------------------------------------------------------
// O componente de verdade
// ---------------------------------------------------------------------------------------------
const CASOS = [
  ['curta (escopo de 1 linha)', 'curta'],
  ['referência (escopo que transborda poucas linhas + 22 itens em 4 categorias)', 'referencia'],
  ['detalhada (com valor unitário e total)', 'detalhada'],
  ['longa (62 itens, categorias com mais de 12 linhas)', 'longa'],
  ['longa detalhada', 'longaDetalhada'],
  ['em inglês', 'ingles'],
  ['com fee mensal', 'feeMensal'],
];

for (const [rotulo, chave] of CASOS) {
  test(`PDF ${rotulo}: sem título solto, sem página quase vazia, sem conteúdo perdido`, opts, async () => {
    const props = F[chave];
    const { paginas } = await renderizar(ctx, props);
    assert.deepEqual(violacoes(paginas), [], `páginas: ${paginas.map(p => linhasUteis(p).length).join(', ')} linhas`);

    const texto = juntar(paginas);
    // Nada pode sumir (um bloco que estoura a página some do PDF): cada item aparece uma vez,
    // o total uma vez e a página de Condições é a última.
    for (const it of props.items) {
      const nome = it.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      assert.equal(contar(texto, new RegExp(`${nome}(?!\\d)`, 'g')), 1, `item "${it.name}" aparece uma vez`);
    }
    assert.equal(contar(texto, /INVESTIMENTO TOTAL|TOTAL PROJECT INVESTMENT/g), 1, 'o total aparece uma vez');
    const ultima = paginas[paginas.length - 1];
    assert.match(juntar(paginas.slice(-2)), /CONDIÇÕES GERAIS|GENERAL TERMS|TERMS & CONDITIONS|GENERAL CONDITIONS/i);
    assert.match(ultima, /(Termo de Aceite|Acceptance)/i);
  });
}

test('PDF curto: a tabela segue o escopo na mesma página (2 páginas: proposta + condições)', opts, async () => {
  const { paginas } = await renderizar(ctx, F.curta);
  assert.equal(paginas.length, 2);
  assert.match(paginas[0], /ESCOPO E BRIEFING/);
  assert.match(paginas[0], /PROPOSTA FINANCEIRA DETALHADA/);
  assert.match(paginas[0], /INVESTIMENTO TOTAL/);
});

test('PDF de referência: 4 páginas (antes da correção eram 5, com uma página só com o fim do escopo)', opts, async () => {
  const { paginas } = await renderizar(ctx, F.referencia);
  assert.equal(paginas.length, 4);
  // fim do escopo + título da proposta + as primeiras categorias, na mesma página
  assert.match(paginas[1], /Condições/);
  assert.match(paginas[1], /PROPOSTA FINANCEIRA DETALHADA/);
  assert.match(paginas[1], /ITEM \/ SERVIÇO/);
  assert.match(paginas[1], /EQUIPE/);
  // a última categoria e o total juntos
  assert.match(paginas[2], /PÓS-PRODUÇÃO/);
  assert.match(paginas[2], /SUBTOTAL PÓS-PRODUÇÃO/);
  assert.match(paginas[2], /INVESTIMENTO TOTAL/);
});

test('PDF longo: categoria de mais de 12 linhas quebra entre páginas, com título e subtotal sempre acompanhados', opts, async () => {
  const { paginas } = await renderizar(ctx, F.longa);
  const todas = paginas.map(linhasUteis);
  const ITEM = /\bItem (equipe|equipamentos|producao|edicao) \d+/;
  const TITULO = /^(EQUIPE|EQUIPAMENTOS|PRODUÇÃO|PÓS-PRODUÇÃO)$/;
  // alguma categoria atravessou páginas: há página (não a primeira) que abre com linhas de item, antes de qualquer título
  const continuacoes = todas.filter((ls, i) => {
    if (i === 0 || i === todas.length - 1) return false;
    const iItem = ls.findIndex(l => ITEM.test(l));
    const iTitulo = ls.findIndex(l => TITULO.test(l));
    return iItem >= 0 && (iTitulo < 0 || iItem < iTitulo);
  });
  assert.ok(continuacoes.length >= 1, 'uma categoria longa continua na página seguinte');
  todas.forEach((ls, i) => {
    ls.forEach((l, j) => {
      if (TITULO.test(l)) {
        // o título da categoria vem com pelo menos 2 linhas de item na MESMA página
        assert.ok(ls.slice(j + 1).filter(x => ITEM.test(x)).length >= 2, `p${i + 1}: título "${l}" sem as 2 primeiras linhas`);
      }
      if (/^SUBTOTAL /.test(l)) {
        // o subtotal vem na mesma página que (pelo menos) a última linha da categoria, logo acima dele
        assert.ok(ls.slice(0, j).some(x => ITEM.test(x)), `p${i + 1}: "${l.slice(0, 22)}" sem a última linha da categoria`);
        assert.ok(!TITULO.test(ls[j - 1] ?? ''), `p${i + 1}: subtotal logo depois de um título (categoria vazia)`);
      }
    });
  });
});

test('proposta sem nenhum item: título e cabeçalho da tabela continuam aparecendo (sem estourar a página)', opts, async () => {
  const { paginas } = await renderizar(ctx, { ...F.curta, items: [] });
  assert.equal(paginas.length, 2);
  assert.match(paginas[0], /PROPOSTA FINANCEIRA DETALHADA/);
  assert.match(paginas[0], /ITEM \/ SERVIÇO/);
});

test('mesmos dados, várias extensões de escopo: nenhuma varia o resultado para pior (varredura curta)', opts, async () => {
  // Varre o tamanho do escopo (de 1 a 8 frases por seção) nas duas formas de tabela. Cada tamanho empurra o fim do
  // escopo para um ponto diferente da página, que é onde os títulos soltos e as páginas quase vazias apareciam.
  const { escopoReferencia } = await import('./auxiliares/fixturesBudgetPdf.mjs');
  const ruins = [];
  for (const [tipo, itens] of [['referência', itensReferencia()], ['longa', itensLongos({ equipe: 6, equipamentos: 16, producao: 9, edicao: 14 })]]) {
    for (const n of [1, 3, 5, 6, 8]) {
      const props = { ...F.referencia, items: itens, version: { ...F.referencia.version, notes_client: escopoReferencia(n) } };
      const { paginas } = await renderizar(ctx, props);
      const v = violacoes(paginas);
      if (v.length) ruins.push(`${tipo} n=${n}: ${v.join('; ')}`);
    }
  }
  assert.deepEqual(ruins, []);
});
