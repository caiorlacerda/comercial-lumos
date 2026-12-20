import { applyReconcile, planReconcile, type Comment } from "@lulu/core";
import { describe, expect, it } from "vitest";
import { PremiereBridge } from "../src/cepBridge";
import { FakeMarker, FakeSequence, loadHost, makeMarker, makeSequence } from "./fakePremiere";

function comment(partial: Partial<Comment> & Pick<Comment, "id">): Comment {
  return {
    timecode_ms: 1000,
    author_name: "Ana",
    author_tipo: "equipe",
    body: "Olha este corte",
    resolved: false,
    created_at: "2026-12-18T12:00:00.000Z",
    annotations: [],
    replies: [],
    ...partial,
  };
}

function setup(options: { reuseSameTime?: boolean } = {}) {
  const sequence = makeSequence(options);
  const host = loadHost(sequence);
  const bridge = new PremiereBridge({
    evalScript: (script, callback) => host.evalScript(script, callback),
    openURLInDefaultBrowser: () => undefined,
    getSystemPath: () => "/ext",
  });
  // O host já está "carregado" no vm; o ping do bridge acha luluHostPing.
  return { sequence, bridge };
}

function luluMarkers(sequence: FakeSequence): FakeMarker[] {
  return sequence.markers.list.filter((marker) => marker.comments.includes("[lulu:"));
}

function byId(sequence: FakeSequence, id: string): FakeMarker {
  const found = sequence.markers.list.find((marker) => marker.comments.includes(`[lulu:${id}]`));
  if (!found) throw new Error(`marcador ${id} ausente`);
  return found;
}

function snapshot(marker: FakeMarker) {
  return JSON.stringify({ n: marker.name, c: marker.comments, s: marker.start, e: marker.end, k: marker.color });
}

async function reconcile(bridge: PremiereBridge, comments: Comment[]) {
  const existing = await bridge.listLuluMarkerIds();
  const plan = planReconcile(existing, comments);
  const result = await applyReconcile(bridge, plan, 0);
  return { plan, result };
}

describe("PremiereBridge.listLuluMarkerIds / removeLuluMarkers", () => {
  it("lista e remove via host", async () => {
    const { sequence, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: 2000 }), comment({ id: "b", timecode_ms: 3000 })], 0);
    expect((await bridge.listLuluMarkerIds()).sort()).toEqual(["a", "b"]);
    expect(await bridge.removeLuluMarkers(["a"])).toBe(1);
    expect(await bridge.listLuluMarkerIds()).toEqual(["b"]);
    expect(await bridge.removeLuluMarkers([])).toBe(0);
    expect(luluMarkers(sequence)).toHaveLength(1);
  });

  it("falha parcial do host vira erro claro", async () => {
    const { sequence, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: 2000 })], 0);
    sequence.markers.deleteFailures.add(byId(sequence, "a"));
    await expect(bridge.removeLuluMarkers(["a"])).rejects.toThrow(/não conseguiu remover 1/);
  });

  it("sem sequência ativa: erro em português", async () => {
    const host = loadHost(null);
    const bridge = new PremiereBridge({
      evalScript: (script, callback) => host.evalScript(script, callback),
      openURLInDefaultBrowser: () => undefined,
      getSystemPath: () => "/ext",
    });
    await expect(bridge.listLuluMarkerIds()).rejects.toThrow("Nenhuma sequência ativa no Premiere.");
  });
});

describe("reconciliação ponta a ponta (core + bridge + host)", () => {
  it("v1 -> v2: resolvido, mantido, novo, obsoleto removido e marcador manual preservado", async () => {
    const { sequence, bridge } = setup();
    const manualAlone = makeMarker(1, "Cena boa", "Nota do editor", 4);
    const manualSameFrame = makeMarker(2, "Corte aqui", "Outra nota", 5);
    sequence.markers.list.push(manualAlone, manualSameFrame);
    const manualBefore = [snapshot(manualAlone), snapshot(manualSameFrame)];

    const v1 = [
      comment({ id: "c1", timecode_ms: 2000, body: "Subir o áudio" }),
      comment({ id: "c2", timecode_ms: 5000, body: "Cortar antes" }),
      comment({ id: "c3", timecode_ms: 8000, body: "Só existe na v1" }),
    ];
    const first = await reconcile(bridge, v1);
    expect(first.plan.summary).toEqual({ resolvidos: 0, mantidos: 0, novos: 3, removidos: 0 });
    expect(first.result).toMatchObject({ removedMarkers: 0, created: 3, collisions: 0 });
    expect(luluMarkers(sequence)).toHaveLength(3);
    expect(sequence.markers.list).toHaveLength(5);
    const c2Before = snapshot(byId(sequence, "c2"));

    const v2 = [
      comment({ id: "c1", timecode_ms: 2000, body: "Subir o áudio", resolved: true }),
      comment({ id: "c2", timecode_ms: 5000, body: "Cortar antes" }),
      comment({ id: "c4", timecode_ms: 12000, body: "Novo na v2" }),
    ];
    const second = await reconcile(bridge, v2);
    expect(second.plan.summary).toEqual({ resolvidos: 1, mantidos: 1, novos: 1, removidos: 1 });
    expect(second.plan.removed).toEqual(["c3"]);
    expect(second.result).toMatchObject({ removedMarkers: 1, created: 1, updated: 1, unchanged: 1, collisions: 0 });

    const c1 = byId(sequence, "c1");
    expect(c1.name.startsWith("[OK]")).toBe(true);
    expect(c1.color).toBe(0);
    expect(snapshot(byId(sequence, "c2"))).toBe(c2Before);
    expect(byId(sequence, "c4").start.seconds).toBe(12);
    expect(sequence.markers.list.some((marker) => marker.comments.includes("[lulu:c3]"))).toBe(false);
    expect(luluMarkers(sequence)).toHaveLength(3);

    expect(sequence.markers.list).toContain(manualAlone);
    expect(sequence.markers.list).toContain(manualSameFrame);
    expect([snapshot(manualAlone), snapshot(manualSameFrame)]).toEqual(manualBefore);

    const third = await reconcile(bridge, v2);
    expect(third.plan.summary).toEqual({ resolvidos: 1, mantidos: 2, novos: 0, removidos: 0 });
    expect(third.result).toMatchObject({ removedMarkers: 0, created: 0, updated: 0, unchanged: 3 });
  });

  it("remover o obsoleto no mesmo quadro de um manual deixa o manual intacto", async () => {
    const { sequence, bridge } = setup();
    const manual = makeMarker(4, "Nota", "do editor", 5);
    sequence.markers.list.push(manual);
    await bridge.syncMarkers([comment({ id: "old", timecode_ms: 4000 })], 0);
    expect(sequence.markers.list).toHaveLength(2);
    const { plan, result } = await reconcile(bridge, [comment({ id: "new", timecode_ms: 9000 })]);
    expect(plan.removed).toEqual(["old"]);
    expect(result.removedMarkers).toBe(1);
    expect(sequence.markers.list).toContain(manual);
    expect(snapshot(manual)).toBe(JSON.stringify({ n: "Nota", c: "do editor", s: manual.start, e: manual.end, k: 5 }));
    expect(luluMarkers(sequence).map((marker) => marker.comments.includes("[lulu:new]"))).toEqual([true]);
  });

  it("Premiere que reaproveita o marcador no mesmo instante: comentário novo vira colisão, manual intacto", async () => {
    const { sequence, bridge } = setup({ reuseSameTime: true });
    const manual = makeMarker(3, "Nota", "do editor", 5);
    sequence.markers.list.push(manual);
    const before = snapshot(manual);
    const { result } = await reconcile(bridge, [comment({ id: "x", timecode_ms: 3000 })]);
    expect(result.collisions).toBe(1);
    expect(result.created).toBe(0);
    expect(snapshot(manual)).toBe(before);
    expect(luluMarkers(sequence)).toHaveLength(0);
  });
});
