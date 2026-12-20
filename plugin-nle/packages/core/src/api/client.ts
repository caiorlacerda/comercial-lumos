import { assertHttpUrl } from "./pairing";
import type {
  Annotation,
  AnnotationPoint,
  AnnotationTool,
  AuthPollResponse,
  AuthStartResponse,
  AuthStatus,
  AuthorTipo,
  Comment,
  CommentPermissions,
  CommentsResponse,
  LuluUser,
  ProjectSummary,
  ProjectsResponse,
  Reply,
  ReplyResponse,
  ResolveResponse,
  UploadCompleteResponse,
  UploadInitRequest,
  UploadInitResponse,
  UploadStatus,
  UploadedVersion,
  UserKind,
  VersionDetail,
  VersionSummary,
  VideoSummary,
} from "./types";

export const DEFAULT_API_BASE_URL = "https://byntpekyfhzwfihjhzuo.supabase.co/functions/v1";

export class LuluApiError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "LuluApiError";
    this.status = status;
    this.details = details ?? null;
  }
}

export interface LuluClientOptions {
  baseUrl?: string;
  token?: string | null;
  anonKey?: string | null;
  fetchImpl?: typeof fetch;
}

interface RequestOptions {
  method: "GET" | "POST";
  query?: Record<string, string | undefined>;
  body?: unknown;
  auth?: boolean;
}

const AUTH_STATUSES: readonly AuthStatus[] = ["pending", "authorized", "expired"];
const TOOLS: readonly AnnotationTool[] = ["draw", "arrow", "rect", "image"];
const USER_KINDS: readonly UserKind[] = ["equipe", "freela"];

function invalid(details?: unknown): never {
  throw new LuluApiError("A resposta da Lulu veio em um formato inesperado.", -1, details);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reqString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "") invalid(record);
  return value;
}

function reqNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  invalid(record);
}

function reqBoolean(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") invalid(record);
  return value;
}

function optString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (value == null) return undefined;
  if (typeof value !== "string") invalid(record);
  return value;
}

function readAuthor(value: unknown): AuthorTipo {
  if (value === "cliente" || value === "equipe" || value === "freela") return value;
  return "equipe";
}

function readTool(value: unknown): AnnotationTool | null {
  if (typeof value !== "string") return null;
  return TOOLS.includes(value as AnnotationTool) ? (value as AnnotationTool) : null;
}

function readPoint(value: unknown): AnnotationPoint | null {
  if (!isRecord(value)) return null;
  if (typeof value.x !== "number" || typeof value.y !== "number") return null;
  if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  return { x: value.x, y: value.y };
}

function readAnnotation(value: unknown): Annotation | null {
  if (!isRecord(value)) return null;
  const tool = readTool(value.tool);
  if (!tool) return null;
  const id = typeof value.id === "string" && value.id ? value.id : `${tool}-sem-id`;
  const color = typeof value.color === "string" && value.color.trim() ? value.color : "#ff5a4a";
  const points = Array.isArray(value.points)
    ? value.points.map(readPoint).filter((point): point is AnnotationPoint => point !== null)
    : [];
  return { id, tool, color, points };
}

function readReply(value: unknown): Reply | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || !value.id) return null;
  return {
    id: value.id,
    author_name: typeof value.author_name === "string" ? value.author_name : "",
    author_tipo: readAuthor(value.author_tipo),
    is_team: typeof value.is_team === "boolean" ? value.is_team : true,
    body: typeof value.body === "string" ? value.body : "",
    created_at: typeof value.created_at === "string" ? value.created_at : "",
  };
}

function readReplies(value: unknown): Reply[] {
  if (!Array.isArray(value)) return [];
  return value.map(readReply).filter((item): item is Reply => item !== null);
}

function readComment(value: unknown): Comment {
  if (!isRecord(value)) invalid(value);
  const annotations = Array.isArray(value.annotations)
    ? value.annotations.map(readAnnotation).filter((item): item is Annotation => item !== null)
    : [];
  return {
    id: reqString(value, "id"),
    timecode_ms: reqNumber(value, "timecode_ms"),
    author_name: typeof value.author_name === "string" ? value.author_name : "",
    author_tipo: readAuthor(value.author_tipo),
    body: typeof value.body === "string" ? value.body : "",
    resolved: reqBoolean(value, "resolved"),
    created_at: typeof value.created_at === "string" ? value.created_at : "",
    annotations,
    replies: readReplies(value.replies),
  };
}

function readVersionSummary(value: unknown): VersionSummary {
  if (!isRecord(value)) invalid(value);
  return {
    id: reqString(value, "id"),
    numero: reqNumber(value, "numero"),
    file_name: typeof value.file_name === "string" ? value.file_name : "",
    fps: reqNumber(value, "fps"),
    duration_ms: reqNumber(value, "duration_ms"),
    stream_uid: typeof value.stream_uid === "string" ? value.stream_uid : "",
    created_at: typeof value.created_at === "string" ? value.created_at : "",
    comment_count: reqNumber(value, "comment_count"),
    unresolved_count: reqNumber(value, "unresolved_count"),
  };
}

function readVideo(value: unknown): VideoSummary {
  if (!isRecord(value) || !Array.isArray(value.versoes)) invalid(value);
  return {
    id: reqString(value, "id"),
    titulo: typeof value.titulo === "string" ? value.titulo : "",
    versoes: value.versoes.map(readVersionSummary),
  };
}

function readProject(value: unknown): ProjectSummary {
  if (!isRecord(value) || !Array.isArray(value.videos)) invalid(value);
  return {
    id: reqString(value, "id"),
    numero: typeof value.numero === "string" ? value.numero : String(value.numero ?? ""),
    nome: typeof value.nome === "string" ? value.nome : "",
    cliente_nome: typeof value.cliente_nome === "string" ? value.cliente_nome : "",
    videos: value.videos.map(readVideo),
  };
}

function readVersionDetail(value: unknown): VersionDetail {
  if (!isRecord(value)) invalid(value);
  const thumbnail = value.thumbnail_base_url;
  if (thumbnail !== null && typeof thumbnail !== "string") invalid(value);
  return {
    id: reqString(value, "id"),
    numero: reqNumber(value, "numero"),
    file_name: typeof value.file_name === "string" ? value.file_name : "",
    fps: reqNumber(value, "fps"),
    duration_ms: reqNumber(value, "duration_ms"),
    stream_uid: typeof value.stream_uid === "string" ? value.stream_uid : "",
    thumbnail_base_url: thumbnail ?? null,
  };
}

function readPermissions(value: unknown): CommentPermissions {
  if (!isRecord(value)) invalid(value);
  return {
    can_see_client_comments: reqBoolean(value, "can_see_client_comments"),
    can_resolve: reqBoolean(value, "can_resolve"),
  };
}

function readUploadedVersion(value: unknown): UploadedVersion {
  if (!isRecord(value)) invalid(value);
  return {
    id: reqString(value, "id"),
    numero: reqNumber(value, "numero"),
    group_id: typeof value.group_id === "string" ? value.group_id : null,
    file_name: typeof value.file_name === "string" ? value.file_name : "",
  };
}

function readUser(value: unknown): LuluUser {
  if (!isRecord(value)) invalid(value);
  const kind = value.kind;
  if (typeof kind !== "string" || !USER_KINDS.includes(kind as UserKind)) invalid(value);
  return {
    id: reqString(value, "id"),
    name: typeof value.name === "string" ? value.name : "",
    email: typeof value.email === "string" ? value.email : "",
    kind: kind as UserKind,
  };
}

function errorMessage(status: number, payload: unknown, fallback: string): string {
  if (isRecord(payload)) {
    const message = payload.error ?? payload.message ?? payload.msg;
    if (typeof message === "string" && message.trim()) return message;
  }
  if (status === 401) return "Sessão expirada. Entre de novo.";
  return fallback || `A Lulu recusou o pedido (${status}).`;
}

export class LuluClient {
  private readonly baseUrl: string;
  private readonly token: string | null;
  private readonly anonKey: string | null;
  private readonly fetchImpl: typeof fetch;

  constructor(options: LuluClientOptions = {}) {
    this.baseUrl = (options.baseUrl?.trim() || DEFAULT_API_BASE_URL).replace(/\/+$/, "");
    this.token = options.token ?? null;
    this.anonKey = options.anonKey?.trim() ? options.anonKey.trim() : null;
    // O fetch nativo do navegador (CEP e Electron) lança "Illegal invocation" se for chamado com outro `this`
    // que não seja o objeto global. Por isso nunca guardamos o fetch cru como método da instância: o wrapper
    // sempre chama com `this` = globalThis, e quem repassa `this.fetchImpl` (withToken) continua protegido.
    const base: typeof fetch = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.fetchImpl = (input, init) => base.call(globalThis, input, init);
  }

  withToken(token: string | null): LuluClient {
    return new LuluClient({
      baseUrl: this.baseUrl,
      token,
      anonKey: this.anonKey,
      fetchImpl: this.fetchImpl,
    });
  }

  authStart(): Promise<AuthStartResponse> {
    return this.request("/plugin-auth-start", { method: "POST", body: {} }).then((payload) => {
      if (!isRecord(payload)) invalid(payload);
      return {
        code: reqString(payload, "code"),
        secret: reqString(payload, "secret"),
        authorize_url: assertHttpUrl(reqString(payload, "authorize_url")),
        expires_at: reqString(payload, "expires_at"),
      };
    });
  }

  authPoll(code: string, secret: string): Promise<AuthPollResponse> {
    return this.request("/plugin-auth-poll", { method: "POST", body: { code, secret } }).then((payload) => {
      if (!isRecord(payload)) invalid(payload);
      const status = payload.status;
      if (typeof status !== "string" || !AUTH_STATUSES.includes(status as AuthStatus)) invalid(payload);
      const response: AuthPollResponse = { status: status as AuthStatus };
      const token = optString(payload, "token");
      const expiresAt = optString(payload, "expires_at");
      if (token) response.token = token;
      if (expiresAt) response.expires_at = expiresAt;
      if (payload.user != null) response.user = readUser(payload.user);
      if (response.status === "authorized" && (!response.token || !response.user)) invalid(payload);
      return response;
    });
  }

  listProjects(query = ""): Promise<ProjectsResponse> {
    const q = query.trim();
    return this.request("/plugin-projects", {
      method: "GET",
      auth: true,
      query: q ? { q } : {},
    }).then((payload) => {
      if (!isRecord(payload) || !Array.isArray(payload.projects)) invalid(payload);
      return { projects: payload.projects.map(readProject) };
    });
  }

  getVideoComments(versionId: string): Promise<CommentsResponse> {
    return this.request("/plugin-video-comments", {
      method: "GET",
      auth: true,
      query: { version_id: versionId },
    }).then((payload) => {
      if (!isRecord(payload) || !Array.isArray(payload.comments)) invalid(payload);
      return {
        version: readVersionDetail(payload.version),
        permissions: readPermissions(payload.permissions),
        comments: payload.comments.map(readComment),
      };
    });
  }

  setCommentResolved(commentId: string, resolved: boolean): Promise<ResolveResponse> {
    return this.request("/plugin-comment-resolve", {
      method: "POST",
      auth: true,
      body: { comment_id: commentId, resolved },
    }).then((payload) => {
      if (!isRecord(payload)) invalid(payload);
      return {
        id: reqString(payload, "id"),
        resolved: reqBoolean(payload, "resolved"),
      };
    });
  }

  replyToComment(commentId: string, body: string): Promise<ReplyResponse> {
    return this.request("/plugin-comment-reply", {
      method: "POST",
      auth: true,
      body: { comment_id: commentId, body },
    }).then((payload) => {
      if (!isRecord(payload)) invalid(payload);
      // A função devolve a resposta no formato de `replies`; aceita também `{ reply: {...} }`.
      const reply = readReply(isRecord(payload.reply) ? payload.reply : payload);
      if (!reply) invalid(payload);
      return { reply };
    });
  }

  initVideoUpload(request: UploadInitRequest): Promise<UploadInitResponse> {
    return this.request("/plugin-video-upload-init", { method: "POST", auth: true, body: request }).then((payload) => {
      if (!isRecord(payload)) invalid(payload);
      return {
        upload_id: reqString(payload, "upload_id"),
        upload_url: assertHttpUrl(reqString(payload, "upload_url")),
        file_name_final: reqString(payload, "file_name_final"),
      };
    });
  }

  completeVideoUpload(uploadId: string, note?: string | null): Promise<UploadCompleteResponse> {
    const body: Record<string, unknown> = { upload_id: uploadId };
    if (note && note.trim()) body.nota = note.trim();
    return this.request("/plugin-video-upload-complete", { method: "POST", auth: true, body }).then((payload) => {
      if (!isRecord(payload)) invalid(payload);
      const status = payload.status;
      if (status !== "incompleto" && status !== "processando" && status !== "registrada") invalid(payload);
      const received = typeof payload.received === "number" && Number.isFinite(payload.received) ? payload.received : null;
      return {
        status: status as UploadStatus,
        received,
        version: payload.version == null ? null : readUploadedVersion(payload.version),
      };
    });
  }

  private async request(path: string, options: RequestOptions): Promise<unknown> {
    if (options.auth && !this.token) {
      throw new LuluApiError("Faça login na Lulu para continuar.", 401);
    }
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
    const headers: Record<string, string> = { Accept: "application/json" };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.auth && this.token) headers.Authorization = `Bearer ${this.token}`;
    if (this.anonKey) headers.apikey = this.anonKey;

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method: options.method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch (error) {
      // Diagnóstico para quem abre o console do painel; o usuário só vê a mensagem amigável.
      console.warn("[Lulu] falha de rede em", path, error);
      throw new LuluApiError("Sem conexão com a Lulu. Verifique a internet e tente de novo.", 0, error);
    }

    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch (error) {
        if (!response.ok) {
          throw new LuluApiError(errorMessage(response.status, null, text), response.status, text);
        }
        throw new LuluApiError("A resposta da Lulu veio em um formato inesperado.", response.status, error);
      }
    }

    if (!response.ok) {
      throw new LuluApiError(
        errorMessage(response.status, payload, `A Lulu recusou o pedido (${response.status}).`),
        response.status,
        payload,
      );
    }
    return payload;
  }
}
