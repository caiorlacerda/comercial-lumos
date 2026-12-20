// Gera o pacote que o editor baixa no app Lulu para o DaVinci Resolve Studio: Lulu-DaVinci-Resolve-v<versão>.zip
//   (plugin já compilado + instaladores de macOS e Windows + LEIA-ME; não precisa de Node nem npm no computador do editor).
//
// Uso (dentro de plugin-nle/):
//   npm run package:resolve-zip                      roda o build e grava em ../public/downloads/ (recusa sobrescrever)
//   npm run package:resolve-zip -- --saida /tmp/x    grava em outra pasta (para testar sem tocar no arquivo versionado)
//   npm run package:resolve-zip -- --sobrescrever    troca o zip que já existe na pasta de saída (nova versão ou correção)
//   npm run package:resolve-zip -- --sem-build       usa o dist que já existe (não roda o build)
//
// Estrutura do zip:
//   Lulu-DaVinci-Resolve-v<versão>/
//     Instalar-macOS.command, instalar-macos.sh, instalar-windows.ps1, LEIA-ME.txt
//     com.produtoralumos.lulu.resolve/  manifest.xml, package.json, main.js, preload.js,
//                                       client/ (index.html, loader.js, assets/panel.js, assets/style.css)
// NÃO leva o WorkflowIntegration.node: ele é da Blackmagic e o instalador copia o que vem com o Resolve do próprio computador.
// O zip é determinístico (data fixa, ordem fixa), então o mesmo código gera o mesmo arquivo.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { criarZip } from "./lib/zip.mjs";
import { conferirPublicacao } from "./lib/plugin-app.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const raizPlugin = resolve(aqui, "..");
const pacoteResolve = join(raizPlugin, "packages/davinci-resolve");
const dist = join(pacoteResolve, "dist");
const modelos = join(aqui, "resolve-zip");
const NOME_DO_PLUGIN = "com.produtoralumos.lulu.resolve";

const args = process.argv.slice(2);
const tem = (flag) => args.includes(flag);
const valorDe = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const { version } = JSON.parse(readFileSync(join(pacoteResolve, "package.json"), "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Versão inválida em package.json: ${version}`);
const pasta = `Lulu-DaVinci-Resolve-v${version}`;
const saida = resolve(valorDe("--saida") ?? join(raizPlugin, "../public/downloads"));
const destino = join(saida, `${pasta}.zip`);

if (existsSync(destino) && !tem("--sobrescrever")) {
  console.error(`Já existe ${destino}.`);
  console.error("Para não trocar o arquivo versionado sem querer, o script parou. Use --saida <pasta> para testar,");
  console.error("ou --sobrescrever se a intenção é trocar este arquivo.");
  process.exit(1);
}

// 1) Build do painel e cópia dos arquivos do processo principal para dist/.
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
if (!tem("--sem-build")) execFileSync(npm, ["run", "build", "-w", "@lulu/davinci-resolve"], { cwd: raizPlugin, stdio: "inherit" });
if (!existsSync(join(dist, "client/index.html"))) throw new Error("dist ausente: rode o build (sem --sem-build).");
// O manifest publicado em public/plugin-app/ tem de descrever exatamente a interface que vai neste pacote.
conferirPublicacao("davinci");

// 2) Arquivos do pacote: [caminho dentro do zip, conteúdo, modo unix].
const entradas = [];
const adicionar = (caminho, conteudo, modo = 0o644) => entradas.push({ caminho: `${pasta}/${caminho}`, conteudo: Buffer.from(conteudo), modo });

const percorrer = (dir) =>
  readdirSync(dir).flatMap((nome) => {
    const cheio = join(dir, nome);
    return statSync(cheio).isDirectory() ? percorrer(cheio) : [cheio];
  });

for (const cheio of percorrer(dist).sort()) {
  const rel = relative(dist, cheio).split("\\").join("/");
  if (rel.endsWith(".map")) continue;
  if (rel.endsWith("WorkflowIntegration.node")) throw new Error("O WorkflowIntegration.node é da Blackmagic e não entra no pacote.");
  adicionar(`${NOME_DO_PLUGIN}/${rel}`, readFileSync(cheio));
}

// Modelos: .sh/.command em LF, .ps1 em CRLF (Windows PowerShell), seja qual for o fim de linha do checkout.
const modelo = (nome, fimDeLinha) => {
  const texto = readFileSync(join(modelos, nome), "utf8").replaceAll("{{VERSAO}}", version).replace(/\r\n/g, "\n");
  return fimDeLinha === "crlf" ? texto.replace(/\n/g, "\r\n") : texto;
};
adicionar("Instalar-macOS.command", modelo("Instalar-macOS.command", "lf"), 0o755);
adicionar("instalar-macos.sh", modelo("instalar-macos.sh", "lf"), 0o755);
adicionar("instalar-windows.ps1", modelo("instalar-windows.ps1", "crlf"));
adicionar("LEIA-ME.txt", modelo("LEIA-ME.txt", "lf"));

for (const obrigatorio of ["manifest.xml", "package.json", "main.js", "preload.js", "client/index.html", "client/loader.js", "client/assets/panel.js", "client/assets/style.css"]) {
  if (!entradas.some((e) => e.caminho === `${pasta}/${NOME_DO_PLUGIN}/${obrigatorio}`)) throw new Error(`Faltou ${obrigatorio} no pacote.`);
}

// 3) Zip (determinístico: ver scripts/lib/zip.mjs).
const zip = criarZip(pasta, entradas);

mkdirSync(saida, { recursive: true });
writeFileSync(destino, zip);
console.log(`Pacote do DaVinci Resolve: ${destino}`);
console.log(`Tamanho: ${zip.length} bytes (${(zip.length / 1024).toFixed(0)} KB)`);
console.log(`sha256: ${createHash("sha256").update(zip).digest("hex")}`);
