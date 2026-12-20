// Ajudantes da publicação da interface do plugin em public/plugin-app/ (o loader local baixa de lá).
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
export const raizPlugin = resolve(aqui, "../..");
export const pastaPublica = resolve(raizPlugin, "../public/plugin-app");

/** Onde o build deixa o JS e o CSS que também vão para dentro do .zip (assets/panel.js e assets/style.css). */
export const BUNDLES = {
  premiere: { pasta: join(raizPlugin, "packages/premiere-cep/dist/assets") },
  davinci: { pasta: join(raizPlugin, "packages/davinci-resolve/dist/client/assets") },
};

export const sha256 = (dados) => createHash("sha256").update(dados).digest("hex");

export function lerManifestPublicado() {
  const arquivo = join(pastaPublica, "manifest.json");
  if (!existsSync(arquivo)) return null;
  return JSON.parse(readFileSync(arquivo, "utf8"));
}

/**
 * Garante que o manifest publicado descreve EXATAMENTE os bundles que vão no .zip deste editor
 * (a interface local do instalador e a remota são o mesmo código). Lança com a instrução de como corrigir.
 */
export function conferirPublicacao(editor) {
  const manifest = lerManifestPublicado();
  const dica = "Rode `npm run publish:plugin-app` (dentro de plugin-nle/) e inclua public/plugin-app/ no commit.";
  if (!manifest) throw new Error(`public/plugin-app/manifest.json não existe. ${dica}`);
  const entrada = manifest[editor];
  if (!entrada) throw new Error(`O manifest publicado não tem o editor "${editor}". ${dica}`);
  const { pasta } = BUNDLES[editor];
  const js = sha256(readFileSync(join(pasta, "panel.js")));
  const css = sha256(readFileSync(join(pasta, "style.css")));
  if (entrada.sha256.js !== js || entrada.sha256.css !== css) {
    throw new Error(`Os bundles de ${editor} no pacote diferem dos publicados em public/plugin-app/. ${dica}`);
  }
  for (const caminho of [entrada.js, entrada.css]) {
    const arquivo = join(pastaPublica, caminho);
    if (!existsSync(arquivo)) throw new Error(`O manifest aponta para ${caminho}, que não existe em public/plugin-app/. ${dica}`);
  }
  const { version } = JSON.parse(readFileSync(join(raizPlugin, "package.json"), "utf8"));
  if (manifest.uiVersion !== version) throw new Error(`uiVersion do manifest (${manifest.uiVersion}) difere da versão do plugin (${version}). ${dica}`);
}
