import { describe, expect, it } from "vitest";
import { LuluApiError, LuluClient } from "../src/api/client";
import { formatPairingCode } from "../src/api/pairing";
import { buildThumbnailUrl } from "../src/api/thumbnail";
import { layoutAnnotations } from "../src/annotations";
import { demoProjects } from "../src/demo";
import { filterProjects, suggestVersion } from "../src/match";
import {
  PREMIERE_MARKER_COLORS,
  buildMarkerComments,
  buildMarkerSpec,
  formatSyncFeedback,
  markerStyleForComment,
  parseLuluIds,
  planMarkerUpsert,
} from "../src/markers";
import { applyCommentFilter, commentsForMarkerSync, filtersForPermissions } from "../src/permissions";
import { createMemoryStore, loadCalibration, loadSession, saveCalibration, saveSession } from "../src/storage";
import type { Annotation, Comment, CommentPermissions } from "../src/api/types";
import { placeComment } from "../src/timecode/place";
import { ticksPerFrameFor } from "../src/timecode/ticks";

function comment(partial: Partial<Comment> & Pick<Comment, "id" | "author_tipo">): Comment {
  return {
    timecode_ms: 1000,
    author_name: "Ana",
    body: "Olha este corte",
    resolved: false,
    created_at: "2026-12-18T12:00:00.000Z",
    annotations: [],
    replies: [],
    ...partial,
  };
}

const equipe: CommentPermissions = { can_see_client_comments: true, can_resolve: true };
const freela: CommentPermissions = { can_see_client_comments: false, can_resolve: false };

describe("marcadores", () => {
  const sample = [
    comment({ id: "c1", author_tipo: "cliente", author_name: "Marina" }),
    comment({
      id: "c2",
      author_tipo: "cliente",
      author_name: "Marina",
      annotations: [{ id: "a", tool: "rect", color: "#f0a202", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
    }),
    comment({ id: "c3", author_tipo: "equipe", author_name: "Caio" }),
    comment({ id: "c4", author_tipo: "freela", author_name: "Helena" }),
    comment({ id: "c5", author_tipo: "equipe", author_name: "Caio", resolved: true, annotations: [{ id: "d", tool: "draw", color: "#fff", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }] }),
  ];

  it("mapeia cor e prefixo, com resolvido acima do desenho", () => {
    expect(markerStyleForComment(sample[0]!).colorIndex).toBe(PREMIERE_MARKER_COLORS.orange);
    expect(markerStyleForComment(sample[0]!).label).toBe("[Cliente] Marina");
    expect(markerStyleForComment(sample[1]!).colorIndex).toBe(PREMIERE_MARKER_COLORS.red);
    expect(markerStyleForComment(sample[1]!).label).toBe("[Desenho] Marina");
    expect(markerStyleForComment(sample[2]!).colorIndex).toBe(PREMIERE_MARKER_COLORS.blue);
    expect(markerStyleForComment(sample[2]!).label).toBe("[Equipe] Caio");
    expect(markerStyleForComment(sample[3]!).colorIndex).toBe(PREMIERE_MARKER_COLORS.cyan);
    expect(markerStyleForComment(sample[3]!).label).toBe("[Freela] Helena");
    expect(markerStyleForComment(sample[5 - 1]!).colorIndex).toBe(PREMIERE_MARKER_COLORS.green);
    expect(markerStyleForComment(sample[4]!).label).toBe("[OK] Caio");
  });

  it("grava e lê a tag [lulu:id] sem duplicar", () => {
    const comments = buildMarkerComments("abc", "Texto\n[lulu:velho]");
    expect(comments).toBe("Texto\n[lulu:abc]");
    expect(parseLuluIds(comments)).toEqual(["abc"]);
    expect(parseLuluIds("um [lulu:a] e [lulu:b]")).toEqual(["a", "b"]);
    expect(parseLuluIds("")).toEqual([]);
  });

  it("é idempotente: cria, não duplica e atualiza a cor ao resolver", () => {
    const timebase = ticksPerFrameFor("24");
    const placement = placeComment({
      timecodeMs: 1000,
      offsetMs: 0,
      zeroPointTicks: 0n,
      ticksPerFrame: timebase,
      nominalFps: 24,
      dropFrame: false,
      mode: "media",
    });
    const desired = buildMarkerSpec(sample[2]!, { ticks: placement.ticks, seconds: placement.seconds });
    expect(parseLuluIds(desired.comments)).toEqual(["c3"]);
    const created = planMarkerUpsert([], [desired]);
    expect(created.create).toHaveLength(1);
    const again = planMarkerUpsert(
      [{ commentId: desired.commentId, name: desired.name, comments: desired.comments, colorIndex: desired.colorIndex, ticks: desired.ticks }],
      [desired],
    );
    expect(again.unchanged).toHaveLength(1);
    expect(again.create).toHaveLength(0);
    const resolved = buildMarkerSpec({ ...sample[2]!, resolved: true }, { ticks: placement.ticks, seconds: placement.seconds });
    const updated = planMarkerUpsert(
      [{ commentId: desired.commentId, name: desired.name, comments: desired.comments, colorIndex: desired.colorIndex, ticks: desired.ticks }],
      [resolved],
    );
    expect(updated.update[0]?.colorIndex).toBe(PREMIERE_MARKER_COLORS.green);
    expect(formatSyncFeedback({ created: 12, updated: 3 })).toBe("12 criados · 3 atualizados");
    expect(formatSyncFeedback({ created: 1, updated: 1 })).toBe("1 criado · 1 atualizado");
  });
});

describe("permissão de freela", () => {
  const comments = [
    comment({ id: "cli", author_tipo: "cliente" }),
    comment({ id: "eq", author_tipo: "equipe" }),
    comment({ id: "fr", author_tipo: "freela", resolved: true }),
  ];

  it("esconde comentário de cliente e o filtro Cliente", () => {
    expect(filtersForPermissions(freela)).toEqual(["todos", "pendentes", "equipe"]);
    expect(filtersForPermissions(equipe)).toEqual(["todos", "pendentes", "cliente", "equipe"]);
    expect(applyCommentFilter(comments, "todos", freela).map((item) => item.id)).toEqual(["eq", "fr"]);
    expect(applyCommentFilter(comments, "cliente", freela)).toEqual([]);
    expect(applyCommentFilter(comments, "equipe", equipe).map((item) => item.id)).toEqual(["eq", "fr"]);
    expect(applyCommentFilter(comments, "pendentes", equipe).map((item) => item.id)).toEqual(["cli", "eq"]);
    expect(commentsForMarkerSync(comments, freela).some((item) => item.author_tipo === "cliente")).toBe(false);
  });
});

describe("miniatura e desenho", () => {
  it("monta a URL do Cloudflare Stream e aceita miniatura nula", () => {
    expect(buildThumbnailUrl("https://customer-nqy7rp9g0x77y65g.cloudflarestream.com/abc/", 1500)).toBe(
      "https://customer-nqy7rp9g0x77y65g.cloudflarestream.com/abc/thumbnails/thumbnail.jpg?time=1.5s&height=270",
    );
    expect(buildThumbnailUrl(null, 1500)).toBeNull();
    expect(buildThumbnailUrl("  ", 0)).toBeNull();
  });

  it("desenha seta, retângulo e traço, e ignora imagem", () => {
    const annotations: Annotation[] = [
      { id: "r", tool: "rect", color: "#f0a202", points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.6 }] },
      { id: "a", tool: "arrow", color: "#4aa3ff", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
      { id: "d", tool: "draw", color: "#3ecfcf", points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.3 }, { x: 0.4, y: 0.2 }] },
      { id: "i", tool: "image", color: "#fff", points: [] },
      { id: "i2", tool: "image", color: "#fff", points: [{ x: 0.2, y: 0.2 }] },
      { id: "vazio", tool: "rect", color: "not a color; url(evil)", points: [] },
    ];
    const shapes = layoutAnnotations(annotations, 1000, 500);
    expect(shapes.map((shape) => shape.kind)).toEqual(["rect", "arrow", "path"]);
    const rect = shapes[0];
    expect(rect).toMatchObject({ kind: "rect", x: 100, y: 100, width: 400, height: 200, color: "#f0a202" });
    const arrow = shapes[1];
    expect(arrow).toMatchObject({ kind: "arrow", x1: 0, y1: 0, x2: 1000, y2: 500 });
    const path = shapes[2];
    expect(path?.kind).toBe("path");
    if (path?.kind === "path") expect(path.d.startsWith("M 100 50")).toBe(true);
  });
});

describe("busca de versão", () => {
  it("sugere o arquivo parecido com a sequência e ignora nome solto", () => {
    const projects = demoProjects();
    const match = suggestVersion("Comercial_Verao_v03", projects);
    expect(match?.version.id).toBe("ver-comercial-v03");
    expect(suggestVersion("Entrevista_bruta_04", projects)).toBeNull();
    expect(filterProjects(projects, "maré").map((project) => project.id)).toEqual(["proj-24112"]);
  });
});

describe("cliente da API", () => {
  it("formata o código de pareamento", () => {
    expect(formatPairingCode("ab12")).toBe("LULU-AB12");
    expect(formatPairingCode("lulu-ab12")).toBe("LULU-AB12");
  });

  it("faz login, lista projetos e resolve por POST", async () => {
    const calls: Array<{ url: string; method: string; body?: string; authorization?: string | null }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
        authorization: headers.get("Authorization"),
      });
      if (url.endsWith("/plugin-auth-start")) {
        return json({
          code: "AB12",
          secret: "segredo",
          authorize_url: "https://lulu.example/autorizar",
          expires_at: "2026-12-20T12:00:00.000Z",
        });
      }
      if (url.endsWith("/plugin-auth-poll")) {
        const body = JSON.parse(String(init?.body)) as { code: string };
        if (body.code === "pending") return json({ status: "pending" });
        if (body.code === "expired") return json({ status: "expired" });
        return json({
          status: "authorized",
          token: "token-1",
          expires_at: "2026-12-21T12:00:00.000Z",
          user: { id: "u1", name: "Ana", email: "ana@lumos.test", kind: "equipe" },
        });
      }
      if (url.includes("/plugin-projects")) {
        return json({
          projects: [
            {
              id: "p1",
              numero: 24112,
              nome: "Campanha",
              cliente_nome: "Maré",
              videos: [
                {
                  id: "v1",
                  titulo: "Filme",
                  versoes: [
                    {
                      id: "ver1",
                      numero: "3",
                      file_name: "filme.mp4",
                      fps: "23.976",
                      duration_ms: 30000,
                      stream_uid: "uid",
                      created_at: "2026-12-18T00:00:00.000Z",
                      comment_count: 1,
                      unresolved_count: 1,
                    },
                  ],
                },
              ],
            },
          ],
        });
      }
      if (url.includes("/plugin-video-comments")) {
        return json({
          version: {
            id: "ver1",
            numero: 3,
            file_name: "filme.mp4",
            fps: 23.976,
            duration_ms: 30000,
            stream_uid: "uid",
            thumbnail_base_url: null,
          },
          permissions: freela,
          comments: [comment({ id: "c1", author_tipo: "freela" })],
        });
      }
      if (url.endsWith("/plugin-comment-resolve")) {
        return json({ id: "c1", resolved: true });
      }
      return json({ error: "rota" }, 404);
    };

    const client = new LuluClient({ baseUrl: "https://lulu.example/functions/v1/", fetchImpl });
    const started = await client.authStart();
    expect(started.authorize_url).toBe("https://lulu.example/autorizar");
    expect(calls[0]?.authorization).toBeNull();
    expect(await client.authPoll("pending", "segredo")).toEqual({ status: "pending" });
    expect(await client.authPoll("expired", "segredo")).toEqual({ status: "expired" });
    const authorized = await client.authPoll("AB12", "segredo");
    expect(authorized.user?.kind).toBe("equipe");

    const authed = client.withToken("token-1");
    const projects = await authed.listProjects("maré");
    expect(projects.projects[0]?.numero).toBe("24112");
    expect(projects.projects[0]?.videos[0]?.versoes[0]?.fps).toBe(23.976);
    const projectCall = calls.find((call) => call.url.includes("/plugin-projects"));
    expect(projectCall?.authorization).toBe("Bearer token-1");
    expect(projectCall?.url).toContain("q=mar%C3%A9");

    const comments = await authed.getVideoComments("ver1");
    expect(comments.version.thumbnail_base_url).toBeNull();
    expect(comments.permissions.can_resolve).toBe(false);

    const resolved = await authed.setCommentResolved("c1", true);
    expect(resolved).toEqual({ id: "c1", resolved: true });
    const resolveCall = calls.find((call) => call.url.endsWith("/plugin-comment-resolve"));
    expect(resolveCall?.method).toBe("POST");
    expect(JSON.parse(resolveCall?.body ?? "{}")).toEqual({ comment_id: "c1", resolved: true });
  });

  it("expõe erro de rede, HTTP e JSON inválido", async () => {
    const offline = new LuluClient({
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    await expect(offline.authStart()).rejects.toMatchObject({ status: 0 });

    const missingToken = new LuluClient({ fetchImpl: async () => json({}) });
    await expect(missingToken.listProjects()).rejects.toBeInstanceOf(LuluApiError);

    const broken = new LuluClient({
      fetchImpl: async () => new Response("nao-json", { status: 200, headers: { "Content-Type": "text/plain" } }),
    });
    await expect(broken.authStart()).rejects.toBeInstanceOf(LuluApiError);

    const failed = new LuluClient({
      fetchImpl: async () => json({ error: "falhou" }, 500),
    });
    await expect(failed.authStart()).rejects.toMatchObject({ message: "falhou", status: 500 });
  });
});

describe("sessão local", () => {
  it("guarda calibração por sequência e versão e expira o token", () => {
    const store = createMemoryStore();
    saveCalibration(store, "seq 1", "ver 1", { v: 1, offsetMs: -80, unit: "frames", mode: "absolute" });
    expect(loadCalibration(store, "seq 1", "ver 1").offsetMs).toBe(-80);
    expect(loadCalibration(store, "outra", "ver 1").mode).toBe("media");
    saveSession(store, {
      mode: "live",
      token: "abc",
      expiresAt: "2020-01-01T00:00:00.000Z",
      user: { id: "u", name: "Ana", email: "a@b.c", kind: "equipe" },
    });
    expect(loadSession(store, Date.parse("2026-01-01T00:00:00.000Z"))).toBeNull();
    saveSession(store, { mode: "demo", role: "freela" });
    expect(loadSession(store)).toEqual({ mode: "demo", role: "freela" });
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
