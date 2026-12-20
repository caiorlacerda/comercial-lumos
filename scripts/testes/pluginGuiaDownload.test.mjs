// Rodar: node --test scripts/testes/pluginGuiaDownload.test.mjs
// Guia e download do plugin (Premiere e DaVinci): pacote publicado, código-fonte em plugin-nle/, isolamento do app, rota /plugin,
// destino pós-login e pontos de entrada.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardarDestinoDoLogin, consumirDestinoDoLogin, caminhoDaTarefa } from '../../src/lib/linkDaTarefa.ts';
import { PLUGIN_ARQUIVO, PLUGIN_CAMINHO_DO_DOWNLOAD, PLUGIN_COMANDO_MACOS, PLUGIN_COMANDO_WINDOWS, PLUGIN_VERSAO } from '../../src/lib/pluginDownload.ts';

const RAIZ = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const ler = (rel) => readFileSync(join(RAIZ, rel), 'utf8');
const existe = (rel) => existsSync(join(RAIZ, rel));

// ---- sessionStorage mínimo, para o destino pós-login ----
const memoria = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (memoria.has(k) ? memoria.get(k) : null),
  setItem: (k, v) => { memoria.set(k, String(v)); },
  removeItem: (k) => { memoria.delete(k); },
};
beforeEach(() => memoria.clear());

const SHA256_DO_PACOTE = '41cddbb0f3c1f2b6dbed63a7dfe8f5814068f60596f57a64c296b3b021945a65';

test('o pacote publicado existe e tem o sha256 esperado', () => {
  const caminho = `public/downloads/Lulu-Premiere-CEP-v${PLUGIN_VERSAO}.zip`;
  assert.ok(existe(caminho));
  assert.equal(createHash('sha256').update(readFileSync(join(RAIZ, caminho))).digest('hex'), SHA256_DO_PACOTE);
});

test('a constante do download aponta para o arquivo que está em public/downloads', () => {
  assert.equal(PLUGIN_CAMINHO_DO_DOWNLOAD, `/downloads/${PLUGIN_ARQUIVO}`);
  assert.ok(existe(`public${PLUGIN_CAMINHO_DO_DOWNLOAD}`));
});

test('o código-fonte do plugin está em plugin-nle/ com os arquivos principais e o script do pacote', () => {
  for (const f of [
    'plugin-nle/package.json', 'plugin-nle/packages/core/src/index.ts', 'plugin-nle/packages/premiere-cep/CSXS/manifest.xml',
    'plugin-nle/packages/premiere-cep/host/index.jsx', 'plugin-nle/packages/davinci-resolve/README.md',
    'plugin-nle/scripts/package-editor-zip.mjs', 'plugin-nle/scripts/editor-zip/instalar-macos.sh',
    'plugin-nle/scripts/editor-zip/instalar-windows.ps1', 'plugin-nle/scripts/editor-zip/LEIA-ME.txt',
  ]) assert.ok(existe(f), f);
  assert.ok(!existe('plugin-nle/lulu-nle-plugin'), 'o conteúdo vai direto em plugin-nle/, sem pasta extra');
  const pkg = JSON.parse(ler('plugin-nle/package.json'));
  assert.ok(pkg.scripts['package:editor-zip']);
  assert.equal(pkg.version, PLUGIN_VERSAO, 'a versão da página é a do plugin');
});

test('a raiz do app não ganhou workspaces nem dependências do plugin', () => {
  const pkg = JSON.parse(ler('package.json'));
  assert.equal(pkg.workspaces, undefined);
  const todas = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  assert.ok(!todas.some((n) => n.startsWith('@lulu/') || n === 'lulu-nle-plugin'));
  assert.ok(!/plugin-nle/.test(ler('tsconfig.json').replace(/"include":\s*\["src"\]/, '')), 'o tsc da raiz continua só em src');
});

test('o Tailwind do app ignora plugin-nle/', () => {
  assert.match(ler('src/index.css'), /@source not "\.\.\/plugin-nle";/);
});

test('nada de src/ importa o código do plugin', () => {
  for (const f of ['src/App.tsx', 'src/pages/PluginGuia.tsx', 'src/lib/pluginDownload.ts']) assert.doesNotMatch(ler(f), /(from|import\()\s*['"][^'"]*plugin-nle/);
});

test('a rota /plugin está fora de AuthWrapper e FreelaWrapper, antes de /freela/*', () => {
  const app = ler('src/App.tsx');
  const linha = app.split('\n').find((l) => l.includes('path="/plugin"'));
  assert.ok(linha, 'rota /plugin');
  assert.match(linha, /<PluginAcesso><PluginGuia \/><\/PluginAcesso>/);
  assert.doesNotMatch(linha, /AuthWrapper|FreelaWrapper/);
  assert.ok(app.indexOf('path="/plugin"') < app.indexOf('path="/freela/*"'));
  assert.match(app, /const PluginGuia = lazy\(\(\) => import\('@\/pages\/PluginGuia'\)\)/);
  // O acesso: freela no layout do portal, equipe no layout interno; nunca um redireciona para o outro.
  const acesso = app.slice(app.indexOf('function PluginAcesso'), app.indexOf('function VersionWatcher'));
  assert.match(acesso, /role === 'freela'\s*\?\s*<FreelaWrapper>/);
  assert.match(acesso, /<AuthWrapper>/);
});

test('destino pós-login: "/plugin" é aceito; variações não', () => {
  guardarDestinoDoLogin('/plugin');
  assert.equal(consumirDestinoDoLogin(), '/plugin');
  for (const [caminho, busca] of [['/plugin/', ''], ['/plugin', '?x=1'], ['/plugin/outra', ''], ['/plugin/conectar', ''], ['/pluginx', ''], ['/plugin/conectar', '?code=abc']]) {
    guardarDestinoDoLogin(caminho, busca);
    assert.equal(consumirDestinoDoLogin(), '/', `${caminho}${busca} não pode virar destino`);
  }
});

test('destinos antigos continuam aceitos', () => {
  const id = '3f2b8a52-9d4e-4c1a-8f60-2b7c1d9e4a10';
  guardarDestinoDoLogin(caminhoDaTarefa(id));
  assert.equal(consumirDestinoDoLogin(), caminhoDaTarefa(id));
  guardarDestinoDoLogin('/plugin/conectar', '?code=lulu-7k3p');
  assert.equal(consumirDestinoDoLogin(), '/plugin/conectar?code=LULU-7K3P');
  guardarDestinoDoLogin('/producao/revisao-de-videos', '?projectId=x');
  assert.equal(consumirDestinoDoLogin(), '/', 'destino qualquer continua recusado');
});

test('o menu da equipe tem /plugin em Produção (depois de Revisão de vídeos) e em Configurações', () => {
  const nav = ler('src/lib/navigation.ts');
  assert.equal((nav.match(/path: '\/plugin'/g) ?? []).length, 2);
  assert.ok(nav.indexOf("path: '/producao/revisao-de-videos'") < nav.indexOf("path: '/plugin'"));
  const configuracoes = nav.slice(nav.indexOf("id: 'configuracoes'"));
  assert.match(configuracoes, /label: 'Plugins de edição', path: '\/plugin' \}/);
  assert.ok(configuracoes.indexOf("path: '/plugin'") < configuracoes.indexOf("label: 'Configurações'"));
  assert.doesNotMatch(nav.split('\n').filter((l) => l.includes("path: '/plugin'")).join('\n'), /permission/);
  assert.match(ler('src/context/LayoutContext.tsx'), /path === '\/plugin'/);
});

test('as telas ganham o link para /plugin', () => {
  assert.match(ler('src/pages/freela/FreelaInicio.tsx'), /to="\/plugin"/);
  assert.match(ler('src/pages/PluginConectar.tsx'), /to="\/plugin"/);
  assert.match(ler('src/pages/PluginConectar.tsx'), /Precisa instalar o plugin\?/);
  assert.match(ler('src/components/producao/InternalReviewModal.tsx'), /href="\/plugin"[^>]*target="_blank"/);
  assert.match(ler('src/pages/freela/FreelaRevisao.tsx'), /href="\/plugin"/);
  assert.match(ler('src/pages/freela/FreelaRevisao.tsx'), /target="_blank"/);
});

test('a página cita os instaladores, os comandos e os textos reais do plugin', () => {
  const pagina = ler('src/pages/PluginGuia.tsx').replaceAll('&gt;', '>');
  const texto = pagina + '\n' + ler('src/lib/pluginDownload.ts');
  for (const trecho of [
    'Instalar-macOS.command', 'Janela > Extensões > Lulu Revisão', 'Modo demonstração (offline)', 'Exportar marcadores',
    'Entrar com Lulu', 'Sincronizar marcadores', 'Deslocamento', 'Resolvido', 'Autorizar plugin no Premiere / DaVinci',
  ]) assert.ok(pagina.includes(trecho), trecho);
  assert.equal(PLUGIN_COMANDO_MACOS, 'bash instalar-macos.sh');
  assert.equal(PLUGIN_COMANDO_WINDOWS, 'powershell -ExecutionPolicy Bypass -File .\\instalar-windows.ps1');
  assert.ok(texto.includes('instalar-macos.sh') && texto.includes('instalar-windows.ps1'));
  assert.match(pagina, /PLUGIN_COMANDO_WINDOWS/);
});

test('o botão de download é um <a download>, não uma rota do app', () => {
  const pagina = ler('src/pages/PluginGuia.tsx');
  assert.match(pagina, /href=\{PLUGIN_CAMINHO_DO_DOWNLOAD\}\s+download=\{PLUGIN_ARQUIVO\}/);
  assert.doesNotMatch(pagina, /<Link/);
});

test('o instalador do pacote bate com o que a página explica', () => {
  const sh = ler('plugin-nle/scripts/editor-zip/instalar-macos.sh');
  assert.match(sh, /Library\/Application Support\/Adobe\/CEP\/extensions\/com\.produtoralumos\.lulu\.cep/);
  assert.match(sh, /PlayerDebugMode/);
  const ps = ler('plugin-nle/scripts/editor-zip/instalar-windows.ps1');
  assert.match(ps, /Adobe\\CEP\\extensions/);
  const script = ler('plugin-nle/scripts/package-editor-zip.mjs');
  assert.match(script, /0o755/);
  assert.match(script, /\.\.\/public\/downloads/);
  assert.match(script, /--saida/);
});

test('o vercel.json não tem regra para o download (o arquivo em public/ é servido antes do rewrite); só /plugin-app tem cabeçalhos', () => {
  const v = ler('vercel.json');
  assert.doesNotMatch(v, /downloads/);
  assert.doesNotMatch(v.replace(/\/plugin-app\//g, ''), /plugin/, 'só /plugin-app/ é citado');
});
