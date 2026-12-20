import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vite";

const root = __dirname;

export default defineConfig({
  base: "./",
  publicDir: false,
  plugins: [
    react(),
    {
      // O painel abre por file:// dentro do Electron do Resolve: script clássico (defer), sem type="module" nem crossorigin.
      name: "resolve-html",
      transformIndexHtml: {
        order: "post",
        handler(html, ctx) {
          if (ctx.server) return html;
          return html.replace(/\s+type="module"/g, " defer").replace(/\s+crossorigin(?:="[^"]*")?/g, "");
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
