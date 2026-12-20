import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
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
  it("só https://app.produtoralumos.com.br/plugin/conectar", () => {
    expect(host.isAllowedExternalUrl("https://app.produtoralumos.com.br/plugin/conectar?code=LULU-7K3P")).toBe(true);
    expect(host.isAllowedExternalUrl("https://app.produtoralumos.com.br/plugin/conectar")).toBe(true);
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
      "https://app.produtoralumos.com.br/plugin",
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
