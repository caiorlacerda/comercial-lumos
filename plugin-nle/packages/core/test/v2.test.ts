import { describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { LuluClient } from "../src/api/client";
import type { Annotation, Comment, UploadInitResponse } from "../src/api/types";
import { drawAnnotations, colorForExport, clampExportSize, type Canvas2DLike } from "../src/export/pngRenderer";
import { exportFileName, exportTimecode, slugify, uniqueFileNames } from "../src/export/filename";
import { exportCommentsAsPng, formatExportSummary } from "../src/export/run";
import { applyReconcile, formatReconcileSummary, parseCustomDataIds, planReconcile } from "../src/reconcile/plan";
import {
  UploadError,
  assertGoogleUploadUrl,
  contentRangeHeader,
  receivedFromRange,
  uploadFile,
  type PutChunk,
} from "../src/upload/engine";
import { checkUploadFile, nextVersionFileName, versionBaseName } from "../src/upload/versionName";

function comment(partial: Partial<Comment> & Pick<Comment, "id">): Comment {
  return {
    timecode_ms: 72200,
    author_name: "Ana Lumos",
    author_tipo: "equipe",
    body: "Olha este corte",
    resolved: false,
    created_at: "2026-12-18T12:00:00.000Z",
    annotations: [],
    replies: [],
    ...partial,
  };
}

function recorder() {
  const calls: unknown[][] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (["fillStyle", "strokeStyle", "lineWidth", "lineCap", "lineJoin"].includes(prop)) return state[prop];
        return (...args: unknown[]) => {
          calls.push([prop, ...args, JSON.stringify(state)]);
        };
      },
      set(_t, prop: string, value) {
        state[prop] = value;
        calls.push(["set", prop, value]);
        return true;
      },
    },
  ) as unknown as Canvas2DLike;
  return { ctx, calls };
}

describe("respostas na API", () => {
  it("lê replies e devolve [] quando a API ainda não manda", async () => {
    const payload = {
      version: { id: "v1", numero: 1, file_name: "a.mp4", fps: 25, duration_ms: 1000, stream_uid: "s", thumbnail_base_url: null },
      permissions: { can_see_client_comments: true, can_resolve: true },
      comments: [
        {
          id: "c1", timecode_ms: 0, author_name: "A", author_tipo: "equipe", body: "x", resolved: false, created_at: "", annotations: [],
          replies: [{ id: "r1", author_name: "B", author_tipo: "freela", is_team: true, body: "ok", created_at: "2026-12-20T10:00:00Z" }, { sem: "id" }],
        },
        { id: "c2", timecode_ms: 0, author_name: "A", author_tipo: "cliente", body: "y", resolved: false, created_at: "", annotations: [] },
      ],
    };
    const client = new LuluClient({ token: "t", baseUrl: "https://x.test/functions/v1", fetchImpl: (async () => new Response(JSON.stringify(payload))) as typeof fetch });
    const result = await client.getVideoComments("v1");
    expect(result.comments[0]!.replies).toHaveLength(1);
    expect(result.comments[0]!.replies[0]!.author_tipo).toBe("freela");
    expect(result.comments[1]!.replies).toEqual([]);
  });

  it("envia a resposta para plugin-comment-reply e aceita os dois formatos", async () => {
    const seen: { url: string; body: string }[] = [];
    const reply = { id: "r9", author_name: "Ana", author_tipo: "equipe", is_team: true, body: "feito", created_at: "2026-12-20T10:00:00Z" };
    const client = new LuluClient({
      token: "t",
      baseUrl: "https://x.test/functions/v1",
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen.push({ url, body: String(init.body) });
        return new Response(JSON.stringify(seen.length === 1 ? reply : { reply }), { status: 201 });
      }) as unknown as typeof fetch,
    });
    expect((await client.replyToComment("c1", "feito")).reply.id).toBe("r9");
    expect((await client.replyToComment("c1", "feito")).reply.body).toBe("feito");
    expect(seen[0]!.url).toContain("/plugin-comment-reply");
    expect(JSON.parse(seen[0]!.body)).toEqual({ comment_id: "c1", body: "feito" });
  });

  it("erro de rede vira mensagem clara", async () => {
    const client = new LuluClient({ token: "t", baseUrl: "https://x.test/functions/v1", fetchImpl: (async () => { throw new TypeError("fail"); }) as unknown as typeof fetch });
    await expect(client.replyToComment("c1", "oi")).rejects.toThrow(/Sem conexão/);
  });
});

describe("renderizador de PNG", () => {
  it("espessura, contorno e cores do traço livre", () => {
    const { ctx, calls } = recorder();
    const a: Annotation = { id: "a", tool: "draw", color: "#22c55e", points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }] };
    drawAnnotations(ctx, [a], 1920, 1080);
    const lw = Math.max(3, Math.round(1920 * 0.0045));
    const widths = calls.filter((c) => c[0] === "set" && c[1] === "lineWidth").map((c) => c[2]);
    expect(widths).toEqual([lw + Math.max(2, lw * 0.6), lw]);
    const strokes = calls.filter((c) => c[0] === "set" && c[1] === "strokeStyle").map((c) => c[2]);
    expect(strokes).toEqual(["rgba(0,0,0,0.55)", "#22c55e"]);
    expect(calls.filter((c) => c[0] === "stroke")).toHaveLength(2);
    expect(calls.find((c) => c[0] === "moveTo")!.slice(1, 3)).toEqual([192, 108]);
  });

  it("cor ausente usa a primeira da lista e tipo image é ignorado com aviso", () => {
    expect(colorForExport("")).toBe("#ef4444");
    expect(colorForExport(undefined)).toBe("#ef4444");
    const { ctx } = recorder();
    const result = drawAnnotations(ctx, [{ id: "i", tool: "image", color: "#fff", points: [] }], 100, 100);
    expect(result.drawn).toBe(0);
    expect(result.warnings[0]?.reason).toBe("image_ignorada");
  });

  it("tamanho padrão 1920x1080 e limites", () => {
    expect(clampExportSize(undefined, undefined)).toEqual({ width: 1920, height: 1080 });
    expect(clampExportSize(100000, 4)).toEqual({ width: 8192, height: 1080 });
  });

  it("é idêntico ao drawShape do app (reviewCanvas.ts) para draw, rect e seta", async () => {
    const path = resolve(__dirname, "../../../../src/lib/reviewCanvas.ts");
    const app = (await import(/* @vite-ignore */ path)) as { drawShape: (ctx: Canvas2DLike, sh: unknown, w: number, h: number) => void };
    const shapes: { type: "draw" | "rect" | "arrow"; color: string; points: { x: number; y: number }[] }[] = [
      { type: "draw", color: "#ef4444", points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }, { x: 0.6, y: 0.3 }] },
      { type: "rect", color: "#3b82f6", points: [{ x: 0.2, y: 0.2 }, { x: 0.7, y: 0.6 }] },
      { type: "arrow", color: "#EFC700", points: [{ x: 0.1, y: 0.9 }, { x: 0.8, y: 0.2 }] },
      { type: "arrow", color: "#ffffff", points: [{ x: 0.5, y: 0.5 }, { x: 0.52, y: 0.5 }] },
    ];
    for (const [w, h] of [[1920, 1080], [1280, 720], [3840, 2160]] as const) {
      for (const shape of shapes) {
        const expected = recorder();
        app.drawShape(expected.ctx, shape, w, h);
        const actual = recorder();
        drawAnnotations(actual.ctx, [{ id: "x", tool: shape.type, color: shape.color, points: shape.points }], w, h);
        // `fillStyle` inicial é atribuído em ambos; compara a sequência completa de chamadas.
        expect(actual.calls).toEqual(expected.calls);
      }
    }
  });
});

describe("nome do arquivo PNG", () => {
  it("HH-MM-SS-FF a partir do tempo do comentário", () => {
    expect(exportTimecode(72200, 25)).toBe("00-01-12-05");
    expect(exportTimecode(3_723_000, 24)).toBe("01-02-03-00");
    expect(exportTimecode(-5, 25)).toBe("00-00-00-00");
    expect(exportTimecode(999, 25)).toBe("00-00-00-24");
  });

  it("slug sem acento e só [a-z0-9-]", () => {
    expect(slugify("Ação já! Tá ótimo/ok")).toBe("acao-ja-ta-otimo-ok");
    const name = exportFileName(comment({ id: "1", author_name: "João Ñandú", body: "Corrigir o logo, está torto!!!" }), 25);
    expect(name).toMatch(/^00-01-12-05_[a-z0-9-]+\.png$/);
    expect(name).toBe("00-01-12-05_joao-nandu-corrigir-o-logo-esta-torto.png");
    expect(exportFileName(comment({ id: "1", author_name: "", body: "???" }), 25)).toBe("00-01-12-05_comentario.png");
  });

  it("nomes repetidos no lote ganham sufixo", () => {
    expect(uniqueFileNames(["a.png", "b.png", "A.png"])).toEqual(["a.png", "b.png", "A-2.png"]);
  });
});

describe("exportação em lote", () => {
  const drawn = (id: string): Comment =>
    comment({ id, annotations: [{ id: "a", tool: "rect", color: "#ef4444", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }] });

  it("salva só comentários com desenho e não para no erro de um", async () => {
    const saved: string[] = [];
    const savePng = vi.fn(async (_f, name: string) => {
      if (saved.length === 1) {
        saved.push("falha");
        throw new Error("disco cheio");
      }
      saved.push(name);
    });
    const render = () => ({ base64: "AAAA", width: 10, height: 10, warnings: [] });
    const result = await exportCommentsAsPng({ savePng }, { token: "t", name: "pasta" }, [drawn("a"), comment({ id: "b" }), drawn("c")], 25, undefined, render);
    expect(result.saved).toHaveLength(1);
    expect(result.failed[0]?.message).toBe("disco cheio");
    expect(result.skipped).toBe(1);
    expect(formatExportSummary(result)).toBe("1 PNG salvo · 1 com erro · 1 sem desenho");
  });
});

describe("reconciliação de marcadores", () => {
  const open = comment({ id: "aberto" });
  const done = comment({ id: "feito", resolved: true });
  const fresh = comment({ id: "novo" });

  it("separa resolvidos, mantidos, novos e removidos", () => {
    const plan = planReconcile(["aberto", "feito", "velho"], [open, done, fresh]);
    expect(plan.resolved).toEqual(["feito"]);
    expect(plan.kept).toEqual(["aberto"]);
    expect(plan.created).toEqual(["novo"]);
    expect(plan.removed).toEqual(["velho"]);
    expect(formatReconcileSummary(plan.summary)).toBe("1 resolvido · 1 mantido · 1 novo · 1 removido");
  });

  it("v1 para v2: tudo da v1 é removido e tudo da v2 é novo", () => {
    const plan = planReconcile(["v1-a", "v1-b"], [comment({ id: "v2-a" }), comment({ id: "v2-b" })]);
    expect(plan.summary).toEqual({ resolvidos: 0, mantidos: 0, novos: 2, removidos: 2 });
  });

  it("aplica removendo antes de gravar; sem obsoletos nem chama remover", async () => {
    const order: string[] = [];
    const bridge = {
      removeLuluMarkers: vi.fn(async (ids: string[]) => { order.push(`remove:${ids.join(",")}`); return ids.length; }),
      syncMarkers: vi.fn(async (list: Comment[]) => { order.push(`sync:${list.map((c) => c.id).join(",")}`); return { created: 1, updated: 0, unchanged: 0, collisions: 0, clamped: 0 }; }),
    };
    const result = await applyReconcile(bridge, planReconcile(["velho"], [fresh]), 0);
    expect(order).toEqual(["remove:velho", "sync:novo"]);
    expect(result.removedMarkers).toBe(1);
    await applyReconcile(bridge, planReconcile([], [fresh]), 0);
    expect(bridge.removeLuluMarkers).toHaveBeenCalledTimes(1);
  });

  it("customData do Resolve: só `lulu:` conta", () => {
    expect(parseCustomDataIds("lulu:a, b,c")).toEqual(["a", "b", "c"]);
    expect(parseCustomDataIds("minha nota")).toEqual([]);
    expect(parseCustomDataIds(null)).toEqual([]);
  });
});

describe("nome da próxima versão", () => {
  it("tira extensão e sufixo e soma 1", () => {
    expect(versionBaseName("Filme Institucional_v02.mp4")).toBe("Filme Institucional");
    expect(versionBaseName("Filme-V3.mov")).toBe("Filme");
    expect(nextVersionFileName("Filme_v02.mp4", 2, "final.MOV")).toBe("Filme_v03.mov");
    expect(nextVersionFileName("Filme.mp4", 1, "x.mp4")).toBe("Filme_v02.mp4");
    expect(nextVersionFileName("Filme_v99.mp4", 99, "x.mp4")).toBe("Filme_v100.mp4");
  });

  it("só MP4/MOV e até 10 GB", () => {
    expect(checkUploadFile({ name: "a.mp4", size: 10 }).ok).toBe(true);
    expect(checkUploadFile({ name: "a.mkv", size: 10 }).ok).toBe(false);
    expect(checkUploadFile({ name: "a.mov", size: 0 }).ok).toBe(false);
    expect(checkUploadFile({ name: "a.mov", size: 11 * 1024 ** 3 }).ok).toBe(false);
  });
});

describe("envio em partes", () => {
  const session: UploadInitResponse = { upload_id: "u1", upload_url: "https://www.googleapis.com/upload/drive/v3/files?upload_id=x", file_name_final: "F_v02.mp4" };
  const noWait = async () => {};

  it("cabeçalhos e endereço", () => {
    expect(contentRangeHeader(0, 100, 250)).toBe("bytes 0-99/250");
    expect(receivedFromRange("bytes=0-8388607")).toBe(8388608);
    expect(receivedFromRange(null)).toBeNull();
    expect(() => assertGoogleUploadUrl("https://evil.example.com/x")).toThrow(UploadError);
    expect(() => assertGoogleUploadUrl("http://www.googleapis.com/x")).toThrow(UploadError);
  });

  it("envia pedaços, confere quando a resposta é ilegível e registra", async () => {
    const file = new Blob([new Uint8Array(20 * 1024 * 1024)]);
    const puts: string[] = [];
    const put: PutChunk = async (_u, headers) => {
      puts.push(headers["Content-Range"]!);
      if (puts.length === 2) throw new TypeError("sem CORS");
      return { status: 308, range: null };
    };
    let received = 0;
    const complete = vi.fn(async (_id: string, note?: string | null) => {
      if (!note && received < file.size && puts.length === 2) { received = 16 * 1024 * 1024; return { status: "incompleto" as const, received, version: null }; }
      return { status: "registrada" as const, received: null, version: { id: "n", numero: 2, group_id: null, file_name: "F_v02.mp4" } };
    });
    const out = await uploadFile({ api: { completeVideoUpload: complete }, session, file, note: "Nota", putChunk: put, wait: noWait });
    expect(out.status).toBe("registrada");
    expect(puts[0]).toBe("bytes 0-8388607/20971520");
    expect(puts[1]).toBe("bytes 8388608-16777215/20971520");
    // depois da conferência (16 MB recebidos) continua do 16 MB
    expect(puts[2]).toBe("bytes 16777216-20971519/20971520");
    expect(complete).toHaveBeenLastCalledWith("u1", "Nota");
  });

  it("desiste depois de conferências sem avanço", async () => {
    const file = new Blob([new Uint8Array(1024)]);
    const put: PutChunk = async () => { throw new TypeError("rede"); };
    const complete = vi.fn(async () => ({ status: "incompleto" as const, received: 0, version: null }));
    await expect(uploadFile({ api: { completeVideoUpload: complete }, session, file, putChunk: put, wait: noWait, maxStalls: 3 })).rejects.toThrow(/não avançou/);
    expect(complete).toHaveBeenCalledTimes(3);
  });

  it("sessão expirada é erro definitivo e 'processando' fica como enviada", async () => {
    const file = new Blob([new Uint8Array(1024)]);
    await expect(
      uploadFile({ api: { completeVideoUpload: vi.fn() }, session, file, putChunk: async () => ({ status: 404, range: null }), wait: noWait }),
    ).rejects.toThrow(/expirou/);
    const outcome = await uploadFile({
      api: { completeVideoUpload: vi.fn(async () => ({ status: "processando" as const, received: null, version: null })) },
      session,
      file,
      putChunk: async () => ({ status: 200, range: null }),
      wait: noWait,
      maxRegisterChecks: 2,
    });
    expect(outcome.status).toBe("processando");
  });

  it("recusa endereço que não é do Google antes de enviar", async () => {
    const put = vi.fn();
    await expect(
      uploadFile({ api: { completeVideoUpload: vi.fn() }, session: { ...session, upload_url: "https://exemplo.com/up" }, file: new Blob(["a"]), putChunk: put as unknown as PutChunk }),
    ).rejects.toThrow(UploadError);
    expect(put).not.toHaveBeenCalled();
  });
});
