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

const PLUGIN_ID = "com.produtoralumos.lulu.resolve";
const CHANNEL_CALL = "lulu:resolve:call";
const CHANNEL_OPEN = "lulu:open-external";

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

/** Só a tela de autorização do Lulu abre no navegador: https, host exato, sem usuário/porta, caminho /plugin/conectar. */
function isAllowedExternalUrl(value) {
  if (typeof value !== "string" || value.length > 300) return false;
  let url;
  try {
    url = new URL(value);
  } catch (error) {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.hostname !== "app.produtoralumos.com.br") return false;
  if (url.port !== "" || url.username !== "" || url.password !== "" || url.hash !== "") return false;
  if (url.pathname !== "/plugin/conectar") return false;
  const keys = Array.from(url.searchParams.keys());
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

  const state = { resolve: null, error: MSG_NO_RESOLVE, enqueue: createQueue(), native: null, window: null };

  function trusted(event) {
    return Boolean(state.window) && event.sender === state.window.webContents;
  }

  ipcMain.handle(CHANNEL_CALL, function (event, payload) {
    if (!trusted(event)) return fail("Origem não permitida.");
    return handleCall(state, payload);
  });

  ipcMain.handle(CHANNEL_OPEN, async function (event, url) {
    if (!trusted(event)) return fail("Origem não permitida.");
    if (!isAllowedExternalUrl(url)) return fail("Endereço não permitido.");
    try {
      await shell.openExternal(url);
      return ok(true);
    } catch (error) {
      return fail("Não foi possível abrir o navegador.");
    }
  });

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
  MSG_NO_RESOLVE,
  MSG_NO_TIMELINE,
  ALLOWED_METHODS: Object.keys(ALLOWED),
  nativeModuleCandidates,
  validateCall,
  isAllowedExternalUrl,
  runCall,
  createQueue,
  handleCall,
  loadNativeModule,
  connectToResolve,
};
