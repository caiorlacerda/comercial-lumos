/*
 * Lulu Revisão — carregador local do painel (Premiere Pro CEP e DaVinci Resolve Studio).
 *
 * JavaScript clássico (sem módulos, sem import), igual nos dois editores. Faz parte do INSTALADOR: só muda com uma nova instalação,
 * por isso é pequeno e estável. O build grava antes dele a configuração do editor (window.LULU_LOADER_CONFIG).
 *
 * O que faz:
 *  1. Busca https://app.produtoralumos.com.br/plugin-app/manifest.json (sem cache, com tempo limite).
 *  2. Valida o manifest (o SPA do Lulu devolve HTML com status 200 para qualquer caminho: nunca se confia só no status).
 *  3. Baixa o JS e o CSS mais recentes da interface, confere o sha256 contra o manifest e só então os executa, a partir de um
 *     blob: criado aqui mesmo (o código executado é exatamente o que foi verificado). Nada de <script src="https://...">.
 *  4. Qualquer falha (offline, tempo esgotado, HTTP != 200, HTML no lugar de JSON, caminho inválido, hash diferente, erro no
 *     script, painel que não montou) cai, sem tela branca, no JS/CSS locais que vieram no instalador.
 *  5. Publica window.__LULU_LOADER__ para a interface mostrar versões e avisos de instalador desatualizado.
 *
 * Roda no Chromium do CEP (Premiere) e no do Electron (Resolve), abrindo por file://. As pontes nativas (window.__adobe_cep__,
 * window.cep.fs, window.luluResolve) continuam no mesmo documento: o código remoto roda aqui dentro, nunca em iframe nem em loadURL.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module && module.exports) module.exports = api;
  else {
    root.LuluLoader = api;
    if (root.LULU_LOADER_CONFIG && root.document) api.start(root.LULU_LOADER_CONFIG, api.createBrowserEnv(root));
  }
})(typeof window !== "undefined" ? window : this, function () {
  "use strict";

  var APP_ORIGIN = "https://app.produtoralumos.com.br";
  var PLUGIN_PAGE_URL = APP_ORIGIN + "/plugin";
  var TIMEOUT_MS = 4000;
  var PATH_PATTERN = /^[a-zA-Z0-9._-]+(\/[a-zA-Z0-9._-]+)*$/;
  var HEX64 = /^[0-9a-f]{64}$/;
  var SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
  var EDITORS = ["premiere", "davinci"];

  // ---------------------------------------------------------------------------------------------------------------------
  // Puro: versões, caminhos e manifest
  // ---------------------------------------------------------------------------------------------------------------------

  function parseSemver(value) {
    if (typeof value !== "string") return null;
    var match = SEMVER.exec(value);
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  }

  /** -1, 0 ou 1; null se alguma das duas não for X.Y.Z. Compara número a número (0.9.0 < 0.10.0). */
  function compareSemver(a, b) {
    var pa = parseSemver(a);
    var pb = parseSemver(b);
    if (!pa || !pb) return null;
    for (var i = 0; i < 3; i += 1) {
      if (pa[i] < pb[i]) return -1;
      if (pa[i] > pb[i]) return 1;
    }
    return 0;
  }

  /** Caminho relativo seguro dentro de /plugin-app/: só letras, dígitos, ponto, hífen, sublinhado e "/" entre segmentos. */
  function isSafeRelativePath(value) {
    if (typeof value !== "string" || value.length === 0 || value.length > 200) return false;
    if (!PATH_PATTERN.test(value)) return false;
    if (value.indexOf("..") !== -1) return false;
    var parts = value.split("/");
    for (var i = 0; i < parts.length; i += 1) if (parts[i] === "." || parts[i] === "") return false;
    return true;
  }

  /** base + caminho, conferindo que continua no mesmo host e dentro do prefixo da base. Devolve a URL ou null. */
  function buildAssetUrl(base, path) {
    if (!isSafeRelativePath(path)) return null;
    var baseUrl;
    var target;
    try {
      baseUrl = new URL(base);
      target = new URL(base + path);
    } catch (error) {
      return null;
    }
    if (target.origin !== baseUrl.origin) return null;
    if (target.pathname.indexOf(baseUrl.pathname) !== 0) return null;
    if (target.search !== "" || target.hash !== "" || target.username !== "" || target.password !== "") return null;
    return target.href;
  }

  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  /**
   * Valida o manifest para um editor. Devolve { ok: true, entry, manifest } ou { ok: false, reason }.
   * `base` é a pasta de publicação (https://app.produtoralumos.com.br/plugin-app/).
   */
  function validateManifest(manifest, editor, base) {
    if (EDITORS.indexOf(editor) === -1) return { ok: false, reason: "editor-desconhecido" };
    if (!isRecord(manifest)) return { ok: false, reason: "manifest-invalido" };
    if (manifest.schema !== 1) return { ok: false, reason: "schema-desconhecido" };
    if (!parseSemver(manifest.uiVersion)) return { ok: false, reason: "uiVersion-invalida" };
    var entry = manifest[editor];
    if (!isRecord(entry)) return { ok: false, reason: "editor-ausente" };
    if (!isSafeRelativePath(entry.js) || !/\.js$/.test(entry.js)) return { ok: false, reason: "caminho-js-invalido" };
    if (!isSafeRelativePath(entry.css) || !/\.css$/.test(entry.css)) return { ok: false, reason: "caminho-css-invalido" };
    if (!buildAssetUrl(base, entry.js) || !buildAssetUrl(base, entry.css)) return { ok: false, reason: "url-invalida" };
    if (!isRecord(entry.sha256) || !HEX64.test(String(entry.sha256.js)) || !HEX64.test(String(entry.sha256.css))) {
      return { ok: false, reason: "sha256-invalido" };
    }
    var fields = ["latestBridgeVersion", "minBridgeVersion", "latestInstallerVersion"];
    for (var i = 0; i < fields.length; i += 1) if (!parseSemver(entry[fields[i]])) return { ok: false, reason: fields[i] + "-invalida" };
    return { ok: true, entry: entry, manifest: manifest };
  }

  /** "ok" | "installer-optional" | "installer-required" para a ponte instalada. */
  function updateStateFor(bridgeVersion, entry) {
    var min = compareSemver(bridgeVersion, entry.minBridgeVersion);
    if (min === null) return "ok";
    if (min < 0) return "installer-required";
    var latest = compareSemver(bridgeVersion, entry.latestBridgeVersion);
    if (latest !== null && latest < 0) return "installer-optional";
    return "ok";
  }

  function hex(bytes) {
    var out = "";
    var view = new Uint8Array(bytes);
    for (var i = 0; i < view.length; i += 1) out += (view[i] < 16 ? "0" : "") + view[i].toString(16);
    return out;
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Rede com tempo limite
  // ---------------------------------------------------------------------------------------------------------------------

  /** Corre contra o relógio mesmo que o fetch ignore o abort (promessa pendurada). */
  function withTimeout(env, run, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var controller = env.AbortController ? new env.AbortController() : null;
      var timer = env.setTimeout(function () {
        if (done) return;
        done = true;
        if (controller) {
          try {
            controller.abort();
          } catch (error) {
            /* sem abort */
          }
        }
        reject(new Error("tempo-esgotado"));
      }, ms);
      run(controller ? controller.signal : undefined).then(
        function (value) {
          if (done) return;
          done = true;
          env.clearTimeout(timer);
          resolve(value);
        },
        function (error) {
          if (done) return;
          done = true;
          env.clearTimeout(timer);
          reject(error);
        }
      );
    });
  }

  function fetchChecked(env, url, contentTypePart, ms) {
    return withTimeout(
      env,
      function (signal) {
        return env.fetch(url, { cache: "no-store", credentials: "omit", redirect: "error", signal: signal }).then(function (response) {
          if (!response || response.status !== 200) throw new Error("http-" + (response ? response.status : "sem-resposta"));
          var type = String((response.headers && response.headers.get("Content-Type")) || "").toLowerCase();
          if (type.indexOf(contentTypePart) === -1) throw new Error("tipo-inesperado");
          return response;
        });
      },
      ms
    );
  }

  function fetchManifest(env, base, ms) {
    var url = base + "manifest.json?t=" + env.now();
    return fetchChecked(env, url, "application/json", ms).then(function (response) {
      return response.text().then(function (text) {
        try {
          return JSON.parse(text);
        } catch (error) {
          throw new Error("json-invalido");
        }
      });
    });
  }

  function fetchVerified(env, url, contentTypePart, expectedSha, ms) {
    return withTimeout(
      env,
      function (signal) {
        return env.fetch(url, { cache: "no-store", credentials: "omit", redirect: "error", signal: signal }).then(function (response) {
          if (!response || response.status !== 200) throw new Error("http-" + (response ? response.status : "sem-resposta"));
          var type = String((response.headers && response.headers.get("Content-Type")) || "").toLowerCase();
          if (type.indexOf(contentTypePart) === -1) throw new Error("tipo-inesperado");
          return response.arrayBuffer();
        }).then(function (bytes) {
          var subtle = env.crypto && env.crypto.subtle;
          if (!subtle || typeof subtle.digest !== "function") throw new Error("sem-crypto");
          return subtle.digest("SHA-256", bytes).then(function (digest) {
            if (hex(digest) !== expectedSha) throw new Error("hash-diferente");
            return bytes;
          });
        });
      },
      ms
    );
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Documento
  // ---------------------------------------------------------------------------------------------------------------------

  function showLoading(env) {
    var root = env.document.getElementById("root");
    if (!root || root.firstChild) return;
    var box = env.document.createElement("div");
    box.setAttribute("style", "padding:16px;color:#999999;font:13px/1.4 'DM Sans',-apple-system,'Segoe UI',Arial,sans-serif;");
    box.setAttribute("data-lulu-loading", "1");
    box.textContent = "Carregando…";
    root.appendChild(box);
  }

  function showFatal(env) {
    var root = env.document.getElementById("root");
    if (!root) return;
    root.innerHTML = "";
    var box = env.document.createElement("div");
    box.setAttribute("style", "padding:16px;color:#f87171;font:13px/1.4 'DM Sans',-apple-system,'Segoe UI',Arial,sans-serif;");
    box.textContent = "Não consegui abrir o painel da Lulu. Reinstale o plugin pelo pacote do site (app.produtoralumos.com.br/plugin).";
    root.appendChild(box);
  }

  /** Troca o #root por um vazio (o React do código remoto pode ter montado nele). */
  function resetRoot(env) {
    var root = env.document.getElementById("root");
    if (!root || !root.parentNode) return;
    var fresh = env.document.createElement("div");
    fresh.id = "root";
    root.parentNode.replaceChild(fresh, root);
    showLoading(env);
  }

  function addNode(env, node) {
    (env.document.head || env.document.documentElement).appendChild(node);
  }

  function loadStyle(env, href) {
    return new Promise(function (resolve, reject) {
      var link = env.document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.onload = function () {
        resolve(link);
      };
      link.onerror = function () {
        if (link.parentNode) link.parentNode.removeChild(link);
        reject(new Error("css-nao-carregou"));
      };
      addNode(env, link);
    });
  }

  function loadScript(env, src) {
    return new Promise(function (resolve, reject) {
      var script = env.document.createElement("script");
      script.src = src;
      script.async = false;
      script.onload = function () {
        resolve(script);
      };
      script.onerror = function () {
        if (script.parentNode) script.parentNode.removeChild(script);
        reject(new Error("js-nao-carregou"));
      };
      addNode(env, script);
    });
  }

  function makeBlobUrl(env, bytes, type) {
    var blob = new env.Blob([bytes], { type: type });
    return env.URL.createObjectURL(blob);
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Fluxo principal
  // ---------------------------------------------------------------------------------------------------------------------

  function start(config, env) {
    var win = env.window;
    var info = {
      editor: config.editor,
      bridgeVersion: config.bridgeVersion,
      localUiVersion: config.localUiVersion,
      uiVersion: config.localUiVersion,
      source: "local",
      reason: "",
      latestBridgeVersion: config.bridgeVersion,
      minBridgeVersion: config.bridgeVersion,
      latestInstallerVersion: config.bridgeVersion,
      updateState: "ok",
      pluginPageUrl: PLUGIN_PAGE_URL,
      reload: function () {
        win.location.reload();
      },
    };
    win.__LULU_LOADER__ = info;
    win.__LULU_UI_MOUNTED__ = false;

    var injected = [];
    var blobUrls = [];
    var remoteExecuted = false;
    var localStarted = false;

    function warn(reason, error) {
      if (env.console && env.console.warn) env.console.warn("[Lulu] usando a interface local:", reason, error || "");
    }

    function cleanupRemote() {
      for (var i = 0; i < injected.length; i += 1) if (injected[i].parentNode) injected[i].parentNode.removeChild(injected[i]);
      injected.length = 0;
      for (var j = 0; j < blobUrls.length; j += 1) {
        try {
          env.URL.revokeObjectURL(blobUrls[j]);
        } catch (error) {
          /* já revogado */
        }
      }
      blobUrls.length = 0;
    }

    function loadLocal(reason, error) {
      if (localStarted) return Promise.resolve();
      localStarted = true;
      warn(reason, error);
      cleanupRemote();
      if (remoteExecuted) {
        win.__LULU_UI_MOUNTED__ = false;
        resetRoot(env);
      }
      info.source = "local";
      info.uiVersion = config.localUiVersion;
      info.reason = reason;
      return loadStyle(env, config.local.css)
        .catch(function () {
          /* sem CSS o painel ainda abre; o erro de script é o que importa */
        })
        .then(function () {
          return loadScript(env, config.local.js);
        })
        .then(
          function () {},
          function () {
            showFatal(env);
          }
        );
    }

    showLoading(env);

    return fetchManifest(env, config.base, config.timeoutMs || TIMEOUT_MS)
      .then(function (manifest) {
        var checked = validateManifest(manifest, config.editor, config.base);
        if (!checked.ok) throw new Error("manifest:" + checked.reason);
        var entry = checked.entry;
        info.latestBridgeVersion = entry.latestBridgeVersion;
        info.minBridgeVersion = entry.minBridgeVersion;
        info.latestInstallerVersion = entry.latestInstallerVersion;
        info.updateState = updateStateFor(config.bridgeVersion, entry);
        if (info.updateState === "installer-required") {
          // A interface nova pode depender de uma ponte nova: não carrega o remoto, só a local, e avisa.
          return loadLocal("ponte-desatualizada");
        }
        var jsUrl = buildAssetUrl(config.base, entry.js);
        var cssUrl = buildAssetUrl(config.base, entry.css);
        var ms = config.timeoutMs || TIMEOUT_MS;
        return Promise.all([
          fetchVerified(env, cssUrl, "text/css", entry.sha256.css, ms),
          fetchVerified(env, jsUrl, "javascript", entry.sha256.js, ms),
        ]).then(function (files) {
          var cssBlob = makeBlobUrl(env, files[0], "text/css");
          var jsBlob = makeBlobUrl(env, files[1], "text/javascript");
          blobUrls.push(cssBlob, jsBlob);
          return loadStyle(env, cssBlob)
            .then(function (link) {
              injected.push(link);
              remoteExecuted = true;
              return loadScript(env, jsBlob);
            })
            .then(function (script) {
              injected.push(script);
              // O painel marca __LULU_UI_MOUNTED__ no fim da inicialização; se o script lançou erro antes, não marcou.
              if (win.__LULU_UI_MOUNTED__ !== true) throw new Error("painel-nao-montou");
              info.source = "online";
              info.uiVersion = manifest.uiVersion;
              info.reason = "";
            });
        });
      })
      .catch(function (error) {
        var reason = error && error.message ? String(error.message) : "erro";
        return loadLocal(reason, error);
      });
  }

  /** Ambiente real do navegador. fetch vai por função própria: o fetch nativo recusa `this` que não seja a janela (Illegal invocation). */
  function createBrowserEnv(win) {
    return {
      window: win,
      document: win.document,
      console: win.console,
      fetch: function (url, options) {
        return win.fetch(url, options);
      },
      setTimeout: function (fn, ms) {
        return win.setTimeout(fn, ms);
      },
      clearTimeout: function (id) {
        return win.clearTimeout(id);
      },
      AbortController: win.AbortController,
      Blob: win.Blob,
      URL: win.URL,
      crypto: win.crypto,
      now: function () {
        return Date.now();
      },
    };
  }

  return {
    TIMEOUT_MS: TIMEOUT_MS,
    APP_ORIGIN: APP_ORIGIN,
    PLUGIN_PAGE_URL: PLUGIN_PAGE_URL,
    parseSemver: parseSemver,
    compareSemver: compareSemver,
    isSafeRelativePath: isSafeRelativePath,
    buildAssetUrl: buildAssetUrl,
    validateManifest: validateManifest,
    updateStateFor: updateStateFor,
    start: start,
    createBrowserEnv: createBrowserEnv,
  };
});
