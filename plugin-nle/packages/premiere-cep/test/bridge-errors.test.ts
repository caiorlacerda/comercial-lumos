import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOST_COMM_ERROR, HostCommError, PremiereBridge } from "../src/cepBridge";
import { loadHost, makeSequence } from "./fakePremiere";

type EvalFn = (script: string, callback: (result: string) => void) => void;

function bridgeWith(evalScript: EvalFn) {
  return new PremiereBridge({ evalScript, openURLInDefaultBrowser: () => undefined, getSystemPath: () => "/ext" });
}

const PING = "typeof luluHostPing === 'function' ? luluHostPing() : 'missing'";

/** Host que responde ao ping e depois devolve `answer` para qualquer outro comando. */
function pingThen(answer: (script: string) => string | undefined): EvalFn {
  return (script, callback) => {
    if (script === PING) callback("ok");
    else callback(answer(script) as string);
  };
}

describe("diagnóstico da ponte do Premiere", () => {
  it('"EvalScript error." em getActiveSequence é erro de comunicação (não null silencioso)', async () => {
    const bridge = bridgeWith(pingThen(() => "EvalScript error."));
    await expect(bridge.getActiveSequence()).rejects.toBeInstanceOf(HostCommError);
    await expect(bridge.getActiveSequence()).rejects.toThrow(HOST_COMM_ERROR);
  });

  it("resposta indefinida, vazia ou que não é JSON é erro de comunicação", async () => {
    for (const answer of [undefined, "", "   ", "undefined", "<html>", "ok", "123", '"texto"', "[]", "null", '{"semOk":true}']) {
      const bridge = bridgeWith(pingThen(() => answer));
      await expect(bridge.getActiveSequence(), String(answer)).rejects.toThrow(HOST_COMM_ERROR);
    }
  });

  it("a mensagem é amigável: sem stack trace nem o texto cru do Premiere", () => {
    expect(HOST_COMM_ERROR).toContain("Erro de comunicação com o Premiere");
    expect(HOST_COMM_ERROR).toContain("app.produtoralumos.com.br/plugin");
    expect(HOST_COMM_ERROR).not.toMatch(/EvalScript|TypeError|at \w+/);
  });

  it("{ok:false, error:'no_sequence'|'no_project'} continua sendo null (sem sequência), não erro", async () => {
    for (const error of ["no_sequence", "no_project"]) {
      const bridge = bridgeWith(pingThen(() => JSON.stringify({ ok: false, error })));
      await expect(bridge.getActiveSequence()).resolves.toBeNull();
    }
  });

  it("erro devolvido pelo host vira 'O Premiere recusou o comando', com o texto limitado", async () => {
    const huge = `TypeError: ${"x".repeat(2000)}`;
    const bridge = bridgeWith(pingThen(() => JSON.stringify({ ok: false, error: huge })));
    const error = await bridge.getActiveSequence().catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(HostCommError);
    expect((error as Error).message.startsWith("O Premiere recusou o comando: TypeError")).toBe(true);
    expect((error as Error).message.length).toBeLessThan(220);
  });

  it("clicar num comentário (seek) com o host quebrado mostra o erro de comunicação", async () => {
    const bridge = bridgeWith(pingThen(() => "EvalScript error."));
    await expect(bridge.seekToMs(1000, 0)).rejects.toThrow(HOST_COMM_ERROR);
    await expect(bridge.syncMarkers([], 0)).rejects.toThrow(HOST_COMM_ERROR);
    await expect(bridge.listLuluMarkerIds()).rejects.toThrow(HOST_COMM_ERROR);
    await expect(bridge.removeLuluMarkers(["a"])).rejects.toThrow(HOST_COMM_ERROR);
  });

  it("host que não carrega (ping falha e o evalFile também) dá erro de comunicação", async () => {
    const bridge = bridgeWith((script, callback) => callback(script.startsWith("$.evalFile") ? "" : script === PING ? "missing" : "EvalScript error."));
    await expect(bridge.getActiveSequence()).rejects.toThrow(HOST_COMM_ERROR);
  });

  it("com o host de verdade no sandbox ES3 (sem JSON) tudo responde, inclusive zeroPoint em String", async () => {
    const sequence = makeSequence({ zeroPoint: "914457600000000" });
    const host = loadHost(sequence);
    const bridge = bridgeWith((script, callback) => host.evalScript(script, callback));
    const info = await bridge.getActiveSequence();
    expect(info?.name).toBe("Comercial_v03");
    expect(info?.zeroPointTicks).toBe("914457600000000");
  });
});

describe("onHostError / polling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      cep: undefined,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("publica o erro depois de 2 falhas seguidas, limpa quando volta a responder e não derruba o estado da sequência", async () => {
    const sequence = makeSequence();
    const host = loadHost(sequence);
    let broken = true;
    const bridge = bridgeWith((script, callback) => {
      if (broken && script !== PING) callback("EvalScript error.");
      else host.evalScript(script, callback);
    });
    const errors: Array<string | null> = [];
    const sequences: Array<string | null> = [];
    const stopErrors = bridge.onHostError((message) => errors.push(message));
    const stop = bridge.onSequenceChange((s) => sequences.push(s ? s.name : null));

    await vi.advanceTimersByTimeAsync(10); // 1ª tentativa (imediata)
    expect(errors).toEqual([null]); // uma falha isolada não vira aviso
    await vi.advanceTimersByTimeAsync(1000); // 2ª
    expect(errors).toEqual([null, HOST_COMM_ERROR]);
    expect(sequences).toEqual([]); // nunca chegou a publicar "sem sequência"

    await vi.advanceTimersByTimeAsync(3000); // mais falhas: não repete a mesma mensagem
    expect(errors).toEqual([null, HOST_COMM_ERROR]);

    broken = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(errors).toEqual([null, HOST_COMM_ERROR, null]);
    expect(sequences).toEqual(["Comercial_v03"]);

    stop();
    stopErrors();
  });

  it("sem sequência (no_sequence) NÃO é erro: o painel recebe null e nenhum aviso", async () => {
    const host = loadHost(null);
    const bridge = bridgeWith((script, callback) => host.evalScript(script, callback));
    const errors: Array<string | null> = [];
    const sequences: Array<string | null> = [];
    bridge.onHostError((message) => errors.push(message));
    const stop = bridge.onSequenceChange((s) => sequences.push(s ? s.name : null));
    await vi.advanceTimersByTimeAsync(3000);
    expect(errors).toEqual([null]);
    expect(sequences).toEqual([null]);
    stop();
  });

  it("um listener novo recebe o erro atual na hora", async () => {
    const bridge = bridgeWith(pingThen(() => "EvalScript error."));
    const stop = bridge.onSequenceChange(() => undefined);
    await vi.advanceTimersByTimeAsync(1100);
    const late: Array<string | null> = [];
    bridge.onHostError((message) => late.push(message));
    expect(late).toEqual([HOST_COMM_ERROR]);
    stop();
  });
});
