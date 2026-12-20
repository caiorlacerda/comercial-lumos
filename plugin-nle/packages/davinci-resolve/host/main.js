"use strict";
/*
 * Lulu Revisão — processo principal do plugin Workflow Integration do DaVinci Resolve Studio (Electron).
 *
 * CommonJS, sem dependências npm em tempo de execução: "electron" e WorkflowIntegration.node vêm do próprio Resolve.
 * Todas as chamadas da API do Resolve passam por aqui; o painel (renderer) só fala via window.luluResolve (preload.js).
 *
 * As funções de validação são puras e exportadas para os testes (rodando no Node, sem Electron).
 * O Electron só é carregado quando este arquivo roda dentro dele (process.versions.electron).
 */

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const PLUGIN_ID = "com.produtoralumos.lulu.resolve";
/** Host do Lulu (único host fora Supabase/Google que o painel acessa) e a pasta onde o Lulu publica a interface do plugin. */
const APP_HOST = "app.produtoralumos.com.br";
const PLUGIN_APP_PATH_PREFIX = "/plugin-app/";
const CHANNEL_CALL = "lulu:resolve:call";
const CHANNEL_OPEN = "lulu:open-external";
const CHANNEL_CHOOSE_FOLDER = "lulu:choose-export-folder";
const CHANNEL_SAVE_PNG = "lulu:save-png-file";
/** Lista branca de canais IPC. Qualquer outro canal não tem handler e é recusado pelo Electron. preload.js repete estes nomes (o teste confere). */
const ALLOWED_CHANNELS = [CHANNEL_CALL, CHANNEL_OPEN, CHANNEL_CHOOSE_FOLDER, CHANNEL_SAVE_PNG];

const MSG_NO_RESOLVE =
  "Não consegui conectar ao DaVinci Resolve. Reinstale o plugin pelo instalador do pacote.";
const MSG_NO_TIMELINE = "Nenhuma timeline ativa no DaVinci Resolve.";

const MACOS_NODE =
  "/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Workflow Integrations/Examples/SamplePlugin/WorkflowIntegration.node";

/** Onde procurar o módulo nativo da Blackmagic: primeiro ao lado deste arquivo (o instalador copia), depois a pasta Developer do Resolve. */
function nativeModuleCandidates(platform, env, baseDir) {
  const list = [path.join(baseDir, "WorkflowIntegration.node")];
  if (platform === "darwin") list.push(MACOS_NODE);
  if (platform === "win32") {
    const programData = (env && env.PROGRAMDATA) || "C:\\ProgramData";
    list.push(
      programData +
        "\\Blackmagic Design\\DaVinci Resolve\\Support\\Developer\\Workflow Integrations\\Examples\\SamplePlugin\\WorkflowIntegration.node"
    );
  }
  return list;
}

// ---------------------------------------------------------------------------------------------------------------------
// Validação de argumentos (pura)
// ---------------------------------------------------------------------------------------------------------------------

const PAGES = ["media", "cut", "edit", "fusion", "color", "fairlight", "deliver"];
const MARKER_COLORS = [
  "Blue", "Cyan", "Green", "Yellow", "Red", "Pink", "Purple", "Fuchsia", "Rose", "Lavender", "Sky", "Mint", "Lemon", "Sand", "Cocoa", "Cream",
];
const TIMECODE_PATTERN = /^\d{2,}:\d{2}:\d{2}[:;]\d{2,3}$/;
const SETTING_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

function isFrame(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100000000;
}
function isText(max) {
  return function (value) {
    return typeof value === "string" && value.length <= max;
  };
}
function oneOf(list) {
  return function (value) {
    return typeof value === "string" && list.indexOf(value) !== -1;
  };
}
function isDuration(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 100000000;
}

/**
 * Lista branca. scope diz em que objeto do Resolve a chamada roda (sempre buscado de novo: projeto atual → timeline atual,
 * nunca guardamos objeto do Resolve entre chamadas). args são os validadores, na ordem.
 *
 * ProjectManager.GetCurrentProject e Project.GetCurrentTimeline devolvem só true/false (existe ou não): objetos do Resolve
 * não atravessam o IPC.
 */
const ALLOWED = {
  GetProductName: { scope: "resolve", fn: "GetProductName", args: [] },
  GetVersionString: { scope: "resolve", fn: "GetVersionString", args: [] },
  GetCurrentPage: { scope: "resolve", fn: "GetCurrentPage", args: [] },
  OpenPage: { scope: "resolve", fn: "OpenPage", args: [oneOf(PAGES)] },
  "ProjectManager.GetCurrentProject": { scope: "has-project", args: [] },
  "Project.GetCurrentTimeline": { scope: "has-timeline", args: [] },
  "Project.GetSetting": { scope: "project", fn: "GetSetting", args: [function (v) { return typeof v === "string" && SETTING_PATTERN.test(v); }] },
  "Timeline.GetName": { scope: "timeline", fn: "GetName", args: [] },
  "Timeline.GetUniqueId": { scope: "timeline", fn: "GetUniqueId", args: [] },
  "Timeline.GetStartFrame": { scope: "timeline", fn: "GetStartFrame", args: [] },
  "Timeline.GetEndFrame": { scope: "timeline", fn: "GetEndFrame", args: [] },
  "Timeline.GetStartTimecode": { scope: "timeline", fn: "GetStartTimecode", args: [] },
  "Timeline.GetSetting": { scope: "timeline", fn: "GetSetting", args: [function (v) { return typeof v === "string" && SETTING_PATTERN.test(v); }] },
  "Timeline.GetCurrentTimecode": { scope: "timeline", fn: "GetCurrentTimecode", args: [] },
  "Timeline.SetCurrentTimecode": { scope: "timeline", fn: "SetCurrentTimecode", args: [function (v) { return typeof v === "string" && TIMECODE_PATTERN.test(v); }] },
  "Timeline.GetMarkers": { scope: "timeline", fn: "GetMarkers", args: [] },
  "Timeline.AddMarker": {
    scope: "timeline",
    fn: "AddMarker",
    args: [isFrame, oneOf(MARKER_COLORS), isText(200), isText(6000), isDuration, isText(2000)],
  },
  "Timeline.DeleteMarkerAtFrame": { scope: "timeline", fn: "DeleteMarkerAtFrame", args: [isFrame] },
};

/** Confere método e argumentos contra a lista branca. { ok: true, spec } ou { ok: false, error }. */
function validateCall(method, args) {
  if (typeof method !== "string" || !Object.prototype.hasOwnProperty.call(ALLOWED, method)) {
    return { ok: false, error: "Método não permitido." };
  }
  const spec = ALLOWED[method];
  if (!Array.isArray(args)) return { ok: false, error: "Argumentos inválidos." };
  if (args.length !== spec.args.length) return { ok: false, error: "Número de argumentos inválido." };
  for (let i = 0; i < spec.args.length; i += 1) {
    if (!spec.args[i](args[i])) return { ok: false, error: "Argumento " + (i + 1) + " inválido." };
  }
  return { ok: true, spec: spec };
}

/** Só duas telas do Lulu abrem no navegador: a de autorização (/plugin/conectar, com ?code opcional) e a página do plugin (/plugin). */
function isAllowedExternalUrl(value) {
  if (typeof value !== "string" || value.length > 300) return false;
  let url;
  try {
    url = new URL(value);
  } catch (error) {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.hostname !== APP_HOST) return false;
  if (url.port !== "" || url.username !== "" || url.password !== "" || url.hash !== "") return false;
  const keys = Array.from(url.searchParams.keys());
  if (url.pathname === "/plugin") return keys.length === 0 && value.indexOf("?") === -1;
  if (url.pathname !== "/plugin/conectar") return false;
  for (let i = 0; i < keys.length; i += 1) if (keys[i] !== "code") return false;
  if (keys.length > 1) return false;
  return true;
}

function ok(data) {
  return { ok: true, data: data === undefined ? null : data };
}
function fail(message) {
  return { ok: false, error: message };
}
function jsonSafe(value) {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value));
}

// ---------------------------------------------------------------------------------------------------------------------
// Rede e CSP (puro)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Política de conteúdo do painel (meta no index.html do build: vite.config.ts injeta; o painel abre por file://).
 *  - connect-src: só as Edge Functions do Supabase e o Google (envio de vídeo em https://www.googleapis.com/upload/drive/v3/...;
 *    o Drive pode responder em outro subdomínio de googleapis.com). Nada de "*" nem de http.
 *  - img-src: https qualquer (as miniaturas do vídeo vêm do host do Stream, que não é fixo), data: e blob:. Imagem não executa nada.
 *  - style-src com 'unsafe-inline': o React usa atributos style (sobreposição de desenhos, barras de progresso).
 *  - Atualização automática da interface (client/loader.js): o loader baixa o manifest e os bundles de
 *    https://app.produtoralumos.com.br/plugin-app/ (connect-src), confere o sha256 e só então executa o código a partir de um blob:
 *    criado pelo próprio painel (script-src/style-src blob:). Por isso NÃO se libera o host do Lulu em script-src nem em style-src:
 *    nenhum <script src="https://..."> externo executa; só arquivo local ou blob verificado.
 *  - Seleção de arquivo é <input type="file"> no próprio painel: o sandbox do Electron permite, nada a liberar aqui.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' blob:",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co https://*.googleapis.com https://app.produtoralumos.com.br",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join("; ");

/** Hosts https que o painel pode chamar (fetch/XHR). `*.x` casa subdomínios, nunca o domínio "colado" (evilsupabase.co). */
const NETWORK_HOST_SUFFIXES = [".supabase.co", ".googleapis.com"];

/**
 * Segunda trava (além do CSP), aplicada no processo principal em session.webRequest: pedidos http(s)/ws(s) do painel só passam
 * para os hosts acima (qualquer recurso) ou, se for imagem, para qualquer https. file:// e devtools:// nem chegam aqui.
 */
function isAllowedNetworkRequest(value, resourceType) {
  let url;
  try {
    url = new URL(String(value));
  } catch (error) {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  if (url.port !== "" && url.port !== "443") return false;
  if (resourceType === "image") return true;
  const host = url.hostname.toLowerCase();
  // Interface publicada pelo Lulu: host EXATO (sem subdomínios), só /plugin-app/ e só script, stylesheet ou fetch (manifest/bundles).
  if (host === APP_HOST) {
    return (
      url.pathname.indexOf(PLUGIN_APP_PATH_PREFIX) === 0 &&
      url.pathname.indexOf("..") === -1 &&
      (resourceType === "xhr" || resourceType === "fetch" || resourceType === "script" || resourceType === "stylesheet")
    );
  }
  return NETWORK_HOST_SUFFIXES.some(function (suffix) {
    return host.length > suffix.length && host.endsWith(suffix);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Exportar PNG para uma pasta (validação pura + serviço com dependências injetáveis)
// ---------------------------------------------------------------------------------------------------------------------

const PNG_MAX_BYTES = 50 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const FILE_NAME_MAX = 120;
const MAX_EXPORT_FOLDERS = 8;
const MAX_NAME_SUFFIX = 999;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MSG_NO_FOLDER = "Escolha a pasta de exportação de novo.";
const MSG_SAVE_FAILED = "Não consegui gravar o arquivo na pasta escolhida.";

/** Nome simples de PNG: sem caminho, sem controle, sem caractere proibido no Windows, sem arquivo oculto nem nome reservado. */
function validatePngFileName(name) {
  if (typeof name !== "string") return { ok: false, error: "Nome de arquivo inválido." };
  if (name.length === 0 || name.length > FILE_NAME_MAX) return { ok: false, error: "Nome de arquivo inválido." };
  if (!/\.png$/i.test(name)) return { ok: false, error: "O arquivo precisa terminar em .png." };
  if (name.indexOf("..") !== -1 || name.indexOf("/") !== -1 || name.indexOf("\\") !== -1) {
    return { ok: false, error: "Nome de arquivo inválido." };
  }
  for (let i = 0; i < name.length; i += 1) {
    const code = name.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return { ok: false, error: "Nome de arquivo inválido." };
  }
  if (/[<>:"|?*]/.test(name)) return { ok: false, error: "Nome de arquivo inválido." };
  if (name.charAt(0) === ".") return { ok: false, error: "Nome de arquivo inválido." };
  if (path.basename(name) !== name) return { ok: false, error: "Nome de arquivo inválido." };
  const stem = name.slice(0, -4);
  if (stem.length === 0 || /[ .]$/.test(stem) || /^\s/.test(stem) || WINDOWS_RESERVED.test(stem)) {
    return { ok: false, error: "Nome de arquivo inválido." };
  }
  return { ok: true };
}

/** base64 puro (sem "data:") → Buffer de um PNG de até 50 MB. Confere a assinatura de 8 bytes. */
function decodePngBase64(base64) {
  if (typeof base64 !== "string" || base64.length === 0) return { ok: false, error: "Imagem inválida." };
  if (base64.length > Math.ceil((PNG_MAX_BYTES * 4) / 3) + 4) return { ok: false, error: "A imagem é grande demais." };
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { ok: false, error: "Imagem inválida." };
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > PNG_MAX_BYTES) return { ok: false, error: "A imagem é grande demais." };
  if (bytes.length < PNG_SIGNATURE.length) return { ok: false, error: "Imagem inválida." };
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return { ok: false, error: "A imagem não é um PNG." };
  }
  return { ok: true, bytes: bytes };
}

/** O arquivo final tem que ser exatamente <pasta>/<nome>: sem subpasta, sem subir um nível. */
function isDirectChildOf(folder, target) {
  const relative = path.relative(path.resolve(folder), path.resolve(target));
  if (!relative || path.isAbsolute(relative)) return false;
  if (relative === ".." || relative.indexOf(".." + path.sep) === 0) return false;
  return relative.indexOf(path.sep) === -1 && relative.indexOf("/") === -1;
}

function folderDisplayName(folder) {
  const name = path.basename(folder);
  return name && name.length <= 200 ? name : "Pasta escolhida";
}

/**
 * Exportação de PNG. O painel NUNCA escolhe caminho: quem escolhe a pasta é o editor, no diálogo do sistema, e o caminho
 * fica só aqui, no processo principal (Map token -> caminho, só desta sessão). O painel recebe { token, name } (name = nome da
 * pasta, nunca o caminho completo) e depois só pede "grave este PNG nesta pasta (token)".
 *
 * Política de nome: NUNCA sobrescreve. Se `nome.png` já existe, grava `nome-2.png`, `nome-3.png`... e devolve o nome final.
 * A gravação usa a flag "wx" (falha se existir, inclusive link simbólico), então não há corrida entre checar e gravar.
 *
 * deps: { dialog, fs (com .promises), randomUUID, getWindow(): janela do painel | null }.
 */
function createExportService(deps) {
  const folders = new Map(); // token -> caminho absoluto

  function trusted(event) {
    const win = deps.getWindow();
    return Boolean(win) && Boolean(event) && event.sender === win.webContents;
  }

  async function chooseFolder(event) {
    if (!trusted(event)) return fail("Origem não permitida.");
    const win = deps.getWindow();
    try {
      const result = await deps.dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] });
      if (!result || result.canceled || !Array.isArray(result.filePaths) || typeof result.filePaths[0] !== "string") return ok(null);
      const chosen = path.resolve(result.filePaths[0]);
      let token = null;
      for (const entry of folders) if (entry[1] === chosen) token = entry[0];
      if (token === null) {
        token = deps.randomUUID();
        folders.set(token, chosen);
        while (folders.size > MAX_EXPORT_FOLDERS) folders.delete(folders.keys().next().value);
      }
      return ok({ token: token, name: folderDisplayName(chosen) });
    } catch (error) {
      return fail("Não foi possível abrir a escolha de pasta.");
    }
  }

  async function savePng(event, payload) {
    if (!trusted(event)) return fail("Origem não permitida.");
    const input = payload && typeof payload === "object" ? payload : {};
    if (typeof input.folderToken !== "string" || !folders.has(input.folderToken)) return fail(MSG_NO_FOLDER);
    const name = validatePngFileName(input.fileName);
    if (!name.ok) return fail(name.error);
    const decoded = decodePngBase64(input.base64);
    if (!decoded.ok) return fail(decoded.error);

    const folder = folders.get(input.folderToken);
    try {
      const stat = await deps.fs.promises.stat(folder);
      if (!stat.isDirectory()) return fail(MSG_NO_FOLDER);
    } catch (error) {
      return fail(MSG_NO_FOLDER);
    }

    const stem = input.fileName.slice(0, -4);
    const extension = input.fileName.slice(-4);
    for (let attempt = 1; attempt <= MAX_NAME_SUFFIX; attempt += 1) {
      const finalName = attempt === 1 ? input.fileName : stem + "-" + attempt + extension;
      if (finalName.length > FILE_NAME_MAX + 6) return fail(MSG_SAVE_FAILED);
      const target = path.join(folder, finalName);
      if (!isDirectChildOf(folder, target)) return fail("Nome de arquivo inválido.");
      try {
        await deps.fs.promises.writeFile(target, decoded.bytes, { flag: "wx" });
        return ok({ fileName: finalName });
      } catch (error) {
        if (error && error.code === "EEXIST") continue;
        return fail(MSG_SAVE_FAILED);
      }
    }
    return fail("Já existem arquivos demais com esse nome na pasta.");
  }

  return { chooseFolder: chooseFolder, savePng: savePng, folderCount: function () { return folders.size; } };
}

// ---------------------------------------------------------------------------------------------------------------------
// Execução (precisa do Resolve)
// ---------------------------------------------------------------------------------------------------------------------

/** Roda UMA chamada já validada contra o objeto do Resolve. `resolve` é o objeto devolvido por GetResolve(). */
async function runCall(resolve, spec, args) {
  if (!resolve) throw new Error(MSG_NO_RESOLVE);
  if (spec.scope === "resolve") return resolve[spec.fn].apply(resolve, args);

  const manager = await resolve.GetProjectManager();
  const project = manager ? await manager.GetCurrentProject() : null;
  if (spec.scope === "has-project") return Boolean(project);
  if (!project) throw new Error("Nenhum projeto aberto no DaVinci Resolve.");
  if (spec.scope === "project") return project[spec.fn].apply(project, args);

  const timeline = await project.GetCurrentTimeline();
  if (spec.scope === "has-timeline") return Boolean(timeline);
  if (!timeline) throw new Error(MSG_NO_TIMELINE);
  return timeline[spec.fn].apply(timeline, args);
}

/** Fila: as operações de timeline rodam uma por vez, na ordem em que chegaram. */
function createQueue() {
  let tail = Promise.resolve();
  return function enqueue(task) {
    const run = tail.then(task, task);
    tail = run.then(function () {}, function () {});
    return run;
  };
}

/** Trata um pedido de lulu:resolve:call do começo ao fim e devolve o envelope. */
async function handleCall(state, payload) {
  const input = payload && typeof payload === "object" ? payload : {};
  const checked = validateCall(input.method, input.args);
  if (!checked.ok) return fail(checked.error);
  if (!state.resolve) return fail(state.error || MSG_NO_RESOLVE);
  try {
    const value = await state.enqueue(function () {
      return runCall(state.resolve, checked.spec, input.args);
    });
    return ok(jsonSafe(value));
  } catch (error) {
    return fail(error && error.message ? String(error.message) : "O DaVinci Resolve recusou o comando.");
  }
}

function loadNativeModule(candidates, load, exists) {
  for (let i = 0; i < candidates.length; i += 1) {
    try {
      if (!exists(candidates[i])) continue;
      return load(candidates[i]);
    } catch (error) {
      /* tenta o próximo */
    }
  }
  return null;
}

async function connectToResolve(native) {
  if (!native) return { resolve: null, error: MSG_NO_RESOLVE };
  try {
    const initialized = await Promise.resolve(
      native.InitializePromise ? native.InitializePromise(PLUGIN_ID) : native.Initialize(PLUGIN_ID)
    );
    if (!initialized) return { resolve: null, error: MSG_NO_RESOLVE };
    const resolve = await Promise.resolve(native.GetResolvePromise ? native.GetResolvePromise() : native.GetResolve());
    if (!resolve) return { resolve: null, error: MSG_NO_RESOLVE };
    return { resolve: resolve, error: null };
  } catch (error) {
    return { resolve: null, error: MSG_NO_RESOLVE };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Janela (só dentro do Electron)
// ---------------------------------------------------------------------------------------------------------------------

function start() {
  const electron = require("electron");
  const app = electron.app;
  const BrowserWindow = electron.BrowserWindow;
  const ipcMain = electron.ipcMain;
  const shell = electron.shell;
  const dialog = electron.dialog;

  const state = { resolve: null, error: MSG_NO_RESOLVE, enqueue: createQueue(), native: null, window: null };

  function trusted(event) {
    return Boolean(state.window) && event.sender === state.window.webContents;
  }

  const exportService = createExportService({
    dialog: dialog,
    fs: fs,
    randomUUID: crypto.randomUUID,
    getWindow: function () {
      return state.window;
    },
  });

  // Todos os canais passam por esta tabela; só entram os da lista branca ALLOWED_CHANNELS.
  const handlers = {};
  handlers[CHANNEL_CALL] = function (event, payload) {
    if (!trusted(event)) return fail("Origem não permitida.");
    return handleCall(state, payload);
  };
  handlers[CHANNEL_OPEN] = async function (event, url) {
    if (!trusted(event)) return fail("Origem não permitida.");
    if (!isAllowedExternalUrl(url)) return fail("Endereço não permitido.");
    try {
      await shell.openExternal(url);
      return ok(true);
    } catch (error) {
      return fail("Não foi possível abrir o navegador.");
    }
  };
  handlers[CHANNEL_CHOOSE_FOLDER] = function (event) {
    return exportService.chooseFolder(event);
  };
  handlers[CHANNEL_SAVE_PNG] = function (event, payload) {
    return exportService.savePng(event, payload);
  };
  Object.keys(handlers).forEach(function (channel) {
    if (ALLOWED_CHANNELS.indexOf(channel) === -1) throw new Error("Canal IPC fora da lista branca: " + channel);
    ipcMain.handle(channel, handlers[channel]);
  });

  // Trava de rede do painel (além do CSP do index.html): só os hosts de isAllowedNetworkRequest. file:// não passa por aqui.
  function installNetworkFilter() {
    const session = electron.session && electron.session.defaultSession;
    if (!session || !session.webRequest) return;
    session.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, function (details, callback) {
      callback({ cancel: !isAllowedNetworkRequest(details.url, details.resourceType) });
    });
  }

  function createWindow() {
    const win = new BrowserWindow({
      width: 460,
      height: 820,
      minWidth: 360,
      minHeight: 600,
      title: "Lulu Revisão",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    state.window = win;
    // Nunca navega para fora do painel nem abre janela nova: links externos só pelo canal lulu:open-external.
    win.webContents.on("will-navigate", function (event) {
      event.preventDefault();
    });
    win.webContents.setWindowOpenHandler(function () {
      return { action: "deny" };
    });
    win.on("closed", function () {
      state.window = null;
    });
    win.loadFile(path.join(__dirname, "client", "index.html"));
  }

  app.whenReady().then(async function () {
    installNetworkFilter();
    state.native = loadNativeModule(
      nativeModuleCandidates(process.platform, process.env, __dirname),
      function (file) {
        return require(file);
      },
      fs.existsSync
    );
    const connection = await connectToResolve(state.native);
    state.resolve = connection.resolve;
    state.error = connection.error;
    createWindow();
  });

  app.on("window-all-closed", function () {
    try {
      if (state.native && state.native.CleanUp) state.native.CleanUp();
    } catch (error) {
      /* saindo mesmo assim */
    }
    app.quit();
  });
}

if (process.versions && process.versions.electron) start();

module.exports = {
  PLUGIN_ID,
  CHANNEL_CALL,
  CHANNEL_OPEN,
  CHANNEL_CHOOSE_FOLDER,
  CHANNEL_SAVE_PNG,
  ALLOWED_CHANNELS,
  CONTENT_SECURITY_POLICY,
  PNG_MAX_BYTES,
  MSG_NO_RESOLVE,
  MSG_NO_TIMELINE,
  ALLOWED_METHODS: Object.keys(ALLOWED),
  nativeModuleCandidates,
  validateCall,
  isAllowedExternalUrl,
  isAllowedNetworkRequest,
  validatePngFileName,
  decodePngBase64,
  isDirectChildOf,
  createExportService,
  runCall,
  createQueue,
  handleCall,
  loadNativeModule,
  connectToResolve,
};
