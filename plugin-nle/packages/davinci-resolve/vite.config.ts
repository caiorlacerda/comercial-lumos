import react from "@vitejs/plugin-react";
import { createRequire } from "node:module";
import path from "node:path";
import { defineConfig } from "vite";
import { luluLoaderPlugin } from "../../scripts/lib/loader-plugin.mjs";
import type * as Host from "./host/main";

const root = __dirname;
// A política de conteúdo mora em host/main.js (fonte única, testada em test/host.test.ts).
const { CONTENT_SECURITY_POLICY } = createRequire(import.meta.url)("./host/main.js") as typeof Host;

export default defineConfig({
  base: "./",
  publicDir: false,
  plugins: [
    react(),
    luluLoaderPlugin("davinci", root),
    {
      // O painel abre por file:// dentro do Electron do Resolve: script clássico (defer), sem type="module" nem crossorigin.
      // Só no build: injeta o CSP (connect-src só Supabase e googleapis.com). No `vite dev` (modo navegador/demonstração) não há CSP,
      // porque o servidor do Vite injeta script inline e WebSocket de recarga que a política bloquearia.
      name: "resolve-html",
      transformIndexHtml: {
        order: "post",
        handler(html, ctx) {
          if (ctx.server) return html;
          const csp = `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`;
          return html
            .replace(/(<meta charset="[^"]*"\s*\/?>)/i, `$1\n    ${csp}`)
            .replace(/\s+type="module"/g, " defer").replace(/\s+crossorigin(?:="[^"]*")?/g, "");
        },
      },
    },
  ],
  resolve: {
    alias: [
      { find: "@lulu/core/ui", replacement: path.resolve(root, "../core/src/ui/index.ts") },
      { find: "@lulu/core", replacement: path.resolve(root, "../core/src/index.ts") },
    ],
  },
  build: {
    // dist/client vira com.produtoralumos.lulu.resolve/client/ no pacote; main.js, preload.js e o manifest vêm de host/.
    outDir: "dist/client",
    emptyOutDir: true,
    cssCodeSplit: false,
    // As fontes woff2 do painel (~58 KB) entram no CSS como data:, sem depender de caminho relativo em file://.
    assetsInlineLimit: 100000,
    target: "chrome100",
    sourcemap: true,
    rollupOptions: {
      output: {
        format: "iife",
        inlineDynamicImports: true,
        entryFileNames: "assets/panel.js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
  server: {
    port: 5174,
    strictPort: true,
  },
});
