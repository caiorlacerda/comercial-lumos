import { applyReconcile, planReconcile, type Comment } from "@lulu/core";
import { describe, expect, it } from "vitest";
import { ResolveBridge } from "../src/resolveBridge";
import { createIpcPngExporter, createDownloadPngExporter } from "../src/resolve/exporter";
import { FakeResolve, comment } from "./fakeResolve";

const FRAME_MS_24 = 1000 / 24;
const ms = (frame: number) => Math.round(frame * FRAME_MS_24 * 1000) / 1000;

function setup() {
  const fake = new FakeResolve();
  return { fake, bridge: new ResolveBridge(fake) };
}

/** O que a Lulu faz ao reconciliar: lê os ids da timeline, planeja e aplica. */
async function reconcile(bridge: ResolveBridge, comments: Comment[]) {
  const existing = await bridge.listLuluMarkerIds();
  const plan = planReconcile(existing, comments);
  const result = await applyReconcile(bridge, plan, 0);
  return { plan, result };
}

describe("listLuluMarkerIds", () => {
  it("lista só ids de marcador da Lulu, inclusive de marcador agrupado; marcador do editor nunca entra", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(10) }), comment({ id: "b", timecode_ms: ms(10) }), comment({ id: "c", timecode_ms: ms(50) })], 0);
    fake.addManual(200, "Green", "[OK] Ana", "[lulu:zzz] parece da Lulu");
    fake.addManual(210, "Blue", "x", "n", " lulu:espaco-antes");
    fake.addManual(220, "Blue", "x", "n", "LULU:maiusculo");
    fake.addManual(230, "Blue", "x", "n", "outro:a");
    expect([...(await bridge.listLuluMarkerIds())].sort()).toEqual(["a", "b", "c"]);
  });

  it("timeline sem marcador devolve lista vazia", async () => {
    expect(await setup().bridge.listLuluMarkerIds()).toEqual([]);
  });
});

describe("removeLuluMarkers", () => {
  it("apaga só marcador da Lulu com algum dos ids e devolve quantos", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(10) }), comment({ id: "b", timecode_ms: ms(40) }), comment({ id: "c", timecode_ms: ms(70) })], 0);
    fake.addManual(100);
    expect(await bridge.removeLuluMarkers(["a", "c", "nao-existe"])).toBe(2);
    expect([...fake.markers.keys()].sort((x, y) => x - y)).toEqual([40, 100]);
  });

  it("marcador agrupado com um id a remover é apagado inteiro", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(10) }), comment({ id: "b", timecode_ms: ms(10) })], 0);
    expect(fake.luluMarkers()).toHaveLength(1);
    expect(await bridge.removeLuluMarkers(["a"])).toBe(1);
    expect(fake.markers.size).toBe(0);
  });

  it("nunca toca marcador do editor, nem com a mesma cor, nome ou nota de um da Lulu", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(10), resolved: true })], 0);
    const lulu = fake.markers.get(10)!;
    fake.addManual(50, lulu.color, lulu.name, lulu.note, "");
    fake.addManual(60, lulu.color, lulu.name, "[lulu:a]\nmanual", "");
    fake.addManual(70, "Blue", "x", "n", "lulu-a");
    fake.addManual(80, "Blue", "x", "n", " lulu:a");
    expect(await bridge.removeLuluMarkers(["a"])).toBe(1);
    expect([...fake.markers.keys()].sort((x, y) => x - y)).toEqual([50, 60, 70, 80]);
    expect(fake.deleteCalls).toEqual([10]);
  });

  it("lista vazia ou ids vazios não leem nem apagam nada", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(10) })], 0);
    expect(await bridge.removeLuluMarkers([])).toBe(0);
    expect(await bridge.removeLuluMarkers([""])).toBe(0);
    expect(fake.deleteCalls).toEqual([]);
  });
});

describe("reconciliação ponta a ponta (planReconcile + applyReconcile)", () => {
  it("resolvido vira verde [OK]; aberto é mantido; novo é criado; obsoleto sai; marcador manual fica", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers(
      [
        comment({ id: "resolve-me", timecode_ms: ms(10) }),
        comment({ id: "fica", timecode_ms: ms(40), author_tipo: "cliente" }),
        comment({ id: "obsoleto", timecode_ms: ms(70) }),
      ],
      0,
    );
    fake.addManual(100, "Blue", "Cena 4", "ajustar áudio");
    fake.addManual(130, "Green", "[OK] Ana", "[lulu:resolve-me] enganoso");
    const manualBefore = structuredClone([...fake.markers.entries()].filter(([f]) => f >= 100));

    const { plan, result } = await reconcile(bridge, [
      comment({ id: "resolve-me", timecode_ms: ms(10), resolved: true }),
      comment({ id: "fica", timecode_ms: ms(40), author_tipo: "cliente" }),
      comment({ id: "novo", timecode_ms: ms(90) }),
    ]);

    expect(plan.summary).toEqual({ resolvidos: 1, mantidos: 1, novos: 1, removidos: 1 });
    expect(result.removedMarkers).toBe(1);
    expect(fake.markers.get(10)).toMatchObject({ color: "Green", name: "[OK] Ana", customData: "lulu:resolve-me" });
    expect(fake.markers.get(40)).toMatchObject({ color: "Yellow", customData: "lulu:fica" });
    expect(fake.markers.get(90)).toMatchObject({ customData: "lulu:novo" });
    expect(fake.markers.has(70)).toBe(false);
    expect([...fake.markers.entries()].filter(([f]) => f >= 100)).toEqual(manualBefore);
    expect(fake.luluMarkers().map(([, m]) => m.customData)).toEqual(["lulu:resolve-me", "lulu:fica", "lulu:novo"]);
  });

  it("reconciliar de novo sem mudanças não apaga nem cria nada", async () => {
    const { fake, bridge } = setup();
    const comments = [comment({ id: "a", timecode_ms: ms(10), resolved: true }), comment({ id: "b", timecode_ms: ms(40) })];
    await bridge.syncMarkers(comments, 0);
    const adds = fake.addCalls.length;
    const { result } = await reconcile(bridge, comments);
    expect(result).toMatchObject({ removedMarkers: 0, created: 0, updated: 0, unchanged: 2 });
    expect(fake.addCalls.length).toBe(adds);
    expect(fake.deleteCalls).toEqual([]);
  });

  it("marcador manual no quadro do comentário é preservado: o da Lulu cai no próximo quadro livre, e continua assim ao resolver", async () => {
    const { fake, bridge } = setup();
    fake.addManual(24, "Blue", "Cena 2", "marcação do editor");
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(24) })], 0);
    expect(fake.markers.get(24)).toMatchObject({ name: "Cena 2", customData: "" });
    expect(fake.markers.get(25)?.customData).toBe("lulu:a");

    await reconcile(bridge, [comment({ id: "a", timecode_ms: ms(24), resolved: true })]);
    expect(fake.markers.get(24)).toMatchObject({ name: "Cena 2", note: "marcação do editor", customData: "" });
    expect(fake.markers.get(25)).toMatchObject({ color: "Green", name: "[OK] Ana", customData: "lulu:a" });

    // Comentário removido da versão: some o da Lulu, o manual segue.
    await reconcile(bridge, []);
    expect([...fake.markers.keys()]).toEqual([24]);
    expect(fake.markers.get(24)?.name).toBe("Cena 2");
  });

  it("agrupado com ids mistos (um resolvido, um aberto): continua um marcador, com os dois ids e a cor do aberto", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(10) }), comment({ id: "b", timecode_ms: ms(10), author_tipo: "cliente" })], 0);
    expect(fake.markers.get(10)?.color).toBe("Blue"); // equipe aberto tem prioridade sobre cliente aberto
    fake.addManual(11, "Blue", "ao lado", "manual");

    const { plan } = await reconcile(bridge, [comment({ id: "a", timecode_ms: ms(10), resolved: true }), comment({ id: "b", timecode_ms: ms(10), author_tipo: "cliente" })]);
    expect(plan.summary).toMatchObject({ resolvidos: 1, mantidos: 1, novos: 0, removidos: 0 });
    expect(fake.luluMarkers()).toHaveLength(1);
    const [frame, marker] = fake.luluMarkers()[0]!;
    expect(frame).toBe(10);
    expect(marker.customData.replace("lulu:", "").split(",").sort()).toEqual(["a", "b"]);
    expect(marker.color).toBe("Yellow"); // o aberto manda na cor
    expect(marker.name).toContain("2 comentários");
    expect(fake.markers.get(11)?.customData).toBe("");

    // Resolvendo os dois, o grupo inteiro fica verde.
    await reconcile(bridge, [comment({ id: "a", timecode_ms: ms(10), resolved: true }), comment({ id: "b", timecode_ms: ms(10), author_tipo: "cliente", resolved: true })]);
    expect(fake.markers.get(10)?.color).toBe("Green");
    expect(fake.markers.get(11)?.name).toBe("ao lado");
  });

  it("agrupado com um obsoleto e um mantido: apaga o marcador e recria só o mantido", async () => {
    const { fake, bridge } = setup();
    await bridge.syncMarkers([comment({ id: "a", timecode_ms: ms(10) }), comment({ id: "b", timecode_ms: ms(10) })], 0);
    expect(fake.luluMarkers()[0]![1].customData).toBe("lulu:a,b");
    fake.addManual(60);

    const { plan, result } = await reconcile(bridge, [comment({ id: "b", timecode_ms: ms(10) })]);
    expect(plan.summary).toEqual({ resolvidos: 0, mantidos: 1, novos: 0, removidos: 1 });
    expect(plan.removed).toEqual(["a"]);
    expect(result.removedMarkers).toBe(1);
    expect(fake.luluMarkers().map(([f, m]) => [f, m.customData])).toEqual([[10, "lulu:b"]]);
    expect(fake.markers.get(10)?.name).toBe("[Equipe] Ana"); // não é mais "[2 comentários]"
    expect(fake.markers.get(60)?.name).toBe("Anotação do editor");
  });

  it("v1 → v2: troca de versão remove os ids da v1, cria os da v2 e não toca o marcador manual", async () => {
    const { fake, bridge } = setup();
    const v1 = [comment({ id: "v1-a", timecode_ms: ms(10) }), comment({ id: "v1-b", timecode_ms: ms(10) }), comment({ id: "v1-c", timecode_ms: ms(80), resolved: true })];
    await bridge.syncMarkers(v1, 0);
    fake.addManual(40, "Red", "Corte seco", "do editor");
    fake.addManual(80 + 1, "Blue", "vizinho", "do editor");

    const v2 = [comment({ id: "v2-a", timecode_ms: ms(10) }), comment({ id: "v2-b", timecode_ms: ms(120), author_tipo: "cliente" })];
    const { plan, result } = await reconcile(bridge, v2);
    expect([...plan.removed].sort()).toEqual(["v1-a", "v1-b", "v1-c"]);
    expect(plan.created.sort()).toEqual(["v2-a", "v2-b"]);
    expect(result.removedMarkers).toBe(2);
    expect(fake.luluMarkers().map(([f, m]) => [f, m.customData])).toEqual([
      [10, "lulu:v2-a"],
      [120, "lulu:v2-b"],
    ]);
    expect(fake.markers.get(40)).toMatchObject({ color: "Red", name: "Corte seco", note: "do editor", customData: "" });
    expect(fake.markers.get(81)).toMatchObject({ name: "vizinho", customData: "" });
    expect([...(await bridge.listLuluMarkerIds())].sort()).toEqual(["v2-a", "v2-b"]);
  });
});

describe("pngExporter", () => {
  it("o ResolveBridge só expõe pngExporter quando recebe um", () => {
    const fake = new FakeResolve();
    expect(new ResolveBridge(fake).pngExporter).toBeUndefined();
    const exporter = { chooseFolder: async () => null, savePng: async () => undefined };
    expect(new ResolveBridge(fake, { pngExporter: exporter }).pngExporter).toBe(exporter);
  });

  it("IPC: chooseFolder devolve { token, name } e savePng manda token, nome e base64 ao processo principal", async () => {
    const calls: unknown[][] = [];
    const exporter = createIpcPngExporter({
      chooseExportFolder: async () => ({ ok: true, data: { token: "t-1", name: "Revisao", caminho: "/vazou/NAO" } }),
      savePngFile: async (...args) => (calls.push(args), { ok: true, data: { fileName: "a-2.png" } }),
    })!;
    const folder = await exporter.chooseFolder();
    expect(folder).toEqual({ token: "t-1", name: "Revisao" });
    await exporter.savePng(folder!, "a.png", "AAAA");
    expect(calls).toEqual([["t-1", "a.png", "AAAA"]]);
  });

  it("IPC: cancelar devolve null; erro do processo principal vira exceção; resposta torta vira null", async () => {
    const host = (data: unknown, ok = true) => ({
      chooseExportFolder: async () => (ok ? { ok: true as const, data } : { ok: false as const, error: "Origem não permitida." }),
      savePngFile: async () => (ok ? { ok: true as const, data } : { ok: false as const, error: "Escolha a pasta de exportação de novo." }),
    });
    expect(await createIpcPngExporter(host(null))!.chooseFolder()).toBeNull();
    expect(await createIpcPngExporter(host({ token: 5, name: "x" }))!.chooseFolder()).toBeNull();
    expect(await createIpcPngExporter(host({ token: "", name: "x" }))!.chooseFolder()).toBeNull();
    await expect(createIpcPngExporter(host(null, false))!.chooseFolder()).rejects.toThrow("Origem não permitida.");
    await expect(createIpcPngExporter(host(null, false))!.savePng({ token: "t", name: "n" }, "a.png", "AAAA")).rejects.toThrow("Escolha a pasta");
  });

  it("preload sem as funções (ou sem host): sem exportador no Resolve", () => {
    expect(createIpcPngExporter(undefined)).toBeUndefined();
    expect(createIpcPngExporter({})).toBeUndefined();
    expect(createIpcPngExporter({ chooseExportFolder: async () => ({ ok: true, data: null }) })).toBeUndefined();
  });

  it("modo navegador: sem DOM não há exportador; com DOM cada PNG vira um <a download>", async () => {
    expect(createDownloadPngExporter()).toBeUndefined(); // ambiente de teste é Node, sem document
    const clicks: Array<{ href: string; download: string }> = [];
    const g = globalThis as Record<string, unknown>;
    const antes = { document: g.document, createObjectURL: URL.createObjectURL, revoke: URL.revokeObjectURL };
    g.document = {
      createElement: () => {
        const link = { href: "", download: "", rel: "", click: () => clicks.push({ href: link.href, download: link.download }), remove: () => undefined };
        return link;
      },
      body: { appendChild: () => undefined },
    };
    URL.createObjectURL = () => "blob:fake";
    URL.revokeObjectURL = () => undefined;
    try {
      const exporter = createDownloadPngExporter()!;
      const folder = await exporter.chooseFolder();
      expect(folder?.name).toBe("Downloads do navegador");
      await exporter.savePng(folder!, "00-00-01-00_ana.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64"));
      expect(clicks).toEqual([{ href: "blob:fake", download: "00-00-01-00_ana.png" }]);
    } finally {
      g.document = antes.document;
      URL.createObjectURL = antes.createObjectURL;
      URL.revokeObjectURL = antes.revoke;
    }
  });
});
