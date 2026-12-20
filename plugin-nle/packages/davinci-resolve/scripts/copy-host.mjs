// Depois do build do painel (dist/client), copia os arquivos do processo principal para dist/.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const host = resolve(aqui, "../host");
const dist = resolve(aqui, "../dist");
if (!existsSync(join(dist, "client/index.html"))) {
  console.error("dist/client/index.html ausente: rode o build do painel antes (vite build).");
  process.exit(1);
}
mkdirSync(dist, { recursive: true });
for (const nome of ["manifest.xml", "package.json", "main.js", "preload.js"]) {
  copyFileSync(join(host, nome), join(dist, nome));
}
console.log("Host do Resolve copiado para", dist);
