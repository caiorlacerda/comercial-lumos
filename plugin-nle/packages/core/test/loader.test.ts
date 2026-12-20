import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { installerVersionLabel, readLoaderInfo, uiVersionLabel } from "../src/loaderInfo";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const loader: any = require("../loader/lulu-loader.cjs");

const BASE = "https://app.produtoralumos.com.br/plugin-app/";
const JS = new TextEncoder().encode("window.__LULU_UI_MOUNTED__ = true; /* remoto */");
const CSS = new TextEncoder().encode("body{color:#fff}");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function manifest(overrides: Record<string, unknown> = {}, entry: Record<string, unknown> = {}) {
  return {
    schema: 1,
    uiVersion: "0.3.1",
    premiere: {
      js: "premiere/panel.1a2b3c4d.js",
      css: "premiere/style.5e6f7a8b.css",
      sha256: { js: sha(JS), css: sha(CSS) },
      latestBridgeVersion: "0.3.0",
      minBridgeVersion: "0.3.0",
      latestInstallerVersion: "0.3.0",
      ...entry,
    },
    changelog: [],
    downloads: { pageUrl: "https://app.produtoralumos.com.br/plugin" },
    ...overrides,
  };
}

describe("semver do loader", () => {
  it("compara número a número", () => {
    expect(loader.compareSemver("0.3.0", "0.3.1")).toBe(-1);
    expect(loader.compareSemver("0.9.0", "0.10.0")).toBe(-1);
    expect(loader.compareSemver("0.10.0", "0.9.0")).toBe(1);
    expect(loader.compareSemver("0.3.0", "0.3.0")).toBe(0);
    expect(loader.compareSemver("1.0.0", "0.99.99")).toBe(1);
    expect(loader.compareSemver("0.3", "0.3.0")).toBeNull();
    expect(loader.compareSemver("0.3.0-beta", "0.3.0")).toBeNull();
    expect(loader.compareSemver(undefined, "0.3.0")).toBeNull();
  });

  it("updateStateFor: ok, opcional (abaixo do mais recente) e obrigatório (abaixo do mínimo)", () => {
    const e = (min: string, latest: string) => ({ minBridgeVersion: min, latestBridgeVersion: latest });
    expect(loader.updateStateFor("0.3.0", e("0.3.0", "0.3.0"))).toBe("ok");
    expect(loader.updateStateFor("0.3.0", e("0.3.0", "0.3.1"))).toBe("installer-optional");
    expect(loader.updateStateFor("0.9.0", e("0.9.0", "0.10.0"))).toBe("installer-optional");
    expect(loader.updateStateFor("0.2.0", e("0.3.0", "0.3.0"))).toBe("installer-required");
    expect(loader.updateStateFor("0.3.0", e("0.3.0", "0.2.0"))).toBe("ok");
  });
});

describe("validação do manifest", () => {
  it("aceita um manifest válido", () => {
    const r = loader.validateManifest(manifest(), "premiere", BASE);
    expect(r.ok).toBe(true);
    expect(r.entry.js).toBe("premiere/panel.1a2b3c4d.js");
  });

  it("rejeita js/css com URL externa, .., barra inicial, contrabarra, dois-pontos, %, ? e #", () => {
    for (const bad of [
      "https://evil.example/x.js",
      "//evil.example/x.js",
      "../downloads/x.js",
      "premiere/../x.js",
      "/premiere/panel.js",
      "premiere\\panel.js",
      "premiere/panel.js:1",
      "premiere/pan%65l.js",
      "premiere/panel.js?x=1",
      "premiere/panel.js#x",
      "premiere//panel.js",
      "premiere/./panel.js",
      "javascript:alert(1).js",
      "data:text/javascript,1.js",
      "",
    ]) {
      expect(loader.validateManifest(manifest({}, { js: bad }), "premiere", BASE).ok, `js ${bad}`).toBe(false);
      expect(loader.validateManifest(manifest({}, { css: bad.replace(/js$/, "css") || bad }), "premiere", BASE).ok, `css ${bad}`).toBe(false);
    }
    expect(loader.validateManifest(manifest({}, { js: "premiere/panel.1a2b3c4d.css" }), "premiere", BASE).ok).toBe(false);
  });

  it("rejeita sha256 mal formado, schema desconhecido, editor ausente e versões inválidas", () => {
    const bad = (e: Record<string, unknown>, o: Record<string, unknown> = {}) => loader.validateManifest(manifest(o, e), "premiere", BASE).ok;
    expect(bad({ sha256: { js: "abc", css: sha(CSS) } })).toBe(false);
    expect(bad({ sha256: { js: sha(JS).toUpperCase(), css: sha(CSS) } })).toBe(false);
    expect(bad({ sha256: { js: sha(JS) } })).toBe(false);
    expect(bad({ sha256: null })).toBe(false);
    expect(bad({}, { schema: 2 })).toBe(false);
    expect(bad({}, { schema: "1" })).toBe(false);
    expect(bad({}, { uiVersion: "latest" })).toBe(false);
    expect(bad({ minBridgeVersion: "x" })).toBe(false);
    expect(bad({ latestBridgeVersion: undefined })).toBe(false);
    expect(loader.validateManifest(manifest(), "davinci", BASE).ok).toBe(false);
    expect(loader.validateManifest(manifest(), "outro", BASE).ok).toBe(false);
    expect(loader.validateManifest(null, "premiere", BASE).ok).toBe(false);
    expect(loader.validateManifest([], "premiere", BASE).ok).toBe(false);
    expect(loader.validateManifest("<html>", "premiere", BASE).ok).toBe(false);
  });

  it("buildAssetUrl só monta URL dentro da base, sem query nem hash", () => {
    expect(loader.buildAssetUrl(BASE, "premiere/panel.1.js")).toBe(BASE + "premiere/panel.1.js");
    expect(loader.buildAssetUrl(BASE, "https://evil.example/a.js")).toBeNull();
    expect(loader.buildAssetUrl(BASE, "a.js?x=1")).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------------------------
// Ambiente falso: documento, fetch, blob e relógio
// ------------------------------------------------------------------------------------------------------------------

interface Spec {
  status?: number;
  type?: string;
  body?: Uint8Array | string;
  fail?: boolean;
  hang?: boolean;
}

interface Options {
  routes: Record<string, Spec>;
  /** O que o script remoto faz ao executar: "mount" marca o painel; "throw" não marca. */
  remoteBehavior?: "mount" | "throw";
  localMounts?: boolean;
  config?: Record<string, unknown>;
  noCrypto?: boolean;
}

function makeEnv(options: Options) {
  const requested: string[] = [];
  const headNodes: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const blobs = new Map<string, Uint8Array>();
  const revoked: string[] = [];
  const rootReplacements: unknown[] = [];
  let blobCounter = 0;
  const win: Record<string, any> = { location: { reload: () => (win.reloaded = true) } }; // eslint-disable-line @typescript-eslint/no-explicit-any
  win.__LULU_UI_MOUNTED__ = false;

  const rootParent = { replaceChild: (fresh: unknown) => rootReplacements.push(fresh) };
  const root: Record<string, any> = { id: "root", firstChild: null, parentNode: rootParent, appendChild(c: unknown) { this.firstChild = c; }, innerHTML: "" }; // eslint-disable-line @typescript-eslint/no-explicit-any

  function settle(node: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
    queueMicrotask(() => {
      if (node.tag === "link") {
        node.onload?.();
        return;
      }
      const src: string = node.src;
      if (src.startsWith("blob:")) {
        if ((options.remoteBehavior ?? "mount") === "mount") win.__LULU_UI_MOUNTED__ = true;
        node.executedRemote = true;
        win.remoteRan = true;
        node.onload?.();
      } else {
        if (options.localMounts !== false) win.__LULU_UI_MOUNTED__ = true;
        win.localRan = true;
        node.onload?.();
      }
    });
  }

  const document = {
    head: {
      appendChild(node: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
        node.parentNode = document.head;
        headNodes.push(node);
        settle(node);
      },
    },
    documentElement: {},
    getElementById: () => root,
    createElement: (tag: string) => ({
      tag,
      parentNode: null as unknown,
      style: {},
      setAttribute() {},
      appendChild() {},
      set textContent(_v: string) {},
    }),
  };
  (document.head as Record<string, unknown>).removeChild = (node: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const i = headNodes.indexOf(node);
    if (i >= 0) headNodes.splice(i, 1);
    node.parentNode = null;
  };
  // parentNode.removeChild precisa existir nos nós
  const origAppend = document.head.appendChild;
  document.head.appendChild = (node) => {
    origAppend(node);
    node.parentNode = document.head;
  };

  const fakeFetch = (url: string) => {
    requested.push(url);
    const key = Object.keys(options.routes).find((k) => url.startsWith(BASE + k)) ?? "";
    const spec = options.routes[key];
    if (!spec) return Promise.resolve(new Response("<html>spa</html>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }));
    if (spec.hang) return new Promise<Response>(() => undefined);
    if (spec.fail) return Promise.reject(new TypeError("Failed to fetch"));
    const body = typeof spec.body === "string" ? spec.body : spec.body ? (spec.body as BodyInit) : "";
    return Promise.resolve(new Response(body, { status: spec.status ?? 200, headers: { "Content-Type": spec.type ?? "application/json" } }));
  };

  const env = {
    window: win,
    document,
    console: { warn: () => undefined },
    fetch: fakeFetch,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    AbortController,
    Blob,
    URL: {
      createObjectURL: (blob: Blob) => {
        blobCounter += 1;
        const id = `blob:fake/${blobCounter}`;
        void blob.arrayBuffer().then((b) => blobs.set(id, new Uint8Array(b)));
        return id;
      },
      revokeObjectURL: (u: string) => revoked.push(u),
    },
    crypto: options.noCrypto ? undefined : globalThis.crypto,
    now: () => 1,
  };

  const config = {
    editor: "premiere",
    base: BASE,
    bridgeVersion: "0.3.0",
    localUiVersion: "0.3.0",
    local: { js: "./assets/panel.js", css: "./assets/style.css" },
    timeoutMs: 60,
    ...options.config,
  };
  return { env, config, win, headNodes, requested, revoked, rootReplacements, blobs };
}

const okRoutes = (extra: Record<string, Spec> = {}): Record<string, Spec> => ({
  "manifest.json": { body: JSON.stringify(manifest()), type: "application/json; charset=utf-8" },
  "premiere/panel.1a2b3c4d.js": { body: JS, type: "application/javascript; charset=utf-8" },
  "premiere/style.5e6f7a8b.css": { body: CSS, type: "text/css; charset=utf-8" },
  ...extra,
});

function srcs(headNodes: Array<Record<string, any>>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  return headNodes.map((n) => (n.tag === "link" ? n.href : n.src));
}

describe("loader: sucesso online", () => {
  it("manifest válido + hashes corretos: injeta blob do JS e do CSS remotos (source online) e nada local", async () => {
    const t = makeEnv({ routes: okRoutes() });
    await loader.start(t.config, t.env);
    const loaded = srcs(t.headNodes);
    expect(loaded).toHaveLength(2);
    expect(loaded.every((u: string) => u.startsWith("blob:"))).toBe(true);
    expect(t.win.localRan).toBeUndefined();
    expect(t.win.__LULU_LOADER__).toMatchObject({
      source: "online",
      uiVersion: "0.3.1",
      localUiVersion: "0.3.0",
      bridgeVersion: "0.3.0",
      updateState: "ok",
      pluginPageUrl: "https://app.produtoralumos.com.br/plugin",
    });
    // O blob executado tem exatamente os bytes verificados.
    await new Promise((r) => setTimeout(r, 5));
    const contents = [...t.blobs.values()].map((b) => new TextDecoder().decode(b));
    expect(contents).toContain(new TextDecoder().decode(JS));
    expect(t.requested[0]).toContain(BASE + "manifest.json?t=");
    expect(t.requested.slice(1).sort()).toEqual([BASE + "premiere/panel.1a2b3c4d.js", BASE + "premiere/style.5e6f7a8b.css"].sort());
  });

  it("quando o bridge está atrás do mais recente (mas acima do mínimo), usa o remoto e marca aviso opcional", async () => {
    const m = manifest({}, { latestBridgeVersion: "0.3.1", latestInstallerVersion: "0.3.1" });
    const t = makeEnv({ routes: okRoutes({ "manifest.json": { body: JSON.stringify(m) } }) });
    await loader.start(t.config, t.env);
    expect(t.win.__LULU_LOADER__.source).toBe("online");
    expect(t.win.__LULU_LOADER__.updateState).toBe("installer-optional");
    expect(t.win.__LULU_LOADER__.latestInstallerVersion).toBe("0.3.1");
  });

  it("uiVersion remota menor que a local ainda vale (o deploy é a fonte da verdade), desde que a ponte seja compatível", async () => {
    const m = manifest({ uiVersion: "0.2.5" });
    const t = makeEnv({ routes: okRoutes({ "manifest.json": { body: JSON.stringify(m) } }) });
    await loader.start(t.config, t.env);
    expect(t.win.__LULU_LOADER__.source).toBe("online");
    expect(t.win.__LULU_LOADER__.uiVersion).toBe("0.2.5");
  });
});

describe("loader: fallback local", () => {
  async function expectLocal(options: Options, reason: RegExp) {
    const t = makeEnv(options);
    await loader.start(t.config, t.env);
    expect(srcs(t.headNodes).sort()).toEqual(["./assets/panel.js", "./assets/style.css"]);
    expect(t.win.localRan).toBe(true);
    expect(t.win.remoteRan).toBeUndefined();
    expect(t.win.__LULU_LOADER__.source).toBe("local");
    expect(t.win.__LULU_LOADER__.uiVersion).toBe("0.3.0");
    expect(t.win.__LULU_LOADER__.reason).toMatch(reason);
    return t;
  }

  it("offline (fetch rejeita)", async () => {
    await expectLocal({ routes: { "manifest.json": { fail: true } } }, /Failed to fetch/);
  });

  it("tempo esgotado (fetch pendurado)", async () => {
    const started = Date.now();
    await expectLocal({ routes: { "manifest.json": { hang: true } } }, /tempo-esgotado/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("HTTP 404 e 500 no manifest", async () => {
    await expectLocal({ routes: { "manifest.json": { status: 404, body: "{}" } } }, /http-404/);
    await expectLocal({ routes: { "manifest.json": { status: 500, body: "{}" } } }, /http-500/);
  });

  it("SPA devolvendo HTML 200 no lugar do JSON (Content-Type text/html)", async () => {
    await expectLocal({ routes: { "manifest.json": { type: "text/html; charset=utf-8", body: "<!doctype html><html></html>" } } }, /tipo-inesperado/);
    // Sem rota nenhuma, o SPA responde HTML 200 para qualquer caminho.
    await expectLocal({ routes: {} }, /tipo-inesperado/);
  });

  it("JSON inválido, manifest inválido e caminho malicioso", async () => {
    await expectLocal({ routes: { "manifest.json": { body: "{nao-e-json" } } }, /json-invalido/);
    await expectLocal({ routes: { "manifest.json": { body: JSON.stringify({ schema: 9 }) } } }, /schema-desconhecido/);
    const evil = manifest({}, { js: "../downloads/x.js" });
    const t = await expectLocal({ routes: okRoutes({ "manifest.json": { body: JSON.stringify(evil) } }) }, /caminho-js-invalido/);
    expect(t.requested.every((u: string) => u.startsWith(BASE))).toBe(true);
  });

  it("hash diferente (JS ou CSS adulterado)", async () => {
    await expectLocal({ routes: okRoutes({ "premiere/panel.1a2b3c4d.js": { body: "alert('adulterado')", type: "application/javascript" } }) }, /hash-diferente/);
    await expectLocal({ routes: okRoutes({ "premiere/style.5e6f7a8b.css": { body: "body{display:none}", type: "text/css" } }) }, /hash-diferente/);
  });

  it("bundle inexistente (o SPA devolve HTML 200) cai no local", async () => {
    await expectLocal({ routes: okRoutes({ "premiere/panel.1a2b3c4d.js": { body: "<html></html>", type: "text/html" } }) }, /tipo-inesperado/);
  });

  it("HTTP 404 no bundle", async () => {
    await expectLocal({ routes: okRoutes({ "premiere/panel.1a2b3c4d.js": { status: 404, body: "x", type: "text/plain" } }) }, /http-404/);
  });

  it("crypto.subtle indisponível", async () => {
    await expectLocal({ routes: okRoutes(), noCrypto: true }, /sem-crypto/);
  });

  it("script remoto que lança antes de montar: remove o remoto, revoga os blobs, troca o #root e carrega o local sem carregar os dois", async () => {
    const t = makeEnv({ routes: okRoutes(), remoteBehavior: "throw" });
    await loader.start(t.config, t.env);
    expect(srcs(t.headNodes).sort()).toEqual(["./assets/panel.js", "./assets/style.css"]);
    expect(t.win.localRan).toBe(true);
    expect(t.revoked).toHaveLength(2);
    expect(t.rootReplacements).toHaveLength(1);
    expect(t.win.__LULU_LOADER__).toMatchObject({ source: "local", uiVersion: "0.3.0", reason: "painel-nao-montou" });
  });

  it("nunca carrega local e remoto ao mesmo tempo, mesmo com falhas encadeadas", async () => {
    const t = makeEnv({ routes: okRoutes(), remoteBehavior: "throw" });
    await loader.start(t.config, t.env);
    const all = srcs(t.headNodes);
    expect(all.filter((u: string) => u.startsWith("blob:"))).toHaveLength(0);
    expect(all.filter((u: string) => u.startsWith("./"))).toHaveLength(2);
  });
});

describe("loader: compatibilidade com a ponte instalada", () => {
  it("bridgeVersion < minBridgeVersion: não usa o remoto, usa o local e marca atualização obrigatória", async () => {
    const m = manifest({}, { minBridgeVersion: "0.4.0", latestBridgeVersion: "0.4.0", latestInstallerVersion: "0.4.0" });
    const t = makeEnv({ routes: okRoutes({ "manifest.json": { body: JSON.stringify(m) } }) });
    await loader.start(t.config, t.env);
    expect(srcs(t.headNodes).sort()).toEqual(["./assets/panel.js", "./assets/style.css"]);
    expect(t.requested.filter((u: string) => u.includes("panel.1a2b3c4d.js"))).toHaveLength(0);
    expect(t.win.__LULU_LOADER__).toMatchObject({
      source: "local",
      updateState: "installer-required",
      minBridgeVersion: "0.4.0",
      latestInstallerVersion: "0.4.0",
      reason: "ponte-desatualizada",
    });
  });
});

describe("loader: ambiente do navegador e UI", () => {
  it("createBrowserEnv chama o fetch com this = janela (regressão do Illegal invocation)", async () => {
    const win: Record<string, any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
      document: {},
      console,
      setTimeout,
      clearTimeout,
      AbortController,
      Blob,
      URL,
      crypto: globalThis.crypto,
    };
    win.fetch = function (this: unknown) {
      if (this !== win) throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      return Promise.resolve(new Response("{}"));
    };
    const env = loader.createBrowserEnv(win);
    const response = await env.fetch("https://x.test/a", {});
    expect(response.status).toBe(200);
  });

  it("readLoaderInfo valida o que o loader publicou", () => {
    const good = {
      editor: "premiere",
      bridgeVersion: "0.3.0",
      uiVersion: "0.3.1",
      source: "online",
      latestInstallerVersion: "0.3.0",
      updateState: "ok",
      reload: () => undefined,
    };
    expect(readLoaderInfo({ __LULU_LOADER__: good })?.uiVersion).toBe("0.3.1");
    expect(readLoaderInfo({ __LULU_LOADER__: { ...good, source: "local", reason: "tempo-esgotado" } })?.reason).toBe("tempo-esgotado");
    expect(uiVersionLabel(readLoaderInfo({ __LULU_LOADER__: good })!)).toBe("UI v0.3.1 · atualizada online");
    expect(uiVersionLabel(readLoaderInfo({ __LULU_LOADER__: { ...good, source: "local", uiVersion: "0.3.0", reason: "tempo-esgotado" } })!)).toBe("UI v0.3.0 · local (offline)");
    expect(uiVersionLabel(readLoaderInfo({ __LULU_LOADER__: { ...good, source: "local", uiVersion: "0.3.0", reason: "ponte-desatualizada" } })!)).toBe("UI v0.3.0 · local (instalador antigo)");
    expect(installerVersionLabel(readLoaderInfo({ __LULU_LOADER__: good })!)).toBe("Instalador v0.3.0");
    expect(readLoaderInfo({})).toBeNull();
    expect(readLoaderInfo({ __LULU_LOADER__: { ...good, uiVersion: "<img onerror=1>" } })).toBeNull();
    expect(readLoaderInfo({ __LULU_LOADER__: { ...good, updateState: "tanto-faz" } })).toBeNull();
    expect(readLoaderInfo({ __LULU_LOADER__: { ...good, source: "x" } })).toBeNull();
    expect(readLoaderInfo({ __LULU_LOADER__: "texto" })).toBeNull();
  });
});
