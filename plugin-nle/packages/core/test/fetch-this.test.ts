import { afterEach, describe, expect, it } from "vitest";
import { LuluClient } from "../src/api/client";
import { fetchPutChunk } from "../src/upload/engine";

/**
 * Regressão do "Sem conexão com a Lulu" (Illegal invocation): o fetch nativo do Chromium (CEP e Electron) só
 * aceita `this` indefinido ou o objeto global. Estes testes usam um fetch que imita essa regra.
 */
interface Chamada {
  url: string;
  authorization: string | null;
}

function criarFetchEstrito(chamadas: Chamada[]): typeof fetch {
  const estrito = function (this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
    }
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    chamadas.push({ url, authorization: headers.Authorization ?? null });
    return Promise.resolve(responder(url, init));
  };
  return estrito as typeof fetch;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function responder(url: string, init?: RequestInit): Response {
  if (url.endsWith("/plugin-auth-start")) {
    return json({
      code: "LULU-AB12",
      secret: "segredo",
      authorize_url: "https://lulu.example/plugin/conectar",
      expires_at: "2026-12-21T12:00:00.000Z",
    });
  }
  if (url.endsWith("/plugin-auth-poll")) {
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
          cliente_nome: "Cliente Teste",
          videos: [
            {
              id: "v1",
              titulo: "Filme",
              versoes: [
                {
                  id: "ver1",
                  numero: "1",
                  file_name: "filme_v01.mp4",
                  fps: "25",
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
        numero: 1,
        file_name: "filme_v01.mp4",
        fps: 25,
        duration_ms: 30000,
        stream_uid: "uid",
        thumbnail_base_url: null,
      },
      permissions: { can_see_client_comments: true, can_resolve: true },
      comments: [],
    });
  }
  if (url.endsWith("/plugin-comment-resolve")) {
    const corpo = JSON.parse(String(init?.body)) as { resolved: boolean };
    return json({ id: "c1", resolved: corpo.resolved });
  }
  if (url.endsWith("/plugin-comment-reply")) {
    return json(
      {
        id: "r1",
        author_name: "Ana",
        author_tipo: "equipe",
        is_team: true,
        body: "Feito",
        created_at: "2026-12-19T12:00:00.000Z",
      },
      201,
    );
  }
  return json({ error: "rota" }, 404);
}

async function percorrer(client: LuluClient) {
  const inicio = await client.authStart();
  expect(inicio.code).toBe("LULU-AB12");
  const poll = await client.authPoll(inicio.code, inicio.secret);
  expect(poll.status).toBe("authorized");

  const autenticado = client.withToken("token-1");
  const projetos = await autenticado.listProjects();
  expect(projetos.projects).toHaveLength(1);
  const comentarios = await autenticado.getVideoComments("ver1");
  expect(comentarios.comments).toEqual([]);
  expect(await autenticado.setCommentResolved("c1", true)).toEqual({ id: "c1", resolved: true });
  const resposta = await autenticado.replyToComment("c1", "Feito");
  expect(resposta.reply.id).toBe("r1");
  // Um segundo withToken (cliente derivado de outro derivado) também precisa continuar seguro.
  expect((await autenticado.withToken("token-2").listProjects()).projects).toHaveLength(1);
}

describe("fetch com `this` correto (regressão do Illegal invocation)", () => {
  const original = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = original;
  });

  it("o fetch estrito realmente rejeita `this` de instância (o teste é capaz de falhar)", () => {
    const estrito = criarFetchEstrito([]);
    expect(() => (estrito as unknown as (this: object, u: string) => unknown).call({}, "https://x.test")).toThrow(
      /Illegal invocation/,
    );
  });

  it("usa o fetch global sem passar fetchImpl", async () => {
    const chamadas: Chamada[] = [];
    globalThis.fetch = criarFetchEstrito(chamadas);
    await percorrer(new LuluClient({ baseUrl: "https://lulu.example/functions/v1" }));
    expect(chamadas.map((c) => c.url.replace("https://lulu.example/functions/v1", ""))).toEqual([
      "/plugin-auth-start",
      "/plugin-auth-poll",
      "/plugin-projects",
      "/plugin-video-comments?version_id=ver1",
      "/plugin-comment-resolve",
      "/plugin-comment-reply",
      "/plugin-projects",
    ]);
    expect(chamadas[2]?.authorization).toBe("Bearer token-1");
    expect(chamadas[6]?.authorization).toBe("Bearer token-2");
  });

  it("usa o fetch global trocado depois de criar o cliente (busca na hora da chamada)", async () => {
    const cliente = new LuluClient({ baseUrl: "https://lulu.example/functions/v1" });
    const chamadas: Chamada[] = [];
    globalThis.fetch = criarFetchEstrito(chamadas);
    await cliente.authStart();
    expect(chamadas).toHaveLength(1);
  });

  it("funciona com o fetch estrito passado em fetchImpl", async () => {
    const chamadas: Chamada[] = [];
    await percorrer(new LuluClient({ baseUrl: "https://lulu.example/functions/v1", fetchImpl: criarFetchEstrito(chamadas) }));
    expect(chamadas).toHaveLength(7);
  });

  it("falha de rede de verdade continua com a mensagem amigável", async () => {
    const offline = new LuluClient({
      baseUrl: "https://lulu.example/functions/v1",
      fetchImpl: (() => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch,
    });
    await expect(offline.authStart()).rejects.toMatchObject({
      status: 0,
      message: "Sem conexão com a Lulu. Verifique a internet e tente de novo.",
    });
  });

  it("o PUT em partes do envio de versão também chama o fetch global sem `this` de instância", async () => {
    globalThis.fetch = criarFetchEstrito([]);
    const resposta = await fetchPutChunk("https://www.googleapis.com/upload/x", { "Content-Range": "bytes 0-0/1" }, new Blob([new Uint8Array(1)]));
    expect(resposta.status).toBe(404);
  });
});
