import { describe, expect, it } from "vitest";
import { ResolveBridge, MSG_OPEN_EDIT_PAGE } from "../src/resolveBridge";
import { RESOLVE_COLOR_BY_TONE } from "../src/resolve/markers";
import { FakeResolve, comment } from "./fakeResolve";

const FRAME_MS_24 = 1000 / 24;
const ms = (frame: number) => Math.round(frame * FRAME_MS_24 * 1000) / 1000;

function setup() {
  const fake = new FakeResolve();
  return { fake, bridge: new ResolveBridge(fake) };
}

describe("cores", () => {
  it("resolvido→Green, desenho→Red, cliente→Yellow, freela→Cyan, equipe→Blue", () => {
    expect(RESOLVE_COLOR_BY_TONE).toEqual({ green: "Green", red: "Red", orange: "Yellow", cyan: "Cyan", blue: "Blue" });
  });

  it("cada comentário sai com a cor do seu estado", async () => {
    const { fake, bridge } = setup();
    const drawing = { id: "a1", tool: "arrow" as const, color: "#f00", points: [{ x: 0.1, y: 0.1 }] };
    await bridge.syncMarkers(
      [
        comment({ id: "c-resolvido", timecode_ms: ms(10), resolved: true }),
        comment({ id: "c-desenho", timecode_ms: ms(20), annotations: [drawing] }),
        comment({ id: "c-cliente", timecode_ms: ms(30), author_tipo: "cliente" }),
        comment({ id: "c-freela", timecode_ms: ms(40), author_tipo: "freela" }),
        comment({ id: "c-equipe", timecode_ms: ms(50), author_tipo: "equipe" }),
      ],
      0,
    );
    const colors = Object.fromEntries(fake.luluMarkers().map(([frame, m]) => [frame, m.color]));
    expect(colors).toEqual({ 10: "Green", 20: "Red", 30: "Yellow", 40: "Cyan", 50: "Blue" });
  });
});

describe("frameId relativo ao início da timeline", () => {
  it("comentário em 0 ms cai no quadro 0 mesmo com TC inicial 01:00:00:00", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "x", timecode_ms: 0 })], 0);
    expect([...fake.markers.keys()]).toEqual([0]);
    expect(fake.markers.get(0)?.customData).toBe("lulu:x");
    expect(fake.markers.get(0)?.duration).toBe(1);
    expect(fake.markers.get(0)?.note).toContain("[lulu:x]");
  });

  it("deslocamento e modo TC absoluto mudam o quadro; nunca antes de 0", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "x", timecode_ms: ms(48) })], ms(2));
    expect([...fake.markers.keys()]).toEqual([50]);

    const abs = setup();
    abs.bridge.setTimecodeMode("absolute");
    // 01:00:00:00 a 24 fps = 3600 s: o comentário já inclui o TC inicial.
    const result = await abs.bridge.syncMarkers([comment({ id: "y", timecode_ms: 3600 * 1000 + ms(5) }), comment({ id: "z", timecode_ms: 100 })], 0);
    expect([...abs.fake.markers.keys()].sort((a, b) => a - b)).toEqual([0, 5]);
    expect(result.clamped).toBe(1);
  });

  it("23.976 usa a grade de 23.976", async () => {
    const { fake, bridge } = setup();
    fake.frameRate = "23.976";
    await bridge.syncMarkers([comment({ id: "x", timecode_ms: 1001 })], 0);
    expect([...fake.markers.keys()]).toEqual([24]);
  });
});

describe("idempotência e atualização", () => {
  const set = () => [1, 2, 3, 4].map((n) => comment({ id: `c${n}`, timecode_ms: ms(n * 24) }));

  it("1ª sincronização cria N; a 2ª não cria nem atualiza nada", async () => {
    const { fake, bridge } = setup();
    const first = await bridge.syncMarkers(set(), 0);
    expect(first).toMatchObject({ created: 4, updated: 0, unchanged: 0, collisions: 0 });
    const addsAfterFirst = fake.addCalls.length;
    const second = await bridge.syncMarkers(set(), 0);
    expect(second).toMatchObject({ created: 0, updated: 0, unchanged: 4, collisions: 0 });
    expect(fake.addCalls.length).toBe(addsAfterFirst);
    expect(fake.deleteCalls).toEqual([]);
    expect(fake.luluMarkers()).toHaveLength(4);
  });

  it("comentário resolvido: o marcador é recriado em verde, sem duplicar", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers(set(), 0);
    const changed = set().map((c) => (c.id === "c2" ? { ...c, resolved: true } : c));
    const result = await bridge.syncMarkers(changed, 0);
    expect(result).toMatchObject({ created: 0, updated: 1, unchanged: 3 });
    expect(fake.luluMarkers()).toHaveLength(4);
    expect(fake.markers.get(48)?.color).toBe("Green");
    expect(fake.markers.get(48)?.name).toContain("[OK]");
    expect(fake.deleteCalls).toEqual([48]);
  });

  it("comentário que mudou de quadro é movido (apaga e recria), sem sobrar o antigo", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers(set(), 0);
    const moved = set().map((c) => (c.id === "c1" ? { ...c, timecode_ms: ms(100) } : c));
    const result = await bridge.syncMarkers(moved, 0);
    expect(result.updated).toBe(1);
    expect(fake.markers.has(24)).toBe(false);
    expect(fake.markers.get(100)?.customData).toBe("lulu:c1");
  });

  it("marcadores da Lulu de comentários que não vieram agora ficam; marcadores do editor nunca são tocados", async () => {
    const { fake, bridge } = setup();
    fake.markers.set(7, { color: "Pink", duration: 1, note: "minha nota", name: "Editor", customData: "" });
    await bridge.syncMarkers(set(), 0);
    await bridge.syncMarkers([set()[0]!], 0);
    expect(fake.luluMarkers()).toHaveLength(4);
    expect(fake.markers.get(7)).toEqual({ color: "Pink", duration: 1, note: "minha nota", name: "Editor", customData: "" });
  });

  it("aceita chaves do Resolve como número de quadro vindo em texto ('48.0')", async () => {
    const { normalizeMarkers } = await import("../src/resolve/api");
    const map = normalizeMarkers({ "48.0": { color: "Blue", duration: 1.0, note: "n", name: "m", customData: "lulu:a" }, "x": { color: "Blue" } });
    expect([...map.keys()]).toEqual([48]);
  });

  it("duas sincronizações ao mesmo tempo não duplicam marcador", async () => {
    const { fake, bridge } = setup();
    const [a, b] = await Promise.all([bridge.syncMarkers(set(), 0), bridge.syncMarkers(set(), 0)]);
    expect(a.created + b.created).toBe(4);
    expect(fake.luluMarkers()).toHaveLength(4);
  });
});

describe("vários comentários no mesmo quadro: um marcador só", () => {
  it("agrupa 2 e 3 comentários, guarda todos os ids e conta os conflitos", async () => {
    const { fake, bridge } = setup();
    const two = [comment({ id: "a", timecode_ms: ms(24), author_tipo: "cliente", body: "Primeiro" }), comment({ id: "b", timecode_ms: ms(24), body: "Segundo" })];
    const r2 = await bridge.syncMarkers(two, 0);
    expect(r2).toMatchObject({ created: 1, collisions: 1 });
    const marker = fake.markers.get(24)!;
    expect(marker.customData).toBe("lulu:a,b");
    expect(marker.name).toBe("[2 comentários] [Equipe] Ana");
    expect(marker.color).toBe("Blue");
    expect(marker.note).toBe("Primeiro\n[lulu:a]\n---\nSegundo\n[lulu:b]");

    const fresh = setup();
    const three = [...two, comment({ id: "c", timecode_ms: ms(24), author_tipo: "freela" })];
    const r3 = await fresh.bridge.syncMarkers(three, 0);
    expect(r3).toMatchObject({ created: 1, collisions: 2 });
    expect(fresh.fake.markers.get(24)?.customData).toBe("lulu:a,b,c");
    expect(fresh.fake.luluMarkers()).toHaveLength(1);
  });

  it("sincronizar de novo não duplica; resolver um deles atualiza o grupo", async () => {
    const { fake, bridge } = setup();
    const group = [comment({ id: "a", timecode_ms: ms(24) }), comment({ id: "b", timecode_ms: ms(24), author_tipo: "cliente" })];
    await bridge.syncMarkers(group, 0);
    expect(await bridge.syncMarkers(group, 0)).toMatchObject({ created: 0, updated: 0, unchanged: 1, collisions: 1 });
    expect(fake.luluMarkers()).toHaveLength(1);

    const resolved = group.map((c) => (c.id === "a" ? { ...c, resolved: true } : c));
    expect(await bridge.syncMarkers(resolved, 0)).toMatchObject({ created: 0, updated: 1, unchanged: 0 });
    expect(fake.luluMarkers()).toHaveLength(1);
    expect(fake.markers.get(24)?.customData).toBe("lulu:a,b");
    // O aberto (cliente) manda na cor: o grupo não fica verde.
    expect(fake.markers.get(24)?.color).toBe("Yellow");

    const all = resolved.map((c) => ({ ...c, resolved: true }));
    await bridge.syncMarkers(all, 0);
    expect(fake.markers.get(24)?.color).toBe("Green");
  });

  it("prioridade da cor: Equipe/Freela > Cliente > Desenho > OK", async () => {
    const { fake, bridge } = setup();
    const drawing = { id: "d", tool: "rect" as const, color: "#f00", points: [] };
    await bridge.syncMarkers(
      [
        comment({ id: "1", timecode_ms: ms(24), resolved: true }),
        comment({ id: "2", timecode_ms: ms(24), annotations: [drawing] }),
        comment({ id: "3", timecode_ms: ms(24), author_tipo: "cliente" }),
      ],
      0,
    );
    expect(fake.markers.get(24)?.color).toBe("Yellow");
    const second = setup();
    await second.bridge.syncMarkers(
      [comment({ id: "1", timecode_ms: ms(24), resolved: true }), comment({ id: "2", timecode_ms: ms(24), annotations: [drawing] })],
      0,
    );
    expect(second.fake.markers.get(24)?.color).toBe("Red");
  });

  it("reagrupamento: quando um comentário sai do quadro, o marcador do grupo antigo é substituído", async () => {
    const { fake, bridge } = setup();
    const a = comment({ id: "a", timecode_ms: ms(24) });
    const b = comment({ id: "b", timecode_ms: ms(24) });
    await bridge.syncMarkers([a, b], 0);
    await bridge.syncMarkers([a, { ...b, timecode_ms: ms(60) }], 0);
    expect(fake.luluMarkers().map(([frame, m]) => [frame, m.customData])).toEqual([[24, "lulu:a"], [60, "lulu:b"]]);
  });
});

describe("marcador do editor no mesmo quadro", () => {
  it("o da Lulu vai para o próximo livre, o do editor fica intacto; quando o quadro libera, volta", async () => {
    const { fake, bridge } = setup();
    const editorMarker = { color: "Pink", duration: 1, note: "do editor", name: "Corte", customData: "" };
    fake.markers.set(24, editorMarker);
    fake.markers.set(25, { ...editorMarker, name: "Outro" });
    const list = [comment({ id: "a", timecode_ms: ms(24) })];

    const first = await bridge.syncMarkers(list, 0);
    expect(first).toMatchObject({ created: 1, collisions: 1 });
    expect(fake.markers.get(24)).toEqual(editorMarker);
    expect(fake.markers.get(26)?.customData).toBe("lulu:a");
    expect(fake.markers.get(26)?.note).toContain("(movido 2 quadro(s): o quadro original já tinha um marcador)");

    // Estável: sincronizar de novo não mexe.
    expect(await bridge.syncMarkers(list, 0)).toMatchObject({ created: 0, updated: 0, unchanged: 1 });

    // O editor apaga o marcador dele no quadro original: o da Lulu volta.
    fake.markers.delete(24);
    const back = await bridge.syncMarkers(list, 0);
    expect(back).toMatchObject({ created: 0, updated: 1, collisions: 0 });
    expect(fake.markers.get(24)?.customData).toBe("lulu:a");
    expect(fake.markers.has(26)).toBe(false);
    expect(fake.markers.get(25)?.name).toBe("Outro");
  });

  it("sem quadro livre nos 24 à frente: não cria e conta conflito", async () => {
    const { fake, bridge } = setup();
    for (let f = 24; f <= 48; f += 1) fake.markers.set(f, { color: "Pink", duration: 1, note: "", name: `E${f}`, customData: "" });
    const result = await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(24) })], 0);
    expect(result).toMatchObject({ created: 0, updated: 0, collisions: 1 });
    expect(fake.luluMarkers()).toHaveLength(0);
    expect(fake.markers.size).toBe(25);
  });

  it("AddMarker recusando (quadro ocupado que a leitura não mostrou) tenta o próximo quadro", async () => {
    const { fake, bridge } = setup();
    fake.blocked.add(24);
    const result = await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(24) })], 0);
    expect(result).toMatchObject({ created: 1, collisions: 1 });
    expect(fake.markers.get(25)?.customData).toBe("lulu:a");
  });
});

describe("mover o playhead", () => {
  it("usa TC inicial e drop frame", async () => {
    const { fake, bridge } = setup();
    await bridge.seekToMs(ms(36), 0);
    expect(fake.seeks).toEqual(["01:00:01:12"]);

    const df = setup();
    df.fake.frameRate = "29.97 DF";
    df.fake.startTimecode = "01:00:00;00";
    df.fake.startFrame = 107892;
    await df.bridge.seekToMs(60000 * 1.001, 0);
    expect(df.fake.seeks).toEqual(["01:01:00;02"]);
  });

  it("pede a página Edit em Media/Fusion ou quando o Resolve recusa, sem trocar de página", async () => {
    for (const page of ["media", "fusion"]) {
      const { fake, bridge } = setup();
      fake.page = page;
      await expect(bridge.seekToMs(1000, 0)).rejects.toThrow(MSG_OPEN_EDIT_PAGE);
      expect(fake.seeks).toEqual([]);
    }
    const { fake, bridge } = setup();
    fake.seekAllowed = false;
    await expect(bridge.seekToMs(1000, 0)).rejects.toThrow("Abra a página Edit do DaVinci Resolve para mover o playhead.");
    expect(fake.page).toBe("edit");
  });

  it("Cut, Color, Fairlight e Deliver movem normalmente", async () => {
    for (const page of ["cut", "color", "fairlight", "deliver"]) {
      const { fake, bridge } = setup();
      fake.page = page;
      await bridge.seekToMs(0, 0);
      expect(fake.seeks).toEqual(["01:00:00:00"]);
    }
  });
});

describe("timeline ativa", () => {
  it("sem projeto ou sem timeline devolve null; sincronizar avisa", async () => {
    const a = setup();
    a.fake.project = false;
    expect(await a.bridge.getActiveSequence()).toBeNull();
    const b = setup();
    b.fake.timeline = false;
    expect(await b.bridge.getActiveSequence()).toBeNull();
    await expect(b.bridge.syncMarkers([comment({ id: "x" })], 0)).rejects.toThrow("Nenhuma timeline ativa");
  });

  it("lê nome, id, FPS, TC inicial e playhead", async () => {
    const { fake, bridge } = setup();
    fake.current = "01:00:02:00";
    const sequence = await bridge.getActiveSequence();
    expect(sequence?.name).toBe("Comercial_Verao_v03");
    expect(sequence?.id).toBe("tl-1");
    expect(sequence?.fpsLabel).toBe("24");
    expect(BigInt(sequence!.playheadTicks) / BigInt(sequence!.ticksPerFrame)).toBe(48n);
  });

  it("avisa quem escuta quando o playhead muda", async () => {
    const { fake, bridge } = setup();
    const seen: Array<string | null> = [];
    const stop = bridge.onSequenceChange((s) => seen.push(s ? s.playheadTicks : null));
    await new Promise((r) => setTimeout(r, 30));
    fake.current = "01:00:01:00";
    await bridge.seekToMs(1000, 0);
    await new Promise((r) => setTimeout(r, 1100));
    stop();
    expect(seen.length).toBeGreaterThanOrEqual(2);
  });
});
