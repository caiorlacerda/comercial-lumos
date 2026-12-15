// Auxiliar dos testes de layout do PDF da proposta (não é um teste: não termina em .test.mjs).
// Empacota src/components/editor/BudgetPDF.tsx com o Vite (mesmo compilador do app), renderiza
// com o @react-pdf/renderer em Node e devolve o texto de cada página via `pdftotext`.
import { build } from 'vite';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('../../../', import.meta.url));

export function temPdftotext() {
  try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; }
}

// Compila o componente para um módulo ESM e o carrega (com um DOMParser de mentira do linkedom,
// porque o renderRichNotes usa DOMParser, que só existe no navegador).
export async function carregarBudgetPDF(caminhoDoComponente = 'src/components/editor/BudgetPDF.tsx') {
  const { DOMParser: DOMParserLinkedom } = await import('linkedom');
  // O linkedom só monta o <body> se receber um documento completo (o navegador aceita fragmento).
  globalThis.DOMParser = class {
    parseFromString(html, tipo) {
      const doc = /<html[\s>]/i.test(html) ? html : `<!doctype html><html><body>${html}</body></html>`;
      return new DOMParserLinkedom().parseFromString(doc, tipo);
    }
  };
  const saida = await build({
    root: RAIZ,
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@': resolve(RAIZ, 'src') } },
    build: {
      ssr: resolve(RAIZ, caminhoDoComponente),
      write: false,
      assetsInlineLimit: 100_000_000, // o logotipo vira data URI (nada de arquivo solto)
      rollupOptions: { output: { format: 'esm' } },
    },
    ssr: { external: ['react', 'react/jsx-runtime', '@react-pdf/renderer', 'date-fns', 'date-fns/locale'] },
  });
  const chunks = (Array.isArray(saida) ? saida : [saida]).flatMap(o => o.output).filter(c => c.type === 'chunk');
  const codigo = chunks.find(c => c.isEntry)?.code ?? chunks[0].code;
  // O arquivo fica dentro de node_modules/.cache para os imports "externos" acharem as dependências.
  const dir = join(RAIZ, 'node_modules', '.cache', 'budget-pdf-teste');
  mkdirSync(dir, { recursive: true });
  const arq = join(dir, `BudgetPDF.${process.pid}.${Date.now()}.mjs`);
  writeFileSync(arq, codigo);
  const reactPdf = await import('@react-pdf/renderer');
  const React = await import('react');
  const mod = await import(pathToFileURL(arq).href);
  rmSync(arq, { force: true });
  return { BudgetPDF: mod.BudgetPDF, renderToBuffer: reactPdf.renderToBuffer, createElement: React.createElement };
}

// Renderiza e devolve { paginas: string[], pdf: Buffer, arquivo }.
export async function renderizar(ctx, props, { manter = null } = {}) {
  const pdf = await ctx.renderToBuffer(ctx.createElement(ctx.BudgetPDF, props));
  const dir = mkdtempSync(join(tmpdir(), 'budgetpdf-'));
  const arq = join(dir, 'p.pdf');
  writeFileSync(arq, pdf);
  const n = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [arq]).toString())[1]);
  const paginas = [];
  for (let i = 1; i <= n; i++) {
    paginas.push(execFileSync('pdftotext', ['-layout', '-f', String(i), '-l', String(i), arq, '-']).toString());
  }
  if (manter) writeFileSync(manter, pdf);
  rmSync(dir, { recursive: true, force: true });
  return { paginas, pdf };
}
