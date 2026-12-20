// Rodar: node --test scripts/testes/pluginWiki.test.mjs
// Wiki em /plugin (v0.3.1): índice por seções, abas de editor e de sistema, downloads da v0.3.1 e acesso de equipe e freela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dl from '../../src/lib/pluginDownload.ts';

const RAIZ = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const ler = (rel) => readFileSync(join(RAIZ, rel), 'utf8');
const pagina = ler('src/pages/PluginGuia.tsx').replaceAll('&gt;', '>');

test('a wiki tem as 6 seções com âncora e índice', () => {
  for (const id of ['visao-geral', 'instalar', 'conectar', 'usar', 'atualizacoes', 'problemas', 'sem-plugin']) {
    assert.ok(pagina.includes(`id: '${id}'`), `índice: ${id}`);
    assert.match(pagina, new RegExp(`<Titulo id="${id}">`), `título: ${id}`);
    assert.match(pagina, new RegExp(`aria-labelledby="${id}"`), `seção: ${id}`);
  }
  assert.match(pagina, /href=\{`#\$\{secao\.id\}`\}/);
  assert.doesNotMatch(pagina, /<Link/);
});

test('a wiki mantém abas de editor e de sistema', () => {
  assert.ok(pagina.includes("{ id: 'premiere', label: 'Premiere Pro' }"));
  assert.ok(pagina.includes("{ id: 'davinci', label: 'DaVinci Resolve Studio' }"));
  assert.ok(pagina.includes("{ id: 'macos', label: 'macOS' }"));
  assert.ok(pagina.includes("{ id: 'windows', label: 'Windows' }"));
});

test('a wiki cobre o uso da v0.3.1 e o aviso do Resolve gratuito', () => {
  for (const trecho of [
    'Responder', 'Exportar desenhos PNG', 'Exportar PNG', 'Reconciliar marcadores', 'Enviar nova versão', 'Sincronizar marcadores',
    'WorkflowIntegration.node', 'PlayerDebugMode', 'Exportar marcadores', 'EDL', 'CSV', 'FCPXML', 'drop-frame', 'Acesso Freela',
    'O plugin funciona só no DaVinci Resolve Studio (versão paga).', '/plugin/conectar', 'MP4', 'MOV', 'Sessão expirada',
    'Atualizações automáticas', 'Verificar atualização', 'atualizada online', 'local (offline)', 'Abrir página do plugin', 'uma única vez, manualmente',
  ]) assert.ok(pagina.includes(trecho), trecho);
});

test('os dois downloads são da v0.3.1 e os zips das versões anteriores saíram', () => {
  assert.equal(dl.PLUGIN_VERSAO, '0.3.1');
  assert.equal(dl.RESOLVE_VERSAO, '0.3.1');
  assert.equal(dl.PLUGIN_ARQUIVO, 'Lulu-Premiere-CEP-v0.3.1.zip');
  assert.equal(dl.RESOLVE_ARQUIVO, 'Lulu-DaVinci-Resolve-v0.3.1.zip');
  assert.match(pagina, /href=\{PLUGIN_CAMINHO_DO_DOWNLOAD\}\s+download=\{PLUGIN_ARQUIVO\}/);
  assert.match(pagina, /href=\{RESOLVE_CAMINHO_DO_DOWNLOAD\}\s+download=\{RESOLVE_ARQUIVO\}/);
  const arquivos = readdirSync(join(RAIZ, 'public/downloads'));
  assert.ok(arquivos.includes('Lulu-Premiere-CEP-v0.3.1.zip'));
  assert.ok(arquivos.includes('Lulu-DaVinci-Resolve-v0.3.1.zip'));
  assert.ok(!arquivos.some((n) => n.includes('v0.1.0') || n.includes('v0.2.0')), 'zips antigos removidos');
  assert.ok(!existsSync(join(RAIZ, 'public/downloads/Lulu-Premiere-CEP-v0.2.0.zip')));
  assert.ok(!existsSync(join(RAIZ, 'public/downloads/Lulu-DaVinci-Resolve-v0.2.0.zip')));
  assert.ok(!existsSync(join(RAIZ, 'public/downloads/Lulu-Premiere-CEP-v0.1.0.zip')));
});

test('/plugin segue acessível a equipe e a freela (fora dos dois wrappers, com PluginAcesso)', () => {
  const app = ler('src/App.tsx');
  assert.match(app, /<Route path="\/plugin" element=\{<PluginAcesso><PluginGuia \/><\/PluginAcesso>\} \/>/);
  assert.match(ler('src/pages/freela/FreelaInicio.tsx'), /to="\/plugin"/);
  assert.match(ler('src/lib/navigation.ts'), /path: '\/plugin'/);
});
