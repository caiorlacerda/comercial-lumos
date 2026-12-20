import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import type * as Host from "../host/main";

const host = createRequire(import.meta.url)("../host/main.js") as typeof Host;

describe("lista branca do IPC", () => {
  it("aceita só os métodos da lista", () => {
    expect([...host.ALLOWED_METHODS].sort()).toEqual(
      [
        "GetProductName", "GetVersionString", "GetCurrentPage", "OpenPage", "ProjectManager.GetCurrentProject",
        "Project.GetCurrentTimeline", "Project.GetSetting", "Timeline.GetName", "Timeline.GetUniqueId", "Timeline.GetStartFrame",
        "Timeline.GetEndFrame", "Timeline.GetStartTimecode", "Timeline.GetSetting", "Timeline.GetCurrentTimecode",
        "Timeline.SetCurrentTimecode", "Timeline.GetMarkers", "Timeline.AddMarker", "Timeline.DeleteMarkerAtFrame",
      ].sort(),
    );
    expect(host.validateCall("Timeline.GetMarkers", []).ok).toBe(true);
    expect(host.validateCall("GetCurrentPage", []).ok).toBe(true);
  });

  it("recusa método fora da lista, inclusive os que existem na API do Resolve", () => {
    for (const method of [
      "Timeline.DeleteMarkersByColor", "ProjectManager.DeleteProject", "Project.SaveAs", "Quit", "GetResolve",
      "Timeline.Export", "constructor", "__proto__", "toString", "hasOwnProperty", "", "timeline.getname", "Timeline.GetName ", undefined, null, 42, {},
    ]) {
      const result = host.validateCall(method, []);
      expect(result.ok).toBe(false);
    }
  });

  it("valida a quantidade e o tipo dos argumentos", () => {
    expect(host.validateCall("Timeline.GetName", [1]).ok).toBe(false);
    expect(host.validateCall("Timeline.GetName", "x").ok).toBe(false);
    expect(host.validateCall("Timeline.GetName", undefined).ok).toBe(false);
    expect(host.validateCall("Timeline.DeleteMarkerAtFrame", [96]).ok).toBe(true);
    expect(host.validateCall("Timeline.DeleteMarkerAtFrame", ["96"]).ok).toBe(false);
    expect(host.validateCall("Timeline.DeleteMarkerAtFrame", [-1]).ok).toBe(false);
    expect(host.validateCall("Timeline.DeleteMarkerAtFrame", [1.5]).ok).toBe(false);
    expect(host.validateCall("OpenPage", ["edit"]).ok).toBe(true);
    expect(host.validateCall("OpenPage", ["../../x"]).ok).toBe(false);
    expect(host.validateCall("Timeline.SetCurrentTimecode", ["01:00:00:00"]).ok).toBe(true);
    expect(host.validateCall("Timeline.SetCurrentTimecode", ["01:00:00;00"]).ok).toBe(true);
    expect(host.validateCall("Timeline.SetCurrentTimecode", ["amanhã"]).ok).toBe(false);
    expect(host.validateCall("Timeline.GetSetting", ["timelineFrameRate"]).ok).toBe(true);
    expect(host.validateCall("Timeline.GetSetting", ["a b"]).ok).toBe(false);
    expect(host.validateCall("Project.GetSetting", [{}]).ok).toBe(false);
  });

  it("AddMarker: tipos, cor conhecida e limites de texto", () => {
    const good = [96, "Green", "[OK] Ana", "nota\n[lulu:a]", 1, "lulu:a"];
    expect(host.validateCall("Timeline.AddMarker", good).ok).toBe(true);
    expect(host.validateCall("Timeline.AddMarker", [96, "Laranja", "n", "x", 1, "lulu:a"]).ok).toBe(false);
    expect(host.validateCall("Timeline.AddMarker", [96.5, "Green", "n", "x", 1, "c"]).ok).toBe(false);
    expect(host.validateCall("Timeline.AddMarker", [96, "Green", 5, "x", 1, "c"]).ok).toBe(false);
    expect(host.validateCall("Timeline.AddMarker", [96, "Green", "n", "x", 0, "c"]).ok).toBe(false);
    expect(host.validateCall("Timeline.AddMarker", [96, "Green", "n".repeat(201), "x", 1, "c"]).ok).toBe(false);
    expect(host.validateCall("Timeline.AddMarker", [96, "Green", "n", "x".repeat(6001), 1, "c"]).ok).toBe(false);
    expect(host.validateCall("Timeline.AddMarker", good.slice(0, 5)).ok).toBe(false);
    expect(host.validateCall("Timeline.AddMarker", [...good, "extra"]).ok).toBe(false);
  });
});

describe("abrir no navegador", () => {
  it("só https://app.produtoralumos.com.br/plugin/conectar (?code opcional) e https://app.produtoralumos.com.br/plugin", () => {
    expect(host.isAllowedExternalUrl("https://app.produtoralumos.com.br/plugin/conectar?code=LULU-7K3P")).toBe(true);
    expect(host.isAllowedExternalUrl("https://app.produtoralumos.com.br/plugin/conectar")).toBe(true);
    expect(host.isAllowedExternalUrl("https://app.produtoralumos.com.br/plugin")).toBe(true);
  });

  it("recusa http, outro host, host parecido, usuário na URL, porta, outro caminho e outros parâmetros", () => {
    for (const url of [
      "http://app.produtoralumos.com.br/plugin/conectar?code=LULU-7K3P",
      "https://example.com/plugin/conectar?code=LULU-7K3P",
      "https://app.produtoralumos.com.br.evil.com/plugin/conectar",
      "https://evilapp.produtoralumos.com.br/plugin/conectar",
      "https://app.produtoralumos.com.br@evil.com/plugin/conectar",
      "https://user:pass@app.produtoralumos.com.br/plugin/conectar",
      "https://app.produtoralumos.com.br:8443/plugin/conectar",
      "https://app.produtoralumos.com.br/plugin/",
      "https://app.produtoralumos.com.br/plugin?x=1",
      "https://app.produtoralumos.com.br/plugin?",
      "https://app.produtoralumos.com.br/plugin#x",
      "https://app.produtoralumos.com.br/plugin-app/manifest.json",
      "https://app.produtoralumos.com.br:8443/plugin",
      "https://user:pass@app.produtoralumos.com.br/plugin",
      "https://evilapp.produtoralumos.com.br/plugin",
      "http://app.produtoralumos.com.br/plugin",
      "https://app.produtoralumos.com.br/plugin/conectar/outra",
      "https://app.produtoralumos.com.br/login",
      "https://app.produtoralumos.com.br/plugin/conectar?code=LULU-7K3P&next=https://evil.com",
      "https://app.produtoralumos.com.br/plugin/conectar?x=1",
      "https://app.produtoralumos.com.br/plugin/conectar#x",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "//app.produtoralumos.com.br/plugin/conectar",
      "app.produtoralumos.com.br/plugin/conectar",
      "",
      null,
      undefined,
      42,
    ]) {
      expect(host.isAllowedExternalUrl(url)).toBe(false);
    }
  });
});

describe("execução e fila", () => {
  function fakeNative() {
    const calls: string[] = [];
    const timeline = {
      GetName: () => (calls.push("GetName"), "Minha timeline"),
      AddMarker: (...args: unknown[]) => (calls.push(`AddMarker:${String(args[0])}`), true),
      GetMarkers: () => ({ "96.0": { color: "Blue", duration: 1, note: "n", name: "m", customData: "lulu:a" } }),
    };
    const project = { GetCurrentTimeline: () => timeline, GetSetting: (n: string) => (n === "timelineFrameRate" ? "24" : "") };
    const manager = { GetCurrentProject: () => project };
    const resolve = { GetProjectManager: () => manager, GetCurrentPage: () => "edit", GetProductName: () => "DaVinci Resolve Studio" };
    return { calls, resolve };
  }

  it("executa chamadas válidas e devolve o envelope", async () => {
    const { resolve } = fakeNative();
    const state = { resolve, error: null, enqueue: host.createQueue() };
    expect(await host.handleCall(state, { method: "Timeline.GetName", args: [] })).toEqual({ ok: true, data: "Minha timeline" });
    expect(await host.handleCall(state, { method: "ProjectManager.GetCurrentProject", args: [] })).toEqual({ ok: true, data: true });
    expect(await host.handleCall(state, { method: "Project.GetCurrentTimeline", args: [] })).toEqual({ ok: true, data: true });
    expect(await host.handleCall(state, { method: "Project.GetSetting", args: ["timelineFrameRate"] })).toEqual({ ok: true, data: "24" });
    expect(await host.handleCall(state, { method: "GetCurrentPage", args: [] })).toEqual({ ok: true, data: "edit" });
    const markers = await host.handleCall(state, { method: "Timeline.GetMarkers", args: [] });
    expect(markers).toEqual({ ok: true, data: { "96.0": { color: "Blue", duration: 1, note: "n", name: "m", customData: "lulu:a" } } });
  });

  it("recusa na validação sem tocar no Resolve", async () => {
    const { resolve, calls } = fakeNative();
    const state = { resolve, error: null, enqueue: host.createQueue() };
    expect(await host.handleCall(state, { method: "Timeline.DeleteMarkersByColor", args: ["Blue"] })).toMatchObject({ ok: false });
    expect(await host.handleCall(state, { method: "Timeline.AddMarker", args: ["x"] })).toMatchObject({ ok: false });
    expect(await host.handleCall(state, null)).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });

  it("sem módulo do Resolve responde a mensagem de reinstalar, sem derrubar nada", async () => {
    const state = { resolve: null, error: host.MSG_NO_RESOLVE, enqueue: host.createQueue() };
    expect(await host.handleCall(state, { method: "GetProductName", args: [] })).toEqual({ ok: false, error: host.MSG_NO_RESOLVE });
    expect(host.MSG_NO_RESOLVE).toBe("Não consegui conectar ao DaVinci Resolve. Reinstale o plugin pelo instalador do pacote.");
    expect(await host.connectToResolve(null)).toEqual({ resolve: null, error: host.MSG_NO_RESOLVE });
    expect(host.loadNativeModule(["/nao/existe.node"], () => { throw new Error("x"); }, () => false)).toBeNull();
  });

  it("operações de timeline rodam uma por vez, na ordem", async () => {
    const order: string[] = [];
    const queue = host.createQueue();
    const slow = (name: string, wait: number) =>
      queue(async () => {
        order.push(`começa ${name}`);
        await new Promise((r) => setTimeout(r, wait));
        order.push(`termina ${name}`);
      });
    await Promise.all([slow("a", 30), slow("b", 1), slow("c", 10)]);
    expect(order).toEqual(["começa a", "termina a", "começa b", "termina b", "começa c", "termina c"]);
  });

  it("o erro de uma chamada não trava a fila", async () => {
    const queue = host.createQueue();
    await expect(queue(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(queue(async () => 7)).resolves.toBe(7);
  });

  it("InitializePromise/GetResolvePromise quando existem; senão Initialize/GetResolve", async () => {
    const fallback = { Initialize: (id: string) => id === host.PLUGIN_ID, GetResolve: () => ({ x: 1 }) };
    expect(await host.connectToResolve(fallback)).toEqual({ resolve: { x: 1 }, error: null });
    const modern = { InitializePromise: async (id: string) => id === host.PLUGIN_ID, GetResolvePromise: async () => ({ y: 2 }) };
    expect(await host.connectToResolve(modern)).toEqual({ resolve: { y: 2 }, error: null });
    expect(await host.connectToResolve({ Initialize: () => false, GetResolve: () => ({}) })).toMatchObject({ resolve: null });
  });

  it("procura o módulo nativo ao lado do main.js e depois na pasta Developer do Resolve", () => {
    const mac = host.nativeModuleCandidates("darwin", {}, "/x/plugin");
    expect(mac[0]).toBe("/x/plugin/WorkflowIntegration.node");
    expect(mac[1]).toBe("/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Workflow Integrations/Examples/SamplePlugin/WorkflowIntegration.node");
    const win = host.nativeModuleCandidates("win32", { PROGRAMDATA: "D:\\Dados" }, "C:\\p");
    expect(win[1]).toBe("D:\\Dados\\Blackmagic Design\\DaVinci Resolve\\Support\\Developer\\Workflow Integrations\\Examples\\SamplePlugin\\WorkflowIntegration.node");
    expect(host.PLUGIN_ID).toBe("com.produtoralumos.lulu.resolve");
  });
});


// ---------------------------------------------------------------------------------------------------------------------
// Canais novos: escolher pasta e gravar PNG
// ---------------------------------------------------------------------------------------------------------------------

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const pngBytes = (extra = "corpo") => Buffer.concat([PNG_HEAD, Buffer.from(extra)]);
const png64 = (extra?: string) => pngBytes(extra).toString("base64");

const temporarios: string[] = [];
function novaPasta(nome = "exportar"): string {
  const base = mkdtempSync(path.join(tmpdir(), "lulu-resolve-"));
  temporarios.push(base);
  const pasta = path.join(base, nome);
  mkdirSync(pasta);
  return pasta;
}
afterEach(() => {
  while (temporarios.length) rmSync(temporarios.pop()!, { recursive: true, force: true });
});

function setupExport(pasta: string | null, opts: { canceled?: boolean } = {}) {
  const sender = { id: "painel" };
  const outro = { id: "outro-webcontents" };
  const dialogCalls: Array<{ win: unknown; options: unknown }> = [];
  let window: { webContents: unknown } | null = { webContents: sender };
  const service = host.createExportService({
    dialog: {
      showOpenDialog: async (win, options) => {
        dialogCalls.push({ win, options });
        return opts.canceled || pasta === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [pasta] };
      },
    },
    fs,
    randomUUID: () => crypto.randomUUID(),
    getWindow: () => window,
  });
  return { service, sender, outro, dialogCalls, closeWindow: () => (window = null) };
}

describe("canais IPC", () => {
  it("a lista branca tem exatamente os 4 canais e main.js só registra esses", () => {
    expect([...host.ALLOWED_CHANNELS].sort()).toEqual(
      ["lulu:choose-export-folder", "lulu:open-external", "lulu:resolve:call", "lulu:save-png-file"].sort(),
    );
    expect(host.CHANNEL_CHOOSE_FOLDER).toBe("lulu:choose-export-folder");
    expect(host.CHANNEL_SAVE_PNG).toBe("lulu:save-png-file");
    const fonte = readFileSync(path.join(__dirname, "../host/main.js"), "utf8");
    const registrados = [...fonte.matchAll(/handlers\[(CHANNEL_[A-Z_]+)\]\s*=/g)].map((m) => m[1]).sort();
    expect(registrados).toEqual(["CHANNEL_CALL", "CHANNEL_CHOOSE_FOLDER", "CHANNEL_OPEN", "CHANNEL_SAVE_PNG"]);
    expect(fonte).not.toMatch(/ipcMain\.(on|handle)\(\s*["'`]/);
  });

  it("janela mantém contextIsolation, sandbox e sem nodeIntegration; navegação e janela nova bloqueadas", () => {
    const fonte = readFileSync(path.join(__dirname, "../host/main.js"), "utf8");
    expect(fonte).toMatch(/contextIsolation:\s*true/);
    expect(fonte).toMatch(/nodeIntegration:\s*false/);
    expect(fonte).toMatch(/sandbox:\s*true/);
    expect(fonte).toMatch(/will-navigate[\s\S]*preventDefault/);
    expect(fonte).toMatch(/setWindowOpenHandler[\s\S]*action:\s*"deny"/);
  });

  it("o preload só expõe as funções previstas, cada uma num canal da lista branca", async () => {
    const invocados: Array<{ channel: string; args: unknown[] }> = [];
    let exposto: Record<string, unknown> | null = null;
    let nome = "";
    const electron = {
      contextBridge: { exposeInMainWorld: (n: string, api: Record<string, unknown>) => ((nome = n), (exposto = api)) },
      ipcRenderer: { invoke: async (channel: string, ...args: unknown[]) => (invocados.push({ channel, args }), { ok: true, data: null }) },
    };
    const fonte = readFileSync(path.join(__dirname, "../host/preload.js"), "utf8");
    vm.runInNewContext(fonte, { require: (id: string) => (id === "electron" ? electron : (() => { throw new Error(`require ${id}`); })()) });
    expect(nome).toBe("luluResolve");
    expect(Object.keys(exposto!).sort()).toEqual(["call", "chooseExportFolder", "isResolve", "openExternal", "savePngFile"]);
    const api = exposto as unknown as {
      call: (m: string, a: unknown[]) => Promise<unknown>;
      openExternal: (u: string) => Promise<unknown>;
      chooseExportFolder: () => Promise<unknown>;
      savePngFile: (t: string, n: string, b: string) => Promise<unknown>;
    };
    await api.call("GetProductName", []);
    await api.openExternal("https://app.produtoralumos.com.br/plugin/conectar");
    await api.chooseExportFolder();
    await api.savePngFile("tok", "a.png", "AAAA");
    expect(invocados.map((i) => i.channel).sort()).toEqual([...host.ALLOWED_CHANNELS].sort());
    expect(invocados.find((i) => i.channel === host.CHANNEL_SAVE_PNG)?.args).toEqual([{ folderToken: "tok", fileName: "a.png", base64: "AAAA" }]);
    // O renderer não ganha nada além das funções: nem require, nem ipcRenderer, nem fs.
    expect(Object.values(exposto!).every((v) => typeof v === "function" || v === true)).toBe(true);
  });
});

describe("escolher pasta de exportação", () => {
  it("abre o diálogo na janela do painel só com openDirectory/createDirectory e devolve só { token, name }", async () => {
    const pasta = novaPasta("Revisao Cliente");
    const { service, sender, dialogCalls } = setupExport(pasta);
    const result = (await service.chooseFolder({ sender })) as { ok: true; data: { token: string; name: string } };
    expect(result.ok).toBe(true);
    expect(Object.keys(result.data).sort()).toEqual(["name", "token"]);
    expect(result.data.name).toBe("Revisao Cliente");
    expect(result.data.token).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(result)).not.toContain(path.dirname(pasta));
    expect(dialogCalls).toHaveLength(1);
    expect(dialogCalls[0]!.options).toEqual({ properties: ["openDirectory", "createDirectory"] });
    expect((dialogCalls[0]!.win as { webContents: unknown }).webContents).toBe(sender);
  });

  it("cancelar devolve null; a mesma pasta reaproveita o token; limite de pastas guardadas", async () => {
    const cancel = setupExport(null, { canceled: true });
    expect(await cancel.service.chooseFolder({ sender: cancel.sender })).toEqual({ ok: true, data: null });

    const pasta = novaPasta();
    const { service, sender } = setupExport(pasta);
    const a = (await service.chooseFolder({ sender })) as { data: { token: string } };
    const b = (await service.chooseFolder({ sender })) as { data: { token: string } };
    expect(a.data.token).toBe(b.data.token);
    expect(service.folderCount()).toBe(1);

    let n = 0;
    const base = mkdtempSync(path.join(tmpdir(), "lulu-resolve-"));
    temporarios.push(base);
    const winSender = {};
    const muitas = host.createExportService({
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [path.join(base, `p${(n += 1)}`)] }) },
      fs,
      randomUUID: () => crypto.randomUUID(),
      getWindow: () => ({ webContents: winSender }),
    });
    const primeira = (await muitas.chooseFolder({ sender: winSender })) as { data: { token: string } };
    for (let i = 0; i < 20; i += 1) await muitas.chooseFolder({ sender: winSender });
    expect(muitas.folderCount()).toBeLessThanOrEqual(8);
    // O token mais antigo foi descartado.
    expect(await muitas.savePng({ sender: winSender }, { folderToken: primeira.data.token, fileName: "a.png", base64: png64() })).toMatchObject({ ok: false });
  });

  it("recusa remetente que não é o painel e janela já fechada", async () => {
    const { service, outro, sender, dialogCalls, closeWindow } = setupExport(novaPasta());
    expect(await service.chooseFolder({ sender: outro })).toMatchObject({ ok: false });
    expect(await service.chooseFolder(undefined as never)).toMatchObject({ ok: false });
    closeWindow();
    expect(await service.chooseFolder({ sender })).toMatchObject({ ok: false });
    expect(dialogCalls).toHaveLength(0);
  });
});

describe("nome do arquivo PNG", () => {
  it("aceita nomes simples (.png em minúsculas ou maiúsculas)", () => {
    for (const nome of ["00-01-12-04_ana-corte.png", "a.png", "FOTO.PNG", "comentario-2.Png", "x y.png", "ação.png"]) {
      expect(host.validatePngFileName(nome).ok).toBe(true);
    }
  });

  it("recusa caminho, controle, vazio, não-string, sem .png, só .png, oculto, reservado e longo", () => {
    const ruins: unknown[] = [
      "../x.png", "..\\x.png", "a/b.png", "a\\b.png", "/etc/passwd.png", "C:\\x.png", "a..b.png", "sem-extensao", "x.jpg", "x.png.exe", ".png", "x.png ",
      "a\u0000b.png", "a\nb.png", "a\tb.png", "a\u007fb.png", "", " .png", ".oculto.png", "con.png", "NUL.png", "com1.png", "lpt9.PNG", "nome .png", "nome..png", 'a"b.png', "a:b.png", "a*b.png", "a?b.png", "a<b.png", "a|b.png",
      undefined, null, 42, {}, ["a.png"], "a".repeat(117) + ".png", "a".repeat(5000) + ".png",
    ];
    for (const nome of ruins) expect(host.validatePngFileName(nome).ok, String(nome)).toBe(false);
    expect(host.validatePngFileName("a".repeat(116) + ".png").ok).toBe(true);
  });

  it("isDirectChildOf só aceita arquivo direto na pasta", () => {
    const pasta = path.resolve("/tmp/pasta-x");
    expect(host.isDirectChildOf(pasta, path.join(pasta, "a.png"))).toBe(true);
    expect(host.isDirectChildOf(pasta, path.join(pasta, "sub", "a.png"))).toBe(false);
    expect(host.isDirectChildOf(pasta, path.join(pasta, "..", "a.png"))).toBe(false);
    expect(host.isDirectChildOf(pasta, path.join(pasta, "..", "pasta-x-outra", "a.png"))).toBe(false);
    expect(host.isDirectChildOf(pasta, pasta)).toBe(false);
    expect(host.isDirectChildOf(pasta, path.resolve("/etc/passwd"))).toBe(false);
  });
});

describe("conteúdo do PNG", () => {
  it("confere base64, assinatura e tamanho", () => {
    expect(host.decodePngBase64(png64()).ok).toBe(true);
    for (const ruim of [undefined, null, 42, "", "não é base64!", "AAAA=A", "ab", `data:image/png;base64,${png64()}`, Buffer.from("GIF89a-qualquer-coisa").toString("base64"), Buffer.from("PNG").toString("base64")]) {
      expect(host.decodePngBase64(ruim).ok, String(ruim)).toBe(false);
    }
    const grande = Buffer.concat([PNG_HEAD, Buffer.alloc(host.PNG_MAX_BYTES + 1)]).toString("base64");
    expect(host.decodePngBase64(grande)).toMatchObject({ ok: false });
    const limite = Buffer.concat([PNG_HEAD, Buffer.alloc(host.PNG_MAX_BYTES - PNG_HEAD.length)]).toString("base64");
    expect(host.decodePngBase64(limite).ok).toBe(true);
  });
});

describe("gravar PNG na pasta escolhida", () => {
  async function escolher(pasta: string) {
    const ctx = setupExport(pasta);
    const chosen = (await ctx.service.chooseFolder({ sender: ctx.sender })) as { data: { token: string; name: string } };
    return { ...ctx, token: chosen.data.token };
  }

  it("grava dentro da pasta com os bytes certos e devolve o nome final", async () => {
    const pasta = novaPasta();
    const { service, sender, token } = await escolher(pasta);
    const result = await service.savePng({ sender }, { folderToken: token, fileName: "00-00-01-00_ana.png", base64: png64("um") });
    expect(result).toEqual({ ok: true, data: { fileName: "00-00-01-00_ana.png" } });
    expect(readdirSync(pasta)).toEqual(["00-00-01-00_ana.png"]);
    expect(readFileSync(path.join(pasta, "00-00-01-00_ana.png"))).toEqual(pngBytes("um"));
  });

  it("nunca sobrescreve: nome existente vira nome-2.png, nome-3.png", async () => {
    const pasta = novaPasta();
    writeFileSync(path.join(pasta, "a.png"), "ARQUIVO DO EDITOR");
    const { service, sender, token } = await escolher(pasta);
    const r1 = await service.savePng({ sender }, { folderToken: token, fileName: "a.png", base64: png64("novo1") });
    const r2 = await service.savePng({ sender }, { folderToken: token, fileName: "a.png", base64: png64("novo2") });
    const r3 = await service.savePng({ sender }, { folderToken: token, fileName: "A.PNG", base64: png64("novo3") });
    expect(r1).toEqual({ ok: true, data: { fileName: "a-2.png" } });
    expect(r2).toEqual({ ok: true, data: { fileName: "a-3.png" } });
    // Disco que ignora maiúsculas (macOS/Windows) acusa o conflito e gera "A-4.PNG"; disco que distingue grava "A.PNG". Nunca sobrescreve.
    expect(["A.PNG", "A-4.PNG"]).toContain((r3 as { data: { fileName: string } }).data.fileName);
    expect(readFileSync(path.join(pasta, "a.png"), "utf8")).toBe("ARQUIVO DO EDITOR");
    expect(readFileSync(path.join(pasta, "a-2.png"))).toEqual(pngBytes("novo1"));
    expect(readFileSync(path.join(pasta, "a-3.png"))).toEqual(pngBytes("novo2"));
  });

  it("gravações em paralelo com o mesmo nome não se atropelam", async () => {
    const pasta = novaPasta();
    const { service, sender, token } = await escolher(pasta);
    const resultados = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => service.savePng({ sender }, { folderToken: token, fileName: "x.png", base64: png64(`corpo${n}`) })),
    );
    const nomes = resultados.map((r) => (r as { data: { fileName: string } }).data.fileName).sort();
    expect(new Set(nomes).size).toBe(5);
    expect(readdirSync(pasta)).toHaveLength(5);
  });

  it("token desconhecido ou pasta nunca escolhida: erro e nada gravado", async () => {
    const pasta = novaPasta();
    const { service, sender } = setupExport(pasta); // nunca chamou chooseFolder
    for (const folderToken of ["inexistente", "", pasta, "../..", undefined, null, 7]) {
      const r = await service.savePng({ sender }, { folderToken, fileName: "a.png", base64: png64() });
      expect(r).toMatchObject({ ok: false });
    }
    expect(readdirSync(pasta)).toEqual([]);
  });

  it("recusa nome inválido, PNG sem assinatura e tamanho excessivo sem gravar nada", async () => {
    const pasta = novaPasta();
    const { service, sender, token } = await escolher(pasta);
    for (const fileName of ["../x.png", "a/b.png", "a\\b.png", "x", ".png", "a\u0001.png", "", 5, undefined, "a".repeat(200) + ".png"]) {
      expect(await service.savePng({ sender }, { folderToken: token, fileName, base64: png64() }), String(fileName)).toMatchObject({ ok: false });
    }
    expect(await service.savePng({ sender }, { folderToken: token, fileName: "a.png", base64: Buffer.from("não sou png").toString("base64") })).toMatchObject({ ok: false });
    expect(await service.savePng({ sender }, { folderToken: token, fileName: "a.png", base64: 123 })).toMatchObject({ ok: false });
    const grande = Buffer.concat([PNG_HEAD, Buffer.alloc(host.PNG_MAX_BYTES + 1)]).toString("base64");
    expect(await service.savePng({ sender }, { folderToken: token, fileName: "a.png", base64: grande })).toMatchObject({ ok: false });
    expect(await service.savePng({ sender }, null)).toMatchObject({ ok: false });
    expect(await service.savePng({ sender }, "texto")).toMatchObject({ ok: false });
    expect(readdirSync(pasta)).toEqual([]);
  });

  it("recusa remetente que não é a janela do painel", async () => {
    const pasta = novaPasta();
    const { service, sender, outro, token } = await escolher(pasta);
    expect(await service.savePng({ sender: outro }, { folderToken: token, fileName: "a.png", base64: png64() })).toMatchObject({ ok: false });
    expect(await service.savePng({ sender: undefined }, { folderToken: token, fileName: "a.png", base64: png64() })).toMatchObject({ ok: false });
    expect(readdirSync(pasta)).toEqual([]);
    expect(await service.savePng({ sender }, { folderToken: token, fileName: "a.png", base64: png64() })).toMatchObject({ ok: true });
  });

  it("pasta apagada depois de escolhida: pede para escolher de novo", async () => {
    const pasta = novaPasta();
    const { service, sender, token } = await escolher(pasta);
    rmSync(pasta, { recursive: true });
    expect(await service.savePng({ sender }, { folderToken: token, fileName: "a.png", base64: png64() })).toMatchObject({
      ok: false,
      error: "Escolha a pasta de exportação de novo.",
    });
  });

  it("erro de disco vira mensagem genérica, sem caminho", async () => {
    const pasta = novaPasta();
    const sender = {};
    const service = host.createExportService({
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [pasta] }) },
      fs: { promises: { ...fs.promises, writeFile: async () => { throw Object.assign(new Error(`EACCES: ${pasta}`), { code: "EACCES" }); } } } as never,
      randomUUID: () => "tok-1",
      getWindow: () => ({ webContents: sender }),
    });
    await service.chooseFolder({ sender });
    const r = await service.savePng({ sender }, { folderToken: "tok-1", fileName: "a.png", base64: png64() });
    expect(r).toEqual({ ok: false, error: "Não consegui gravar o arquivo na pasta escolhida." });
    expect(JSON.stringify(r)).not.toContain(pasta);
  });
});

describe("CSP e filtro de rede", () => {
  it("connect-src permite só o Supabase e o googleapis.com, sem curinga solto", () => {
    const csp = host.CONTENT_SECURITY_POLICY;
    const connect = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("connect-src"))!;
    expect(connect.split(/\s+/).sort()).toEqual(
      ["'self'", "connect-src", "https://*.googleapis.com", "https://*.supabase.co", "https://app.produtoralumos.com.br"].sort(),
    );
    expect(csp).toContain("default-src 'none'");
    // Atualização automática: o código remoto só executa como blob: verificado pelo loader; o host do Lulu NÃO entra em script-src/style-src.
    const directive = (name: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(name + " "))!;
    expect(directive("script-src").split(/\s+/).slice(1).sort()).toEqual(["'self'", "blob:"]);
    expect(directive("style-src").split(/\s+/).slice(1).sort()).toEqual(["'self'", "'unsafe-inline'", "blob:"]);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/(^|[\s;])\*($|[\s;])/);
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
    expect(csp).not.toMatch(/connect-src[^;]*(\s\*|http:|ws:)/);
  });

  it("isAllowedNetworkRequest: Supabase e googleapis sim; resto não; imagem só https", () => {
    for (const url of [
      "https://byntpekyfhzwfihjhzuo.supabase.co/functions/v1/plugin-nle-comments",
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc",
      "https://content.googleapis.com/upload/x",
    ]) {
      expect(host.isAllowedNetworkRequest(url, "xhr"), url).toBe(true);
    }
    for (const url of [
      "http://x.supabase.co/functions/v1/a",
      "https://supabase.co/x",
      "https://evilsupabase.co/x",
      "https://x.supabase.co.evil.com/x",
      "https://googleapis.com.evil.com/x",
      "https://www.google.com/x",
      "https://x.supabase.co:8443/x",
      "https://user:pass@x.supabase.co/x",
      "wss://x.supabase.co/realtime",
      "ftp://x.supabase.co/x",
      "file:///etc/passwd",
      "lixo",
      "",
    ]) {
      expect(host.isAllowedNetworkRequest(url, "xhr"), url).toBe(false);
    }
    expect(host.isAllowedNetworkRequest("https://customer-abc.cloudflarestream.com/uid/thumbnails/thumbnail.jpg?time=1s", "image")).toBe(true);
    expect(host.isAllowedNetworkRequest("http://customer-abc.cloudflarestream.com/x.jpg", "image")).toBe(false);
    expect(host.isAllowedNetworkRequest("https://customer-abc.cloudflarestream.com/x", "xhr")).toBe(false);
    expect(host.isAllowedNetworkRequest("https://customer-abc.cloudflarestream.com/x.js", "script")).toBe(false);
  });

  it("isAllowedNetworkRequest: host exato do Lulu só em /plugin-app/ e só script, stylesheet e fetch", () => {
    const base = "https://app.produtoralumos.com.br/plugin-app/";
    for (const type of ["xhr", "fetch", "script", "stylesheet"]) {
      expect(host.isAllowedNetworkRequest(base + "manifest.json?t=1", type), type).toBe(true);
      expect(host.isAllowedNetworkRequest(base + "premiere/panel.1a2b3c4d.js", type), type).toBe(true);
    }
    for (const url of [
      "https://app.produtoralumos.com.br/",
      "https://app.produtoralumos.com.br/plugin",
      "https://app.produtoralumos.com.br/plugin/conectar",
      "https://app.produtoralumos.com.br/plugin-app",
      "https://app.produtoralumos.com.br/plugin-apps/x.js",
      "https://app.produtoralumos.com.br/downloads/Lulu-Premiere-CEP-v0.3.0.zip",
      "https://app.produtoralumos.com.br/version.json",
      "https://app.produtoralumos.com.br/plugin-app/../downloads/x.zip",
      "https://app.produtoralumos.com.br/plugin-app/%2e%2e/downloads/x.zip",
      "https://sub.app.produtoralumos.com.br/plugin-app/manifest.json",
      "https://evilapp.produtoralumos.com.br/plugin-app/manifest.json",
      "https://app.produtoralumos.com.br.evil.com/plugin-app/manifest.json",
      "http://app.produtoralumos.com.br/plugin-app/manifest.json",
      "https://app.produtoralumos.com.br:8443/plugin-app/manifest.json",
      "https://user:pass@app.produtoralumos.com.br/plugin-app/manifest.json",
    ]) {
      expect(host.isAllowedNetworkRequest(url, "xhr"), url).toBe(false);
    }
    // Outros tipos de recurso do host do Lulu continuam bloqueados (frame, websocket, mídia, fonte...).
    for (const type of ["mainFrame", "subFrame", "webSocket", "media", "font", "other"]) {
      expect(host.isAllowedNetworkRequest(base + "manifest.json", type), type).toBe(false);
    }
  });
});
