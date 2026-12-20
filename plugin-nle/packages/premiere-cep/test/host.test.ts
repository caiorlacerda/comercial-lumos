import { describe, expect, it } from "vitest";
import { FakeMarker, loadHost, makeMarker, makeSequence, parse } from "./fakePremiere";

function setup(options: { reuseSameTime?: boolean } = {}) {
  const sequence = makeSequence(options);
  const host = loadHost(sequence);
  const manual = makeMarker(1, "Cena boa", "Nota do editor, sem tag", 4);
  sequence.markers.list.push(manual);
  return { sequence, host, manual, markers: sequence.markers };
}

function lulu(markers: { list: FakeMarker[] }, seconds: number, id: string, extra = ""): FakeMarker {
  const marker = makeMarker(seconds, `[Equipe] ${id}`, `texto\n[lulu:${id}]${extra}`, 6);
  markers.list.push(marker);
  markers.list.sort((a, b) => a.start.seconds - b.start.seconds);
  return marker;
}

function snapshot(marker: FakeMarker) {
  return JSON.stringify({ n: marker.name, c: marker.comments, s: marker.start, e: marker.end, k: marker.color });
}

describe("luluListMarkerIds", () => {
  it("lista só ids da Lulu e ignora marcador manual", () => {
    const { host, markers } = setup();
    lulu(markers, 2, "a");
    lulu(markers, 3, "b");
    const result = parse<{ ok: boolean; ids: string[] }>(host.call("luluListMarkerIds()"));
    expect(result.ok).toBe(true);
    expect(result.ids).toEqual(["a", "b"]);
  });

  it("lista todas as tags de um marcador, sem repetir", () => {
    const { host, markers } = setup();
    lulu(markers, 2, "a", " [lulu:b]");
    lulu(markers, 3, "a");
    const result = parse<{ ids: string[] }>(host.call("luluListMarkerIds()"));
    expect(result.ids).toEqual(["a", "b"]);
  });

  it("sem marcadores da Lulu devolve lista vazia", () => {
    const { host } = setup();
    expect(parse(host.call("luluListMarkerIds()"))).toEqual({ ok: true, ids: [] });
  });

  it("tag aberta sem ] é ignorada", () => {
    const { host, markers } = setup();
    markers.list.push(makeMarker(9, "x", "texto [lulu:quebrada", 0));
    expect(parse(host.call("luluListMarkerIds()"))).toEqual({ ok: true, ids: [] });
  });

  it("sem sequência ativa devolve no_sequence", () => {
    const host = loadHost(null);
    expect(parse(host.call("luluListMarkerIds()"))).toEqual({ ok: false, error: "no_sequence" });
  });
});

describe("luluRemoveMarkers", () => {
  const call = (host: ReturnType<typeof loadHost>, ids: unknown[]) =>
    parse<{ ok: boolean; removed?: number; failed?: number; error?: string }>(
      host.call(`luluRemoveMarkers(${JSON.stringify(JSON.stringify({ ids }))})`),
    );

  it("remove só os da lista e preserva o manual", () => {
    const { host, markers, manual } = setup();
    const keep = lulu(markers, 2, "keep");
    lulu(markers, 3, "gone1");
    lulu(markers, 4, "gone2");
    const before = snapshot(manual);
    const result = call(host, ["gone1", "gone2"]);
    expect(result).toEqual({ ok: true, removed: 2, failed: 0 });
    expect(markers.list).toEqual([manual, keep]);
    expect(snapshot(manual)).toBe(before);
  });

  it("preserva o marcador manual no mesmo quadro do marcador removido", () => {
    const { host, markers, manual } = setup();
    lulu(markers, 1, "mesmo-quadro");
    expect(markers.list).toHaveLength(2);
    expect(call(host, ["mesmo-quadro"]).removed).toBe(1);
    expect(markers.list).toEqual([manual]);
  });

  it("nunca apaga marcador sem tag, mesmo que o nome pareça da Lulu", () => {
    const { host, markers } = setup();
    const lookalike = makeMarker(5, "[Equipe] a", "id a sem colchete lulu:a", 6);
    markers.list.push(lookalike);
    expect(call(host, ["a", "lulu:a", "Cena boa"]).removed).toBe(0);
    expect(markers.list).toContain(lookalike);
    expect(markers.list).toHaveLength(2);
  });

  it("lista vazia ou inválida não apaga nada", () => {
    const { host, markers } = setup();
    lulu(markers, 2, "a");
    expect(call(host, []).removed).toBe(0);
    expect(call(host, ["", 7, null]).removed).toBe(0);
    expect(markers.list).toHaveLength(2);
  });

  it("id desconhecido não apaga nada", () => {
    const { host, markers } = setup();
    lulu(markers, 2, "a");
    expect(call(host, ["zzz"]).removed).toBe(0);
    expect(markers.list).toHaveLength(2);
  });

  it("marcador com duas tags é apagado se qualquer uma estiver na lista", () => {
    const { host, markers } = setup();
    lulu(markers, 2, "a", " [lulu:b]");
    expect(call(host, ["b"]).removed).toBe(1);
    expect(markers.list).toHaveLength(1);
  });

  it("falha ao apagar um marcador não derruba os outros e é contada", () => {
    const { host, markers } = setup();
    const stuck = lulu(markers, 2, "a");
    lulu(markers, 3, "b");
    markers.deleteFailures.add(stuck);
    expect(call(host, ["a", "b"])).toEqual({ ok: true, removed: 1, failed: 1 });
    expect(markers.list).toContain(stuck);
  });

  it("JSON inválido vira erro, não exceção", () => {
    const { host } = setup();
    const result = parse<{ ok: boolean }>(host.call('luluRemoveMarkers("{nope")'));
    expect(result.ok).toBe(false);
  });

  it("sem sequência ativa devolve no_sequence", () => {
    expect(parse(loadHost(null).call('luluRemoveMarkers("{\\"ids\\":[\\"a\\"]}")'))).toEqual({
      ok: false,
      error: "no_sequence",
    });
  });
});

describe("funções antigas continuam funcionando", () => {
  it("ping, informação da sequência e seek", () => {
    const { host, sequence } = setup();
    expect(host.call("luluHostPing()")).toBe("ok");
    const info = parse<{ ok: boolean; name: string; timebaseTicks: string }>(host.call("getActiveSequenceInfo()"));
    expect(info.ok).toBe(true);
    expect(info.name).toBe("Comercial_v03");
    expect(parse(host.call('seekToTicks("254016000000")'))).toEqual({ ok: true });
    expect(sequence.getPlayerPosition().ticks).toBe("254016000000");
  });

  it("syncLuluMarkers cria, atualiza e não mexe no manual", () => {
    const { host, markers, manual } = setup();
    const before = snapshot(manual);
    const item = {
      commentId: "c1",
      name: "[Equipe] Ana",
      comments: "Olha\n[lulu:c1]",
      colorIndex: 6,
      ticks: "508032000000",
      seconds: 2,
    };
    const first = parse(host.call(`syncLuluMarkers(${JSON.stringify(JSON.stringify({ markers: [item] }))})`));
    expect(first).toMatchObject({ ok: true, created: 1, updated: 0, unchanged: 0 });
    const again = parse(host.call(`syncLuluMarkers(${JSON.stringify(JSON.stringify({ markers: [item] }))})`));
    expect(again).toMatchObject({ created: 0, unchanged: 1 });
    const changed = { ...item, name: "[OK] Ana", colorIndex: 0 };
    const third = parse(host.call(`updateSingleMarker(${JSON.stringify(JSON.stringify({ marker: changed }))})`));
    expect(third).toMatchObject({ created: 0, updated: 1 });
    expect(markers.list).toHaveLength(2);
    expect(snapshot(manual)).toBe(before);
  });

  it("criar no mesmo instante de um marcador manual conta colisão e não o altera", () => {
    const { host, manual } = setup({ reuseSameTime: true });
    const before = snapshot(manual);
    const item = { commentId: "c1", name: "[Equipe] Ana", comments: "x\n[lulu:c1]", colorIndex: 6, ticks: "254016000000", seconds: 1 };
    const result = parse<{ collisions: number; created: number }>(
      host.call(`syncLuluMarkers(${JSON.stringify(JSON.stringify({ markers: [item] }))})`),
    );
    expect(result.collisions).toBe(1);
    expect(result.created).toBe(0);
    expect(snapshot(manual)).toBe(before);
  });
});
