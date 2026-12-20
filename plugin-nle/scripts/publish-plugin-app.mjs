// Publica a interface do plugin (o mesmo JS/CSS que vai dentro dos .zip) em public/plugin-app/, de onde o loader dos dois editores
// baixa as atualizações automáticas (https://app.produtoralumos.com.br/plugin-app/manifest.json). O Vercel serve esta pasta no deploy.
//
// Uso (dentro de plugin-nle/):
//   npm run publish:plugin-app                roda o build dos dois editores e grava public/plugin-app/
//   npm run publish:plugin-app -- --sem-build usa o dist que já existe
//   npm run publish:plugin-app -- --saida /tmp/x   grava em outra pasta (teste)
//
// Estrutura:
//   public/plugin-app/manifest.json
//   public/plugin-app/premiere/panel.<hash>.js  premiere/style.<hash>.css
//   public/plugin-app/davinci/panel.<hash>.js   davinci/style.<hash>.css
// <hash> = 12 primeiros caracteres hex do sha256 do conteúdo. Não publica .map nem nada secreto. A saída é determinística
// (sem data/hora): o mesmo código gera os mesmos arquivos. Bundles antigos que saíram do manifest são apagados da pasta.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BUNDLES, pastaPublica, raizPlugin, sha256 } from "./lib/plugin-app.mjs";
import { lerConfiguracaoDoPlugin, versaoDaInterface } from "./lib/loader-plugin.mjs";

const args = process.argv.slice(2);
const tem = (flag) => args.includes(flag);
const i = args.indexOf("--saida");
const saida = i >= 0 ? resolve(args[i + 1]) : pastaPublica;

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
if (!tem("--sem-build")) execFileSync(npm, ["run", "build"], { cwd: raizPlugin, stdio: "inherit" });

const config = lerConfiguracaoDoPlugin();
const versao = versaoDaInterface();
if (!/^\d+\.\d+\.\d+$/.test(versao)) throw new Error(`Versão inválida em package.json: ${versao}`);

const manifest = { schema: 1, uiVersion: versao };
const mantidos = { premiere: new Set(), davinci: new Set() };

for (const editor of Object.keys(BUNDLES)) {
  const { pasta } = BUNDLES[editor];
  const ponte = config.bridge[editor];
  const lidos = {};
  for (const [tipo, nome] of [["js", "panel.js"], ["css", "style.css"]]) {
    const arquivo = join(pasta, nome);
    if (!existsSync(arquivo)) throw new Error(`Falta ${arquivo}: rode o build (sem --sem-build).`);
    lidos[tipo] = readFileSync(arquivo);
  }
  const hashes = { js: sha256(lidos.js), css: sha256(lidos.css) };
  const nomes = {
    js: `${editor}/panel.${hashes.js.slice(0, 12)}.js`,
    css: `${editor}/style.${hashes.css.slice(0, 12)}.css`,
  };
  mkdirSync(join(saida, editor), { recursive: true });
  for (const tipo of ["js", "css"]) {
    writeFileSync(join(saida, nomes[tipo]), lidos[tipo]);
    mantidos[editor].add(nomes[tipo].split("/")[1]);
  }
  manifest[editor] = {
    js: nomes.js,
    css: nomes.css,
    sha256: hashes,
    latestBridgeVersion: ponte.latest,
    minBridgeVersion: ponte.min,
    latestInstallerVersion: ponte.latest,
  };
}

manifest.changelog = config.changelog;
manifest.downloads = {
  premiereUrl: `https://app.produtoralumos.com.br/downloads/Lulu-Premiere-CEP-v${versao}.zip`,
  davinciUrl: `https://app.produtoralumos.com.br/downloads/Lulu-DaVinci-Resolve-v${versao}.zip`,
  pageUrl: "https://app.produtoralumos.com.br/plugin",
};

// Limpa bundles antigos que não estão mais no manifest.
for (const editor of Object.keys(BUNDLES)) {
  for (const nome of readdirSync(join(saida, editor))) {
    if (!mantidos[editor].has(nome)) rmSync(join(saida, editor, nome), { force: true });
  }
}

writeFileSync(join(saida, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Interface publicada em ${saida} (uiVersion ${versao})`);
for (const editor of Object.keys(BUNDLES)) console.log(`  ${editor}: ${manifest[editor].js}  ${manifest[editor].css}`);
console.log(`manifest.json sha256: ${sha256(readFileSync(join(saida, "manifest.json")))}`);
