// Plugin do Vite compartilhado pelos dois editores: no BUILD, troca as tags fixas de assets/panel.js e assets/style.css
// do index.html por <script src="./loader.js"> e grava o loader.js (configuração do editor + packages/core/loader/lulu-loader.cjs).
// No `vite dev` (navegador/demonstração) não faz nada: o painel carrega direto de /src/main.tsx, sem loader.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const raizPadrao = resolve(aqui, "../..");
export const BASE_DO_PLUGIN_APP = "https://app.produtoralumos.com.br/plugin-app/";

export function lerConfiguracaoDoPlugin(raizPlugin = raizPadrao) {
  return JSON.parse(readFileSync(join(raizPlugin, "plugin-app.config.json"), "utf8"));
}

export function versaoDaInterface(raizPlugin = raizPadrao) {
  return JSON.parse(readFileSync(join(raizPlugin, "package.json"), "utf8")).version;
}

/** Texto do loader.js do editor: configuração fixa (gravada no build, nada vem do usuário) + o código do loader. */
export function renderizarLoader(editor, raizPlugin = raizPadrao) {
  const ponte = lerConfiguracaoDoPlugin(raizPlugin).bridge[editor];
  if (!ponte) throw new Error(`Editor desconhecido: ${editor}`);
  const config = {
    editor,
    base: BASE_DO_PLUGIN_APP,
    bridgeVersion: ponte.version,
    localUiVersion: versaoDaInterface(raizPlugin),
    local: { js: "./assets/panel.js", css: "./assets/style.css" },
    timeoutMs: 4000,
  };
  const codigo = readFileSync(join(raizPlugin, "packages/core/loader/lulu-loader.cjs"), "utf8");
  return `/* Lulu Revisão — loader do painel (${editor}). Gerado no build. */\nwindow.LULU_LOADER_CONFIG = ${JSON.stringify(config)};\n${codigo}`;
}

/** `pacote` = pasta do pacote do editor (o __dirname do vite.config.ts); o Vite empacota este arquivo, então import.meta.url não serve. */
export function luluLoaderPlugin(editor, pacote) {
  const raizPlugin = resolve(pacote, "../..");
  return {
    name: "lulu-loader",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (ctx.server) return html;
        const semAssets = html
          .replace(/\s*<script\b[^>]*\bsrc="\.\/assets\/panel\.js"[^>]*><\/script>/g, "")
          .replace(/\s*<link\b[^>]*\bhref="\.\/assets\/style\.css"[^>]*>/g, "");
        if (semAssets === html) throw new Error("lulu-loader: não achei as tags de assets/panel.js e assets/style.css no index.html do build.");
        // Fundo escuro desde o primeiro quadro (sem piscar branco) e o loader depois do #root.
        const comFundo = semAssets.replace("</head>", `    <style>html,body{background:#222222;margin:0}</style>\n  </head>`);
        return comFundo.replace("</body>", `    <script src="./loader.js"></script>\n  </body>`);
      },
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "loader.js", source: renderizarLoader(editor, raizPlugin) });
    },
  };
}
