// Rodar: node --test scripts/testes/pluginResolveDownload.test.mjs
// Plugin do DaVinci Resolve Studio: pacote publicado (estrutura do zip), instaladores, constantes, página /plugin com as duas
// abas e pontos de entrada. Ler o zip é feito à mão (sem dependências): diretório central + inflate do Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLUGIN_ARQUIVO, PLUGIN_CAMINHO_DO_DOWNLOAD, PLUGIN_COMPATIBILIDADE, PLUGIN_TAMANHO,
  RESOLVE_ARQUIVO, RESOLVE_CAMINHO_DO_DOWNLOAD, RESOLVE_COMANDO_MACOS, RESOLVE_COMANDO_WINDOWS, RESOLVE_COMPATIBILIDADE,
  RESOLVE_PASTA_DO_PACOTE, RESOLVE_PASTA_INSTALADA_MACOS, RESOLVE_PASTA_INSTALADA_WINDOWS, RESOLVE_TAMANHO, RESOLVE_VERSAO,
} from '../../src/lib/pluginDownload.ts';

const RAIZ = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const ler = (rel) => readFileSync(join(RAIZ, rel), 'utf8');
const existe = (rel) => existsSync(join(RAIZ, rel));

/** Lê o zip: { caminho -> { dados, modo, pasta } }. */
function lerZip(buffer) {
  const fim = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(fim >= 0, 'zip sem diretório central');
  const total = buffer.readUInt16LE(fim + 10);
  let pos = buffer.readUInt32LE(fim + 16);
  const itens = new Map();
  for (let i = 0; i < total; i++) {
    assert.equal(buffer.readUInt32LE(pos), 0x02014b50);
    const metodo = buffer.readUInt16LE(pos + 10);
    const tamanhoComprimido = buffer.readUInt32LE(pos + 20);
    const nomeLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const comentarioLen = buffer.readUInt16LE(pos + 32);
    const atributos = buffer.readUInt32LE(pos + 38);
    const deslocamento = buffer.readUInt32LE(pos + 42);
    const nome = buffer.subarray(pos + 46, pos + 46 + nomeLen).toString('utf8');
    const nomeLocal = buffer.readUInt16LE(deslocamento + 26);
    const extraLocal = buffer.readUInt16LE(deslocamento + 28);
    const inicio = deslocamento + 30 + nomeLocal + extraLocal;
    const bruto = buffer.subarray(inicio, inicio + tamanhoComprimido);
    const dados = metodo === 8 ? inflateRawSync(bruto) : bruto;
    itens.set(nome, { dados, modo: (atributos >>> 16) & 0o7777, pasta: nome.endsWith('/') });
    pos += 46 + nomeLen + extraLen + comentarioLen;
  }
  return itens;
}

const CAMINHO_ZIP = `public/downloads/${RESOLVE_ARQUIVO}`;
const zip = () => lerZip(readFileSync(join(RAIZ, CAMINHO_ZIP)));
const dentro = (nome) => `${RESOLVE_PASTA_DO_PACOTE}/${nome}`;
const texto = (itens, nome) => {
  const item = itens.get(dentro(nome));
  assert.ok(item, `faltou ${nome} no zip`);
  return item.dados.toString('utf8');
};

test('as constantes do Resolve apontam para o zip que está em public/downloads', () => {
  assert.equal(RESOLVE_ARQUIVO, `Lulu-DaVinci-Resolve-v${RESOLVE_VERSAO}.zip`);
  assert.equal(RESOLVE_CAMINHO_DO_DOWNLOAD, `/downloads/${RESOLVE_ARQUIVO}`);
  assert.ok(existe(`public${RESOLVE_CAMINHO_DO_DOWNLOAD}`));
  assert.equal(RESOLVE_COMPATIBILIDADE, 'DaVinci Resolve Studio 18, 19, 20+ · macOS e Windows');
  assert.equal(RESOLVE_COMANDO_MACOS, 'bash instalar-macos.sh');
  assert.equal(RESOLVE_COMANDO_WINDOWS, 'powershell -ExecutionPolicy Bypass -File .\\instalar-windows.ps1');
  const kb = Math.round(statSync(join(RAIZ, CAMINHO_ZIP)).size / 1024);
  assert.equal(RESOLVE_TAMANHO, `${kb} KB`, 'o tamanho mostrado na página é o do arquivo');
  assert.equal(JSON.parse(ler('plugin-nle/packages/davinci-resolve/package.json')).version, RESOLVE_VERSAO);
});

test('as constantes do Premiere continuam as mesmas', () => {
  assert.equal(PLUGIN_ARQUIVO, 'Lulu-Premiere-CEP-v0.3.1.zip');
  assert.equal(PLUGIN_CAMINHO_DO_DOWNLOAD, '/downloads/Lulu-Premiere-CEP-v0.3.1.zip');
  assert.equal(PLUGIN_TAMANHO, '296 KB');
  assert.equal(PLUGIN_COMPATIBILIDADE, 'Adobe Premiere Pro 24, 25 e 26+ · macOS e Windows');
});

test('o zip do Resolve tem a estrutura combinada e nenhum arquivo da Blackmagic', () => {
  const itens = zip();
  const arquivos = [...itens.entries()].filter(([, v]) => !v.pasta).map(([k]) => k);
  for (const esperado of [
    'Instalar-macOS.command', 'instalar-macos.sh', 'instalar-windows.ps1', 'LEIA-ME.txt',
    'com.produtoralumos.lulu.resolve/manifest.xml', 'com.produtoralumos.lulu.resolve/package.json',
    'com.produtoralumos.lulu.resolve/main.js', 'com.produtoralumos.lulu.resolve/preload.js',
    'com.produtoralumos.lulu.resolve/client/index.html', 'com.produtoralumos.lulu.resolve/client/loader.js',
    'com.produtoralumos.lulu.resolve/client/assets/panel.js', 'com.produtoralumos.lulu.resolve/client/assets/style.css',
  ]) assert.ok(arquivos.includes(dentro(esperado)), esperado);
  for (const nome of itens.keys()) {
    assert.ok(nome.startsWith(`${RESOLVE_PASTA_DO_PACOTE}/`) || nome === `${RESOLVE_PASTA_DO_PACOTE}/`, `fora da pasta raiz: ${nome}`);
    assert.doesNotMatch(nome, /WorkflowIntegration\.node/i);
    assert.doesNotMatch(nome, /\.map$/);
  }
});

test('o manifest do plugin tem o Id, o nome e o FilePath esperados', () => {
  const manifest = texto(zip(), 'com.produtoralumos.lulu.resolve/manifest.xml');
  assert.match(manifest, /<Id>com\.produtoralumos\.lulu\.resolve<\/Id>/);
  assert.match(manifest, /<Name>Lulu Revisão<\/Name>/);
  // A versão do manifest do Resolve é a da PONTE (host/main.js, preload.js): não mudou na v0.3.1, só o pacote e a interface.
  assert.match(manifest, /<Version>0\.3\.0<\/Version>/);
  assert.match(manifest, /<FilePath>main\.js<\/FilePath>/);
  const pacote = JSON.parse(texto(zip(), 'com.produtoralumos.lulu.resolve/package.json'));
  assert.equal(pacote.main, 'main.js');
  assert.equal(pacote.name, 'com.produtoralumos.lulu.resolve');
  // O manifest do zip é o do código-fonte.
  assert.equal(manifest, ler('plugin-nle/packages/davinci-resolve/host/manifest.xml'));
});

test('main.js e preload.js do zip são os do código-fonte; o painel abre sem type="module"', () => {
  const itens = zip();
  assert.equal(texto(itens, 'com.produtoralumos.lulu.resolve/main.js'), ler('plugin-nle/packages/davinci-resolve/host/main.js'));
  assert.equal(texto(itens, 'com.produtoralumos.lulu.resolve/preload.js'), ler('plugin-nle/packages/davinci-resolve/host/preload.js'));
  const html = texto(itens, 'com.produtoralumos.lulu.resolve/client/index.html');
  assert.doesNotMatch(html, /type="module"|crossorigin/);
  // v0.3.0: o index só carrega o loader local; o loader escolhe entre a interface publicada e a que veio no pacote.
  assert.match(html, /<script src="\.\/loader\.js"><\/script>/);
  assert.doesNotMatch(html, /assets\/panel\.js|assets\/style\.css/);
  assert.doesNotMatch(texto(itens, 'com.produtoralumos.lulu.resolve/main.js'), /^\s*(import|export)\s/m, 'main.js é CommonJS');
});

test('os instaladores citam as pastas do SISTEMA e nunca a pasta do usuário', () => {
  const itens = zip();
  const sh = texto(itens, 'instalar-macos.sh');
  const ps = texto(itens, 'instalar-windows.ps1');
  assert.match(sh, /\/Library\/Application Support\/Blackmagic Design\/DaVinci Resolve/);
  assert.match(sh, /Workflow Integration Plugins/);
  assert.match(sh, /com\.produtoralumos\.lulu\.resolve/);
  assert.match(sh, /osascript .*administrator privileges/);
  assert.match(sh, /Workspace > Workflow Integrations > Lulu Revisão/);
  assert.match(ps, /\$env:PROGRAMDATA/);
  assert.match(ps, /Blackmagic Design\\DaVinci Resolve\\Support/);
  assert.match(ps, /Workflow Integration Plugins/);
  assert.match(ps, /Verb RunAs/);
  for (const [nome, conteudo] of [['instalar-macos.sh', sh], ['instalar-windows.ps1', ps], ['LEIA-ME.txt', texto(itens, 'LEIA-ME.txt')]]) {
    assert.doesNotMatch(conteudo, /~\/Library|\$HOME\/Library|\$\{HOME\}\/Library|APPDATA/, `${nome} não pode usar a pasta do usuário`);
    assert.doesNotMatch(conteudo, /\{\{VERSAO\}\}/, `${nome} ficou com o marcador de versão`);
  }
  assert.match(texto(itens, 'LEIA-ME.txt'), /%PROGRAMDATA%/);
  assert.match(texto(itens, 'LEIA-ME.txt'), /DaVinci Resolve STUDIO/);
  assert.match(texto(itens, 'LEIA-ME.txt'), /Exportar marcadores/);
});

test('os scripts de macOS são executáveis no zip e o .ps1 é CRLF; os outros, LF', () => {
  const itens = zip();
  for (const nome of ['Instalar-macOS.command', 'instalar-macos.sh']) {
    assert.ok(itens.get(dentro(nome)).modo & 0o111, `${nome} precisa de permissão de execução`);
    assert.doesNotMatch(texto(itens, nome), /\r/, `${nome} em LF`);
  }
  assert.match(texto(itens, 'instalar-windows.ps1'), /\r\n/);
  assert.doesNotMatch(texto(itens, 'instalar-windows.ps1').replace(/\r\n/g, ''), /[\r\n]/, 'o .ps1 só tem CRLF');
  assert.doesNotMatch(texto(itens, 'LEIA-ME.txt'), /\r/);
  assert.match(texto(itens, 'Instalar-macOS.command'), /^#!\/bin\/bash/);
});

test('o instalador do pacote bate com o que a página explica', () => {
  assert.match(RESOLVE_PASTA_INSTALADA_MACOS, /^\/Library\/Application Support\/Blackmagic Design\/DaVinci Resolve\/Workflow Integration Plugins\/com\.produtoralumos\.lulu\.resolve$/);
  assert.match(RESOLVE_PASTA_INSTALADA_WINDOWS, /^%PROGRAMDATA%\\Blackmagic Design\\DaVinci Resolve\\Support\\Workflow Integration Plugins\\com\.produtoralumos\.lulu\.resolve$/);
  const sh = ler('plugin-nle/scripts/resolve-zip/instalar-macos.sh');
  assert.match(sh, /RESOLVE_DIR="\/Library\/Application Support\/Blackmagic Design\/DaVinci Resolve"/);
  const script = ler('plugin-nle/scripts/package-resolve-zip.mjs');
  assert.match(script, /\.\.\/public\/downloads/);
  for (const flag of ['--saida', '--sobrescrever', '--sem-build']) assert.ok(script.includes(flag), flag);
  assert.match(script, /0o755/);
  assert.equal(JSON.parse(ler('plugin-nle/package.json')).scripts['package:resolve-zip'], 'node scripts/package-resolve-zip.mjs');
});

test('a página /plugin tem os dois editores, os dois downloads e os textos do Resolve', () => {
  const pagina = ler('src/pages/PluginGuia.tsx').replaceAll('&gt;', '>');
  for (const trecho of [
    'Premiere Pro', 'DaVinci Resolve Studio', 'Baixar plugin para Premiere Pro', 'Baixar plugin para DaVinci Resolve Studio',
    'Workspace > Workflow Integrations > Lulu Revisão', 'Janela > Extensões > Lulu Revisão', 'Exportar marcadores',
    'O plugin funciona só no DaVinci Resolve Studio (versão paga).', 'Na versão gratuita do',
    "'davinci'", 'Não precisa instalar Node.js nem npm.', 'senha do Mac', 'como administrador',
    'Não consegui conectar ao DaVinci Resolve', 'Abra a página', 'Depois volte para o editor.',
  ]) assert.ok(pagina.includes(trecho), trecho);
  assert.match(pagina, /href=\{PLUGIN_CAMINHO_DO_DOWNLOAD\}\s+download=\{PLUGIN_ARQUIVO\}/);
  assert.match(pagina, /href=\{RESOLVE_CAMINHO_DO_DOWNLOAD\}\s+download=\{RESOLVE_ARQUIVO\}/);
  assert.doesNotMatch(pagina, /<Link/);
  assert.doesNotMatch(pagina, /chega na próxima fase/, 'o aviso antigo de "próxima fase" saiu');
  assert.doesNotMatch(pagina, /Depois volte para o Premiere\./);
  assert.match(pagina, /get\('editor'\)/);
  assert.match(pagina, /valor === 'davinci' \? 'davinci' : 'premiere'/);
  assert.match(pagina, /RESOLVE_COMANDO_WINDOWS/);
});

test('menu e atalhos não dizem mais só "Plugin do Premiere"; rotas e permissões não mudaram', () => {
  for (const f of ['src/lib/navigation.ts', 'src/pages/freela/FreelaInicio.tsx', 'src/pages/freela/FreelaRevisao.tsx', 'src/components/producao/InternalReviewModal.tsx']) {
    assert.doesNotMatch(ler(f), /Plugin do Premiere/, f);
  }
  // O menu lateral é estreito: lá o rótulo curto ("Plugins de edição"); nos botões, o nome completo.
  for (const f of ['src/pages/freela/FreelaInicio.tsx', 'src/pages/freela/FreelaRevisao.tsx', 'src/components/producao/InternalReviewModal.tsx']) {
    assert.match(ler(f), /Plugin Premiere e DaVinci/, f);
  }
  const nav = ler('src/lib/navigation.ts');
  assert.equal((nav.match(/path: '\/plugin'/g) ?? []).length, 2);
  assert.equal((nav.match(/label: 'Plugins de edição', path: '\/plugin' \}/g) ?? []).length, 2);
  assert.match(ler('src/pages/freela/FreelaInicio.tsx'), /to="\/plugin"/);
  assert.match(ler('src/pages/freela/FreelaRevisao.tsx'), /href="\/plugin"/);
  assert.match(ler('src/components/producao/InternalReviewModal.tsx'), /href="\/plugin"[^>]*target="_blank"/);
});

test('nada de src/ importa o código do plugin e a raiz não ganhou dependências', () => {
  for (const f of ['src/App.tsx', 'src/pages/PluginGuia.tsx', 'src/lib/pluginDownload.ts']) assert.doesNotMatch(ler(f), /(from|import\()\s*['"][^'"]*plugin-nle/);
  const pkg = JSON.parse(ler('package.json'));
  assert.equal(pkg.workspaces, undefined);
  assert.ok(!Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((n) => n.startsWith('@lulu/') || n === 'lulu-nle-plugin'));
});

test('o WorkflowIntegration.node não é versionado', () => {
  assert.ok(!existe('plugin-nle/packages/davinci-resolve/host/WorkflowIntegration.node'));
  assert.ok(!existe('plugin-nle/packages/davinci-resolve/dist/WorkflowIntegration.node'));
});
