import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { checkHostSource, stripNonCode } from "../../../scripts/check-es3.mjs";
import { ES3_REMOVALS, loadHost, makeSequence, TICKS_PER_SECOND } from "./fakePremiere";

/*
 * O ExtendScript do Premiere é ES3 e NÃO tem o objeto JSON. Estes testes rodam o host real num sandbox em que JSON e os
 * métodos ES5+ foram apagados, como no Premiere, e conferem o que cada função pública devolve.
 */

const HOST_FILE = path.resolve(__dirname, "../host/index.jsx");
const ZERO_01H = "914457600000000"; // 01:00:00:00

const hostSource = readFileSync(HOST_FILE, "utf8");

function literal(value: unknown): string {
  return JSON.stringify(JSON.stringify(value)).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

type Json = Record<string, unknown>;
const parse = (raw: string) => JSON.parse(raw) as Json;

describe("sandbox ES3", () => {
  it("o sandbox não tem JSON nem os métodos ES5+ (e o JSON nativo do vm de verdade existe sem a limpeza)", () => {
    const plain = vm.createContext({});
    expect(vm.runInContext("typeof JSON", plain)).toBe("object");
    const ctx = vm.createContext({});
    vm.runInContext(ES3_REMOVALS, ctx);
    expect(vm.runInContext("typeof JSON", ctx)).toBe("undefined");
    expect(vm.runInContext("typeof Array.isArray + typeof Object.keys + typeof ''.trim + typeof [].forEach + typeof [].map", ctx)).toBe(
      "undefinedundefinedundefinedundefinedundefined",
    );
  });

  it("loadHost() entrega o contexto sem JSON", () => {
    const host = loadHost(makeSequence());
    expect(host.call("typeof JSON")).toBe("undefined");
    expect(host.call("typeof Array.isArray")).toBe("undefined");
    expect(host.call("typeof luluJsonParse")).toBe("function");
  });

  it("o host do pacote não usa JSON nem APIs ES5+ (mesma verificação do check:es3)", () => {
    expect(checkHostSource(hostSource)).toEqual([]);
  });
});

describe("funções públicas sem JSON e sem sequência / com sequência", () => {
  const publicCalls = (host: ReturnType<typeof loadHost>) => ({
    luluHostPing: host.call("luluHostPing()"),
    getActiveSequenceInfo: host.call("getActiveSequenceInfo()"),
    seekToTicks: host.call('seekToTicks("254016000000")'),
    syncLuluMarkers: host.call(`syncLuluMarkers(${literal({ markers: [] })})`),
    updateSingleMarker: host.call(`updateSingleMarker(${literal({ marker: { commentId: "a", name: "n", comments: "c [lulu:a]", colorIndex: 1, ticks: "0", seconds: 0 } })})`),
    luluListMarkerIds: host.call("luluListMarkerIds()"),
    luluRemoveMarkers: host.call(`luluRemoveMarkers(${literal({ ids: ["a"] })})`),
  });

  it("com sequência ativa: nenhuma lança e todas devolvem JSON válido", () => {
    const host = loadHost(makeSequence({ zeroPoint: ZERO_01H }));
    const results = publicCalls(host);
    expect(results.luluHostPing).toBe("ok");
    for (const [name, raw] of Object.entries(results)) {
      if (name === "luluHostPing") continue;
      expect(() => JSON.parse(raw), name).not.toThrow();
      expect(parse(raw).ok, `${name}: ${raw}`).toBe(true);
    }
    expect(parse(results.updateSingleMarker)).toMatchObject({ ok: true, created: 1 });
    expect(parse(results.luluListMarkerIds)).toEqual({ ok: true, ids: ["a"] });
    expect(parse(results.luluRemoveMarkers)).toEqual({ ok: true, removed: 1, failed: 0 });
  });

  it("sem sequência: nenhuma lança; devolvem no_sequence em JSON válido", () => {
    const host = loadHost(null);
    const results = publicCalls(host);
    expect(results.luluHostPing).toBe("ok");
    for (const [name, raw] of Object.entries(results)) {
      if (name === "luluHostPing") continue;
      expect(parse(raw), name).toEqual({ ok: false, error: "no_sequence" });
    }
  });

  it("sem projeto devolve no_project", () => {
    const host = loadHost(makeSequence());
    // app.project ausente
    expect(parse(host.call("(function(){ var saved = app.project; app.project = null; var r = getActiveSequenceInfo(); app.project = saved; return r; })()"))).toEqual({
      ok: false,
      error: "no_project",
    });
  });

  it("getActiveSequenceInfo devolve os campos que o painel lê", () => {
    const sequence = makeSequence({ zeroPoint: ZERO_01H });
    sequence.setPlayerPosition(String(2 * TICKS_PER_SECOND));
    const info = parse(loadHost(sequence).call("getActiveSequenceInfo()"));
    expect(info).toEqual({
      ok: true,
      name: "Comercial_v03",
      id: "seq-1",
      zeroPointTicks: ZERO_01H,
      timebaseTicks: String(TICKS_PER_SECOND / 24),
      playheadTicks: String(2 * TICKS_PER_SECOND),
      videoDisplayFormat: 100,
    });
  });

  it("seekToTicks move o playhead", () => {
    const sequence = makeSequence();
    const host = loadHost(sequence);
    expect(parse(host.call('seekToTicks("508032000000")'))).toEqual({ ok: true });
    expect(sequence.getPlayerPosition().ticks).toBe("508032000000");
  });

  it("entradas inválidas viram {ok:false} sem lançar", () => {
    const host = loadHost(makeSequence());
    for (const bad of ["", "{", "[1,]", '{"a":1,}', "{'a':1}", "nada", '{"markers":[}', '{"a":1} lixo', "undefined"]) {
      const raw = host.call(`syncLuluMarkers(${JSON.stringify(bad)})`);
      const result = parse(raw);
      expect(result.ok, bad).toBe(false);
      expect(String(result.error)).toContain("json_parse");
    }
    expect(parse(host.call(`updateSingleMarker(${JSON.stringify("{")})`)).ok).toBe(false);
    expect(parse(host.call(`luluRemoveMarkers(${JSON.stringify("")})`)).ok).toBe(false);
    expect(parse(host.call(`updateSingleMarker(${literal({ marker: {} })})`))).toEqual({ ok: false, error: "missing_marker" });
  });

  it("luluFail devolve JSON mínimo escrito à mão se a serialização falhar", () => {
    const host = loadHost(makeSequence());
    const raw = host.call("(function(){ var saved = luluJsonStringify; luluJsonStringify = function(){ throw new Error('x'); }; var r = luluFail('qualquer'); luluJsonStringify = saved; return r; })()");
    expect(raw).toBe('{"ok":false,"error":"host_error"}');
  });
});

describe("texto dos comentários chega idêntico no marcador", () => {
  const samples: Record<string, string> = {
    acentos: "Acentuação, ç, õ, ã, é, ü — “aspas” e ‘apóstrofos’",
    aspas: 'Ele disse "corta aqui" e saiu',
    barra: "Pasta C:\\Projetos\\Lulu e \\n literal",
    quebras: "linha 1\nlinha 2\r\nlinha 3\rfim",
    tab: "col1\tcol2\t\tcol4",
    emoji: "Muito bom 😀👍 (par substituto) e 🇧🇷",
    separadores: "antes\u2028meio\u2029depois",
    controle: "bell\u0007 nul-ish\u0001 fim",
    colchetes: "fecha ] abre [ e [lulu sem dois-pontos]",
    longo: "x".repeat(5000),
  };

  for (const [name, text] of Object.entries(samples)) {
    it(`sync + update preservam "${name}"`, () => {
      const sequence = makeSequence();
      const host = loadHost(sequence);
      const marker = { commentId: "c1", name: `[Equipe] ${text}`, comments: `${text}\n[lulu:c1]`, colorIndex: 4, ticks: "0", seconds: 1 };
      expect(parse(host.call(`syncLuluMarkers(${literal({ markers: [marker] })})`))).toMatchObject({ ok: true, created: 1 });
      const created = sequence.markers.list[0];
      expect(created?.name).toBe(marker.name);
      expect(created?.comments).toBe(marker.comments);
      // update com texto novo
      const next = { ...marker, comments: `${text} (editado)\n[lulu:c1]` };
      expect(parse(host.call(`updateSingleMarker(${literal({ marker: next })})`))).toMatchObject({ ok: true, updated: 1 });
      expect(sequence.markers.list[0]?.comments).toBe(next.comments);
      expect(sequence.markers.list).toHaveLength(1);
    });
  }

  it("a resposta do host só tem ASCII (atravessa o evalScript sem depender de codificação) e o painel a lê igual", () => {
    const sequence = makeSequence();
    sequence.name = "Cena ç 😀 \"x\" \\ y";
    const raw = loadHost(sequence).call("getActiveSequenceInfo()");
    // eslint-disable-next-line no-control-regex
    expect(/^[\u0020-\u007e]*$/.test(raw)).toBe(true);
    expect(parse(raw).name).toBe(sequence.name);
  });
});

describe("serializador e parser ES3", () => {
  const roundTrip = (value: unknown): unknown => {
    const host = loadHost(null);
    const text = JSON.stringify(value);
    return JSON.parse(host.call(`luluJsonStringify(luluJsonParse(${JSON.stringify(text)}))`));
  };

  it("round-trip de objetos e arrays aninhados", () => {
    const samples: unknown[] = [
      {},
      [],
      { a: 1, b: [1, 2, { c: null, d: true, e: false }], f: "x" },
      [[[]], [{}], [[1, [2, [3]]]]],
      { texto: 'a "b" \\ c\n\t\u2028 😀 ç', n: [0, -1, 1.5, 1e21, 1e-7, 123456789012345, -0.25] },
      { chave: { "com espaço": 1, "ç": 2, "😀": 3, "a\"b": 4 } },
      "só uma string",
      12,
      null,
      true,
    ];
    for (const sample of samples) expect(roundTrip(sample)).toEqual(sample);
  });

  it("stringify: tipos especiais", () => {
    const host = loadHost(null);
    const out = (expr: string) => host.call(`luluJsonStringify(${expr})`);
    expect(out("NaN")).toBe("null");
    expect(out("Infinity")).toBe("null");
    expect(out("undefined")).toBe("null");
    expect(out("{ a: undefined, b: function(){}, c: 1 }")).toBe('{"c":1}');
    expect(out("[undefined, function(){}, 2]")).toBe("[null,null,2]");
    expect(out("[NaN, -Infinity]")).toBe("[null,null]");
    expect(out("{}")).toBe("{}");
    expect(out("[]")).toBe("[]");
    expect(out('"\\u0001\\u001f\\u007f\\u00e7"')).toBe('"\\u0001\\u001f\\u007f\\u00e7"');
    expect(out("true")).toBe("true");
    expect(out("-0")).toBe("0");
  });

  it("stringify: só propriedades próprias", () => {
    const host = loadHost(null);
    expect(host.call("(function(){ function P(){ this.own = 1; } P.prototype.herdada = 2; return luluJsonStringify(new P()); })()")).toBe('{"own":1}');
  });

  it("stringify: referência circular não trava (lança e luluFail cobre)", () => {
    const host = loadHost(null);
    expect(() => host.call("(function(){ var a = {}; a.self = a; return luluJsonStringify(a); })()")).toThrow();
    expect(host.call("(function(){ var a = {}; a.self = a; try { return luluJsonStringify(a); } catch (e) { return luluFail(e); } })()")).toContain('"ok":false');
  });

  it("parse: escapes, pares substitutos, números e literais", () => {
    const host = loadHost(null);
    const parseOut = (text: string) => JSON.parse(host.call(`luluJsonStringify(luluJsonParse(${JSON.stringify(text)}))`)) as unknown;
    expect(parseOut('"\\" \\\\ \\/ \\b \\f \\n \\r \\t \\u00e7 \\u0041"')).toBe('" \\ / \b \f \n \r \t ç A');
    expect(parseOut('"\\ud83d\\ude00"')).toBe("😀");
    expect(parseOut(" \n\t\r [ 1 , 2.5e2 , -3 , 0 , 1E+2 , true , false , null ] ")).toEqual([1, 250, -3, 0, 100, true, false, null]);
    expect(parseOut('{"a":{"b":[{}]}}')).toEqual({ a: { b: [{}] } });
  });

  it("parse: rejeita lixo, vírgula sobrando, aspas simples, vazio e profundidade absurda", () => {
    const host = loadHost(null);
    const bad = [
      "", "   ", "{", "}", "[", "]", "[1,]", "[,1]", '{"a":1,}', '{,"a":1}', "{'a':1}", "'a'", "[1 2]", '{"a" 1}', '{"a":}',
      '"sem fim', '"\\x"', '"\\u12"', '"\\u12g4"', '"\n"', '"\t"', "01", "-", "1.", ".5", "+1", "1e", "tru", "nul", "True", "NaN", "Infinity",
      "undefined", "[1] x", "{} {}", '{"a":1}}', "[[[[[[[[[[" , "1 2",
    ];
    for (const text of bad) {
      expect(() => host.call(`luluJsonParse(${JSON.stringify(text)})`), JSON.stringify(text)).toThrow();
    }
    expect(() => host.call(`luluJsonParse(${JSON.stringify("[".repeat(500) + "]".repeat(500))})`)).toThrow();
  });

  it("parse: __proto__ é descartada e constructor vira chave comum (sem poluir protótipo)", () => {
    const host = loadHost(null);
    const out = host.call(
      `(function(){ var o = luluJsonParse(${JSON.stringify('{"__proto__":{"polluted":true},"constructor":{"x":1},"a":2}')}); ` +
        `return luluJsonStringify({ polluted: ({}).polluted === true, protoPolluted: o.polluted === true, hasOwnProto: o.hasOwnProperty("__proto__"), ctor: o.constructor, a: o.a }); })()`,
    );
    expect(JSON.parse(out)).toEqual({ polluted: false, protoPolluted: false, hasOwnProto: false, ctor: { x: 1 }, a: 2 });
  });

  it("o parser lê exatamente o literal que o painel gera (hostArgument)", () => {
    const host = loadHost(makeSequence());
    const payload = { markers: [{ commentId: "id-é", name: 'N "q" \\ \u2028 😀', comments: "a\nb\t[lulu:id-é]", colorIndex: 0, ticks: "123", seconds: 1.25 }] };
    const out = host.call(`luluJsonStringify(luluJsonParse(${literal(payload)}))`);
    expect(JSON.parse(out)).toEqual(payload);
  });
});

describe("zeroPoint e ticks", () => {
  const zeroOf = (zeroPoint: unknown) => {
    const host = loadHost(makeSequence({ zeroPoint }));
    return parse(host.call("getActiveSequenceInfo()")).zeroPointTicks;
  };

  it("String de ticks (o que o Premiere devolve) é preservada", () => {
    expect(zeroOf(ZERO_01H)).toBe(ZERO_01H);
    expect(zeroOf("0")).toBe("0");
  });
  it("número e objeto Time também funcionam", () => {
    expect(zeroOf(914457600000000)).toBe(ZERO_01H);
    expect(zeroOf({ ticks: ZERO_01H })).toBe(ZERO_01H);
    expect(zeroOf({ ticks: 254016000000 })).toBe("254016000000");
  });
  it("vazio, indefinido, lixo ou objeto sem ticks viram 0", () => {
    for (const value of [undefined, null, "", "abc", "12x", {}, { ticks: "" }, { ticks: "x" }, true, []]) {
      expect(zeroOf(value), JSON.stringify(value)).toBe("0");
    }
  });
  it("luluTicksOf devolve a string crua; luluTicksOrZero valida", () => {
    const host = loadHost(null);
    expect(host.call('luluTicksOf("914457600000000")')).toBe(ZERO_01H);
    expect(host.call("luluTicksOf(7)")).toBe("7");
    expect(host.call('luluTicksOf({ ticks: "9" })')).toBe("9");
    expect(host.call("luluTicksOf(undefined)")).toBe("");
    expect(host.call("luluTicksOf({})")).toBe("");
    expect(host.call('luluTicksOrZero("-5")')).toBe("-5");
    expect(host.call('luluTicksOrZero("1.5")')).toBe("0");
  });
  it("playhead continua vindo de Time ({ticks}) e a marcação não muda quando o start vem como Time", () => {
    const sequence = makeSequence({ zeroPoint: ZERO_01H });
    sequence.setPlayerPosition("508032000000");
    expect(parse(loadHost(sequence).call("getActiveSequenceInfo()")).playheadTicks).toBe("508032000000");
  });
});

describe("regra de ouro: marcador do editor (sem tag) nunca é tocado", () => {
  it("sync, update e remove sem JSON global não mexem no marcador manual", () => {
    const sequence = makeSequence();
    const host = loadHost(sequence);
    sequence.markers.createMarker(1);
    const manual = sequence.markers.list[0]!;
    manual.name = "Cena boa";
    manual.comments = "Nota do editor, sem tag";
    manual.color = 4;
    const before = JSON.stringify({ n: manual.name, c: manual.comments, k: manual.color, s: manual.start });
    const marker = { commentId: "c9", name: "[Equipe] a", comments: "t\n[lulu:c9]", colorIndex: 6, ticks: "0", seconds: 3 };
    host.call(`syncLuluMarkers(${literal({ markers: [marker] })})`);
    host.call(`updateSingleMarker(${literal({ marker: { ...marker, comments: "novo\n[lulu:c9]" } })})`);
    host.call(`luluRemoveMarkers(${literal({ ids: ["c9", "nao-existe"] })})`);
    expect(JSON.stringify({ n: manual.name, c: manual.comments, k: manual.color, s: manual.start })).toBe(before);
    expect(sequence.markers.list).toEqual([manual]);
  });
});

describe("check:es3 se defende", () => {
  const withLine = (line: string) => hostSource.replace("function luluHostPing() {", `function luluHostPing() {\n  ${line}`);

  it("falha se alguém recolocar JSON.stringify / JSON.parse", () => {
    expect(checkHostSource(withLine("var x = JSON.stringify({});")).join("\n")).toMatch(/JSON não existe/);
    expect(checkHostSource(withLine("var y = JSON.parse(text);")).join("\n")).toMatch(/JSON não existe/);
    expect(checkHostSource(withLine("var z = typeof JSON;")).join("\n")).toMatch(/JSON não existe/);
  });

  it("falha com as APIs ES5+ da lista", () => {
    const cases = [
      "Array.isArray(a);", "Object.keys(a);", "Object.values(a);", "Object.entries(a);", "Object.assign({}, a);", "a.trim();",
      "a.forEach(f);", "a.map(f);", "a.filter(f);", "a.includes(1);", "a.startsWith('x');", "a.endsWith('x');", "a.some(f);", "Date.now();",
    ];
    for (const line of cases) expect(checkHostSource(withLine(line)).length, line).toBeGreaterThan(0);
  });

  it("não reclama de JSON dentro de comentário ou de texto, nem se confunde com aspas dentro de aspas", () => {
    expect(checkHostSource(withLine("// JSON.stringify aqui e so comentario"))).toEqual([]);
    expect(checkHostSource(withLine("/* JSON.parse */"))).toEqual([]);
    expect(checkHostSource(withLine('var t = "JSON.stringify";'))).toEqual([]);
    expect(checkHostSource(withLine("var q = '\"'; var r = 'JSON';"))).toEqual([]);
    expect(checkHostSource(withLine("var re = /\"JSON\"/;"))).toEqual([]);
  });

  it("continua barrando a sintaxe antiga", () => {
    for (const line of ["const a = 1;", "let b = 2;", "var f = (x) => x;", "var t = `x`;", "var a = [1,];", "var s = [...a];"]) {
      expect(checkHostSource(withLine(line)).length, line).toBeGreaterThan(0);
    }
  });

  it("stripNonCode mantém as quebras de linha (números de linha corretos)", () => {
    const source = 'a /* x\ny */ b "s" // c\nd';
    expect(stripNonCode(source).split("\n")).toHaveLength(source.split("\n").length);
  });
});
