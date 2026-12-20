/**
 * Pacote do plugin do Premiere Pro que a página /plugin oferece para baixar.
 * Para publicar uma versão nova: gere o zip (npm run package:editor-zip dentro de plugin-nle/), troque os valores
 * abaixo e o arquivo em public/downloads/. Sem imports: o teste em Node lê este arquivo direto.
 */
export const PLUGIN_VERSAO = '0.3.0';
export const PLUGIN_PASTA_DO_PACOTE = `Lulu-Premiere-CEP-v${PLUGIN_VERSAO}`;
export const PLUGIN_ARQUIVO = `${PLUGIN_PASTA_DO_PACOTE}.zip`;
export const PLUGIN_CAMINHO_DO_DOWNLOAD = `/downloads/${PLUGIN_ARQUIVO}`;
export const PLUGIN_TAMANHO = '291 KB';
export const PLUGIN_COMPATIBILIDADE = 'Adobe Premiere Pro 24, 25 e 26+ · macOS e Windows';

export const PLUGIN_PASTA_INSTALADA_MACOS = '~/Library/Application Support/Adobe/CEP/extensions/com.produtoralumos.lulu.cep';
export const PLUGIN_PASTA_INSTALADA_WINDOWS = '%APPDATA%\\Adobe\\CEP\\extensions\\com.produtoralumos.lulu.cep';

export const PLUGIN_COMANDO_MACOS = 'bash instalar-macos.sh';
export const PLUGIN_COMANDO_WINDOWS = 'powershell -ExecutionPolicy Bypass -File .\\instalar-windows.ps1';

/**
 * Pacote do plugin do DaVinci Resolve Studio (mesma página /plugin, outra aba).
 * Para publicar uma versão nova: gere o zip (npm run package:resolve-zip dentro de plugin-nle/) e troque os valores abaixo.
 */
export const RESOLVE_VERSAO = '0.3.0';
export const RESOLVE_PASTA_DO_PACOTE = `Lulu-DaVinci-Resolve-v${RESOLVE_VERSAO}`;
export const RESOLVE_ARQUIVO = `${RESOLVE_PASTA_DO_PACOTE}.zip`;
export const RESOLVE_CAMINHO_DO_DOWNLOAD = `/downloads/${RESOLVE_ARQUIVO}`;
export const RESOLVE_TAMANHO = '157 KB';
export const RESOLVE_COMPATIBILIDADE = 'DaVinci Resolve Studio 18, 19, 20+ · macOS e Windows';

// Pastas do SISTEMA (a pasta do usuário não serve para o Resolve).
export const RESOLVE_PASTA_INSTALADA_MACOS =
  '/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/com.produtoralumos.lulu.resolve';
export const RESOLVE_PASTA_INSTALADA_WINDOWS =
  '%PROGRAMDATA%\\Blackmagic Design\\DaVinci Resolve\\Support\\Workflow Integration Plugins\\com.produtoralumos.lulu.resolve';

export const RESOLVE_COMANDO_MACOS = 'bash instalar-macos.sh';
export const RESOLVE_COMANDO_WINDOWS = 'powershell -ExecutionPolicy Bypass -File .\\instalar-windows.ps1';
