import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { luluLoaderPlugin } from "../../scripts/lib/loader-plugin.mjs";
import { CONTENT_SECURITY_POLICY } from "./csp";

const root = __dirname;

function contentType(url: string): string {
  if (url.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (url.endsWith(".jsx")) return "text/plain; charset=utf-8";
  if (url.endsWith(".xml")) return "application/xml; charset=utf-8";
  return "application/octet-stream";
}

function cepAssets(): Plugin {
  const files: Record<string, string> = {
    "/CSInterface.js": path.resolve(root, "CSInterface.js"),
    "/.debug": path.resolve(root, ".debug"),
    "/CSXS/manifest.xml": path.resolve(root, "CSXS/manifest.xml"),
    "/host/index.jsx": path.resolve(root, "host/index.jsx"),
  };
  return {
    name: "cep-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split("?")[0];
        const file = url ? files[url] : undefined;
        if (!file) {
          next();
          return;
        }
        res.setHeader("Content-Type", contentType(url ?? ""));
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const [url, file] of Object.entries(files)) {
        this.emitFile({
          type: "asset",
          fileName: url.replace(/^\//, ""),
          source: fs.readFileSync(file),
        });
      }
    },
  };
}

export default defineConfig({
  base: "./",
  publicDir: false,
  plugins: [
    react(),
    cepAssets(),
    luluLoaderPlugin("premiere", root),
    {
      name: "cep-html",
      transformIndexHtml: {
        order: "post",
        handler(html, ctx) {
          if (ctx.server) return html;
          // Só no build: o `vite dev` (navegador/demonstração) injeta script inline e WebSocket de recarga que a política bloquearia.
          const csp = `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`;
          return html
            .replace(/(<meta charset="[^"]*"\s*\/?>)/i, `$1\n    ${csp}`)
            .replace(/\s+type="module"/g, " defer")
            .replace(/\s+crossorigin(?:="[^"]*")?/g, "");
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
    outDir: "dist",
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
    port: 5173,
    strictPort: true,
  },
});
