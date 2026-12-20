// Rodar: node --test scripts/testes/pluginAutoUpdate.test.mjs
// Atualização automática do plugin (v0.3.1): manifest publicado em public/plugin-app/, cabeçalhos do Vercel, loader dentro dos dois
// zips e coerência entre o que o manifest descreve e o que vai no pacote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkHostSource, stripNonCode } from '../../plugin-nle/scripts/check-es3.mjs';
import {
  PLUGIN_VERSAO, PLUGIN_ARQUIVO, PLUGIN_PASTA_DO_PACOTE, RESOLVE_VERSAO, RESOLVE_ARQUIVO, RESOLVE_PASTA_DO_PACOTE,
} from '../../src/lib/pluginDownload.ts';

const RAIZ = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const ler = (rel) => readFileSync(join(RAIZ, rel), 'utf8');
const sha = (dados) => createHash('sha256').update(dados).digest('hex');
const manifest = JSON.parse(ler('public/plugin-app/manifest.json'));

function lerZip(buffer) {
  const fim = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const total = buffer.readUInt16LE(fim + 10);
  let pos = buffer.readUInt32LE(fim + 16);
  const itens = new Map();
  for (let i = 0; i < total; i++) {
    const metodo = buffer.readUInt16LE(pos + 10);
    const comprimido = buffer.readUInt32LE(pos + 20);
    const nomeLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const comentarioLen = buffer.readUInt16LE(pos + 32);
    const deslocamento = buffer.readUInt32LE(pos + 42);
    const nome = buffer.subarray(pos + 46, pos + 46 + nomeLen).toString('utf8');
    const inicio = deslocamento + 30 + buffer.readUInt16LE(deslocamento + 26) + buffer.readUInt16LE(deslocamento + 28);
    const bruto = buffer.subarray(inicio, inicio + comprimido);
    itens.set(nome, metodo === 8 ? inflateRawSync(bruto) : bruto);
    pos += 46 + nomeLen + extraLen + comentarioLen;
  }
  return itens;
}
const zipPremiere = () => lerZip(readFileSync(join(RAIZ, `public/downloads/${PLUGIN_ARQUIVO}`)));
const zipResolve = () => lerZip(readFileSync(join(RAIZ, `public/downloads/${RESOLVE_ARQUIVO}`)));
const PASTA_PREMIERE = `${PLUGIN_PASTA_DO_PACOTE}/com.produtoralumos.lulu.cep/client`;
const PASTA_RESOLVE = `${RESOLVE_PASTA_DO_PACOTE}/com.produtoralumos.lulu.resolve/client`;

const CAMINHO_SEGURO = /^[a-zA-Z0-9._-]+(\/[a-zA-Z0-9._-]+)*$/;
const HEX64 = /^[0-9a-f]{64}$/;

test('vercel.json: o rewrite do SPA continua e o manifest e os bundles têm os cabeçalhos certos', () => {
  const v = JSON.parse(ler('vercel.json'));
  assert.deepEqual(v.rewrites, [{ source: '/((?!assets/).*)', destination: '/index.html' }]);
  const cabecalhos = (source) => {
    const regra = v.headers.find((h) => h.source === source);
    assert.ok(regra, `sem regra para ${source}`);
    return Object.fromEntries(regra.headers.map((h) => [h.key, h.value]));
  };
  const m = cabecalhos('/plugin-app/manifest.json');
  assert.equal(m['Cache-Control'], 'no-store, no-cache, must-revalidate');
  assert.equal(m['Access-Control-Allow-Origin'], '*');
  assert.equal(m['X-Content-Type-Options'], 'nosniff');
  const b = cabecalhos('/plugin-app/(premiere|davinci)/(.*)');
  assert.equal(b['Cache-Control'], 'public, max-age=31536000, immutable');
  assert.equal(b['Access-Control-Allow-Origin'], '*');
  assert.equal(b['X-Content-Type-Options'], 'nosniff');
  // As regras antigas seguem de pé.
  assert.ok(v.headers.some((h) => h.source === '/assets/(.*)'));
  assert.ok(v.headers.some((h) => h.source === '/(sw.js|version.json)'));
});

test('manifest publicado: formato, versões e links', () => {
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.uiVersion, PLUGIN_VERSAO);
  assert.equal(manifest.uiVersion, RESOLVE_VERSAO);
  for (const editor of ['premiere', 'davinci']) {
    const e = manifest[editor];
    assert.match(e.js, CAMINHO_SEGURO);
    assert.match(e.css, CAMINHO_SEGURO);
    assert.ok(e.js.startsWith(`${editor}/panel.`) && e.js.endsWith('.js'));
    assert.ok(e.css.startsWith(`${editor}/style.`) && e.css.endsWith('.css'));
    assert.doesNotMatch(e.js + e.css, /\.\.|%|\?|#|:|\\|^\//);
    assert.match(e.sha256.js, HEX64);
    assert.match(e.sha256.css, HEX64);
    // Premiere: o host/index.jsx foi corrigido (v0.3.1 é obrigatória). Resolve: a ponte não mudou (0.3.0), sem aviso de instalador.
    const ponte = editor === 'premiere' ? '0.3.1' : '0.3.0';
    assert.equal(e.latestBridgeVersion, ponte);
    assert.equal(e.minBridgeVersion, ponte);
    assert.equal(e.latestInstallerVersion, ponte);
  }
  assert.ok(Array.isArray(manifest.changelog) && manifest.changelog.length > 0);
  assert.equal(manifest.downloads.pageUrl, 'https://app.produtoralumos.com.br/plugin');
  assert.equal(manifest.downloads.premiereUrl, `https://app.produtoralumos.com.br/downloads/${PLUGIN_ARQUIVO}`);
  assert.equal(manifest.downloads.davinciUrl, `https://app.produtoralumos.com.br/downloads/${RESOLVE_ARQUIVO}`);
});

test('manifest aponta para arquivos que existem e o sha256 confere; nada além deles (sem .map, sem bundle velho)', () => {
  const esperados = new Set();
  for (const editor of ['premiere', 'davinci']) {
    for (const tipo of ['js', 'css']) {
      const caminho = manifest[editor][tipo];
      const arquivo = join(RAIZ, 'public/plugin-app', caminho);
      assert.ok(existsSync(arquivo), `falta ${caminho}`);
      assert.equal(sha(readFileSync(arquivo)), manifest[editor].sha256[tipo], `sha256 de ${caminho}`);
      // O nome leva o começo do hash do conteúdo.
      assert.ok(caminho.includes(manifest[editor].sha256[tipo].slice(0, 12)), `hash no nome de ${caminho}`);
      esperados.add(caminho);
    }
  }
  const presentes = [];
  for (const pasta of ['premiere', 'davinci']) for (const n of readdirSync(join(RAIZ, 'public/plugin-app', pasta))) presentes.push(`${pasta}/${n}`);
  assert.deepEqual(presentes.sort(), [...esperados].sort());
  assert.deepEqual(readdirSync(join(RAIZ, 'public/plugin-app')).sort(), ['davinci', 'manifest.json', 'premiere']);
});

test('os bundles publicados são exatamente os que vão dentro de cada zip, e os dois zips levam o loader', () => {
  const premiere = zipPremiere();
  const resolve = zipResolve();
  for (const [itens, pasta, editor] of [[premiere, PASTA_PREMIERE, 'premiere'], [resolve, PASTA_RESOLVE, 'davinci']]) {
    assert.equal(sha(itens.get(`${pasta}/assets/panel.js`)), manifest[editor].sha256.js, `${editor}: panel.js do zip = publicado`);
    assert.equal(sha(itens.get(`${pasta}/assets/style.css`)), manifest[editor].sha256.css, `${editor}: style.css do zip = publicado`);
    const loader = itens.get(`${pasta}/loader.js`);
    assert.ok(loader, `${editor}: zip sem client/loader.js`);
    const texto = loader.toString('utf8');
    assert.ok(texto.includes(`"editor":"${editor}"`));
    assert.ok(texto.includes('"base":"https://app.produtoralumos.com.br/plugin-app/"'));
    assert.ok(texto.includes(`"bridgeVersion":"${editor === 'premiere' ? '0.3.1' : '0.3.0'}"`));
    assert.ok(texto.includes('"localUiVersion":"0.3.1"'));
    assert.ok(texto.includes('"local":{"js":"./assets/panel.js","css":"./assets/style.css"}'));
    assert.doesNotMatch(texto, /\beval\s*\(|new Function\s*\(|import\s*\(/);
    const html = itens.get(`${pasta}/index.html`).toString('utf8');
    assert.match(html, /<script src="\.\/loader\.js"><\/script>/);
    assert.doesNotMatch(html, /assets\/panel\.js|assets\/style\.css|type="module"/);
    assert.match(html, /script-src 'self' blob:;/);
  }
  assert.match(premiere.get(`${PASTA_PREMIERE}/index.html`).toString('utf8'), /<script src="\.\/CSInterface\.js"><\/script>[\s\S]*<script src="\.\/loader\.js">/);
  assert.ok(premiere.get(`${PASTA_PREMIERE}/CSInterface.js`));
});

test('as versões do plugin estão em 0.3.1 (ponte do Resolve continua 0.3.0) e os zips antigos saíram', () => {
  for (const rel of [
    'plugin-nle/package.json', 'plugin-nle/packages/core/package.json', 'plugin-nle/packages/premiere-cep/package.json',
    'plugin-nle/packages/davinci-resolve/package.json',
  ]) assert.equal(JSON.parse(ler(rel)).version, '0.3.1', rel);
  assert.equal(JSON.parse(ler('plugin-nle/packages/davinci-resolve/host/package.json')).version, '0.3.0');
  const csxs = ler('plugin-nle/packages/premiere-cep/CSXS/manifest.xml');
  assert.match(csxs, /ExtensionBundleVersion="0\.3\.1"/);
  assert.match(csxs, /<Extension Id="com\.lumos\.lulu\.review\.panel" Version="0\.3\.1"\/>/);
  assert.match(ler('plugin-nle/packages/davinci-resolve/host/manifest.xml'), /<Version>0\.3\.0<\/Version>/);
  assert.deepEqual(readdirSync(join(RAIZ, 'public/downloads')).sort(), ['Lulu-DaVinci-Resolve-v0.3.1.zip', 'Lulu-Premiere-CEP-v0.3.1.zip']);
});

test('v0.3.1: o host do Premiere que vai no zip é ES3 puro (sem JSON, sem APIs ES5+) e o manifest do pacote diz 0.3.1', () => {
  const itens = zipPremiere();
  const host = itens.get(`${PLUGIN_PASTA_DO_PACOTE}/com.produtoralumos.lulu.cep/host/index.jsx`).toString('utf8');
  assert.equal(host, ler('plugin-nle/packages/premiere-cep/host/index.jsx'), 'o host do zip é o do código-fonte');
  assert.deepEqual(checkHostSource(host), []);
  assert.doesNotMatch(stripNonCode(host), /\bJSON\b/, 'nenhum uso de JSON fora de comentários e textos');
  assert.match(host, /function luluJsonStringify\(/);
  assert.match(host, /function luluJsonParse\(/);
  const csxs = itens.get(`${PLUGIN_PASTA_DO_PACOTE}/com.produtoralumos.lulu.cep/CSXS/manifest.xml`).toString('utf8');
  assert.match(csxs, /ExtensionBundleVersion="0\.3\.1"/);
  assert.match(csxs, /Version="0\.3\.1"/);
  assert.doesNotMatch(csxs, /0\.3\.0/);
});

test('v0.3.1: o instalador antigo do Premiere (0.3.0) recebe aviso OBRIGATÓRIO; o do Resolve (0.3.0) não recebe aviso', () => {
  const premiere = manifest.premiere;
  const davinci = manifest.davinci;
  const vs = (a, b) => a.split('.').map(Number).reduce((r, n, i) => r || Math.sign(n - Number(b.split('.')[i])), 0);
  assert.ok(vs('0.3.0', premiere.minBridgeVersion) < 0, 'Premiere 0.3.0 < min');
  assert.ok(vs('0.3.0', davinci.minBridgeVersion) === 0 && vs('0.3.0', davinci.latestBridgeVersion) === 0, 'Resolve 0.3.0 = min = latest');
});

test('os LEIA-ME dos dois pacotes explicam a atualização automática', () => {
  for (const rel of ['plugin-nle/scripts/editor-zip/LEIA-ME.txt', 'plugin-nle/scripts/resolve-zip/LEIA-ME.txt']) {
    const t = ler(rel);
    assert.ok(t.includes('ATUALIZAÇÃO AUTOMÁTICA'), rel);
    assert.ok(t.includes('UMA vez, manualmente'), rel);
  }
});

test('o manifest e a publicação não carregam segredo nem mapa de código', () => {
  const todo = ler('public/plugin-app/manifest.json');
  assert.doesNotMatch(todo, /service_role|secret|apikey|token/i);
  for (const pasta of ['premiere', 'davinci']) {
    for (const n of readdirSync(join(RAIZ, 'public/plugin-app', pasta))) assert.doesNotMatch(n, /\.map$/);
  }
});
