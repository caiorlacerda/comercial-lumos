// Gera o pacote que o editor baixa no app Lulu: Lulu-Premiere-CEP-v<versão>.zip
//   (painel já compilado + instaladores de macOS e Windows + LEIA-ME; não precisa de Node nem npm no computador do editor).
//
// Uso (dentro de plugin-nle/):
//   npm run package:editor-zip                      roda o build e grava em ../public/downloads/ (recusa sobrescrever)
//   npm run package:editor-zip -- --saida /tmp/x    grava em outra pasta (para testar sem tocar no arquivo versionado)
//   npm run package:editor-zip -- --sobrescrever    troca o zip que já existe na pasta de saída (nova versão ou correção)
//   npm run package:editor-zip -- --sem-build       usa o dist que já existe (não roda o build)
//
// Estrutura do zip (a mesma da v0.1.0):
//   Lulu-Premiere-CEP-v<versão>/
//     Instalar-macOS.command, instalar-macos.sh, instalar-windows.ps1, LEIA-ME.txt, lulu-revisao-unsigned.zxp
//     com.produtoralumos.lulu.cep/  .debug, CSXS/manifest.xml (MainPath ./client/index.html), host/index.jsx,
//                                   client/ (index.html, CSInterface.js, assets/panel.js, assets/style.css)
// O zip é determinístico (data fixa, ordem fixa), então o mesmo código gera o mesmo arquivo.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { crc32, deflateRawSync } from "node:zlib";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const raizPlugin = resolve(aqui, "..");
const cep = join(raizPlugin, "packages/premiere-cep");
const dist = join(cep, "dist");
const modelos = join(aqui, "editor-zip");
const NOME_DA_EXTENSAO = "com.produtoralumos.lulu.cep";

const args = process.argv.slice(2);
const tem = (flag) => args.includes(flag);
const valorDe = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const { version } = JSON.parse(readFileSync(join(raizPlugin, "package.json"), "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Versão inválida em package.json: ${version}`);
const pasta = `Lulu-Premiere-CEP-v${version}`;
const saida = resolve(valorDe("--saida") ?? join(raizPlugin, "../public/downloads"));
const destino = join(saida, `${pasta}.zip`);

if (existsSync(destino) && !tem("--sobrescrever")) {
  console.error(`Já existe ${destino}.`);
  console.error("Para não trocar o arquivo versionado sem querer, o script parou. Use --saida <pasta> para testar,");
  console.error("ou --sobrescrever se a intenção é trocar este arquivo.");
  process.exit(1);
}

// 1) Build e ZXP sem assinatura (o mesmo script de sempre do premiere-cep).
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
if (!tem("--sem-build")) execFileSync(npm, ["run", "build"], { cwd: raizPlugin, stdio: "inherit" });
if (!existsSync(join(dist, "index.html"))) throw new Error("dist ausente: rode o build (sem --sem-build).");
execFileSync(process.execPath, [join(cep, "scripts/package-zxp.mjs")], { cwd: cep, stdio: "inherit" });

// 2) Arquivos do pacote: [caminho dentro do zip, conteúdo, modo unix].
const entradas = [];
const adicionar = (caminho, conteudo, modo = 0o644) => entradas.push({ caminho: `${pasta}/${caminho}`, conteudo: Buffer.from(conteudo), modo });

const percorrer = (dir) =>
  readdirSync(dir).flatMap((nome) => {
    const cheio = join(dir, nome);
    return statSync(cheio).isDirectory() ? percorrer(cheio) : [cheio];
  });

const ext = `${NOME_DA_EXTENSAO}`;
for (const cheio of percorrer(dist).sort()) {
  const rel = relative(dist, cheio).split("\\").join("/");
  if (rel.endsWith(".map")) continue;
  let dados = readFileSync(cheio);
  if (rel === "CSXS/manifest.xml") {
    // No pacote o painel compilado fica em client/.
    const texto = dados.toString("utf8");
    if (!texto.includes("<MainPath>./index.html</MainPath>")) throw new Error("manifest sem MainPath ./index.html: o build mudou?");
    dados = Buffer.from(texto.replace("<MainPath>./index.html</MainPath>", "<MainPath>./client/index.html</MainPath>"));
    adicionar(`${ext}/${rel}`, dados);
  } else if (rel.startsWith("host/") || rel === ".debug") {
    adicionar(`${ext}/${rel}`, dados);
  } else {
    adicionar(`${ext}/client/${rel}`, dados);
  }
}

adicionar("lulu-revisao-unsigned.zxp", readFileSync(join(cep, "release/lulu-revisao-unsigned.zxp")));
const modelo = (nome) => readFileSync(join(modelos, nome), "utf8").replaceAll("{{VERSAO}}", version);
adicionar("Instalar-macOS.command", modelo("Instalar-macOS.command"), 0o755);
adicionar("instalar-macos.sh", modelo("instalar-macos.sh"), 0o755);
adicionar("instalar-windows.ps1", modelo("instalar-windows.ps1"));
adicionar("LEIA-ME.txt", modelo("LEIA-ME.txt"));

for (const obrigatorio of [`${ext}/CSXS/manifest.xml`, `${ext}/client/index.html`, `${ext}/host/index.jsx`, `${ext}/.debug`, `${ext}/client/assets/panel.js`]) {
  if (!entradas.some((e) => e.caminho === `${pasta}/${obrigatorio}`)) throw new Error(`Faltou ${obrigatorio} no pacote.`);
}

// 3) Zip (determinístico: ordem por caminho, data fixa; pastas incluídas; modos unix preservados).
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n & 0xffff); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const data = new Date(Date.UTC(2026, 0, 1));
const dosHora = 0;
const dosData = ((data.getUTCFullYear() - 1980) << 9) | ((data.getUTCMonth() + 1) << 5) | data.getUTCDate();

const pastas = new Set([pasta]);
for (const e of entradas) {
  const partes = e.caminho.split("/").slice(0, -1);
  for (let i = 1; i <= partes.length; i++) pastas.add(partes.slice(0, i).join("/"));
}
const todas = [
  ...[...pastas].map((p) => ({ caminho: `${p}/`, conteudo: Buffer.alloc(0), modo: 0o040755, pasta: true })),
  ...entradas.map((e) => ({ ...e, modo: 0o100000 | e.modo, pasta: false })),
].sort((a, b) => (a.caminho < b.caminho ? -1 : a.caminho > b.caminho ? 1 : 0));

const locais = [];
const centrais = [];
let deslocamento = 0;
for (const e of todas) {
  const nome = Buffer.from(e.caminho, "utf8");
  const comprimido = e.pasta ? Buffer.alloc(0) : deflateRawSync(e.conteudo, { level: 9 });
  const metodo = e.pasta ? 0 : 8;
  const crc = e.pasta ? 0 : crc32(e.conteudo) >>> 0;
  const local = Buffer.concat([
    u32(0x04034b50), u16(20), u16(0x0800), u16(metodo), u16(dosHora), u16(dosData),
    u32(crc), u32(comprimido.length), u32(e.conteudo.length), u16(nome.length), u16(0), nome, comprimido,
  ]);
  const central = Buffer.concat([
    u32(0x02014b50), u16((3 << 8) | 20), u16(20), u16(0x0800), u16(metodo), u16(dosHora), u16(dosData),
    u32(crc), u32(comprimido.length), u32(e.conteudo.length), u16(nome.length), u16(0), u16(0), u16(0), u16(0),
    u32(((e.modo << 16) | (e.pasta ? 0x10 : 0)) >>> 0), u32(deslocamento), nome,
  ]);
  locais.push(local);
  centrais.push(central);
  deslocamento += local.length;
}
const diretorioCentral = Buffer.concat(centrais);
const fim = Buffer.concat([
  u32(0x06054b50), u16(0), u16(0), u16(todas.length), u16(todas.length), u32(diretorioCentral.length), u32(deslocamento), u16(0),
]);
const zip = Buffer.concat([...locais, diretorioCentral, fim]);

mkdirSync(saida, { recursive: true });
writeFileSync(destino, zip);
console.log(`Pacote do editor: ${destino}`);
console.log(`Tamanho: ${zip.length} bytes (${(zip.length / 1024).toFixed(0)} KB)`);
console.log(`sha256: ${createHash("sha256").update(zip).digest("hex")}`);
