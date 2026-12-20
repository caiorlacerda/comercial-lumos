export type UserKind = "equipe" | "freela";
export type AuthorTipo = "cliente" | "equipe" | "freela";
export type AnnotationTool = "draw" | "arrow" | "rect" | "image";
export type AuthStatus = "pending" | "authorized" | "expired";

export interface AnnotationPoint {
  x: number;
  y: number;
}

export interface Annotation {
  id: string;
  tool: AnnotationTool;
  color: string;
  points: AnnotationPoint[];
}

export interface Reply {
  id: string;
  author_name: string;
  author_tipo: AuthorTipo;
  is_team: boolean;
  body: string;
  created_at: string;
}

export interface Comment {
  id: string;
  timecode_ms: number;
  author_name: string;
  author_tipo: AuthorTipo;
  body: string;
  resolved: boolean;
  created_at: string;
  annotations: Annotation[];
  /** Respostas do comentário (vazio quando não há ou quando a API ainda não as devolve). */
  replies: Reply[];
}

export interface VersionSummary {
  id: string;
  numero: number;
  file_name: string;
  fps: number;
  duration_ms: number;
  stream_uid: string;
  created_at: string;
  comment_count: number;
  unresolved_count: number;
}

export interface VideoSummary {
  id: string;
  titulo: string;
  versoes: VersionSummary[];
}

export interface ProjectSummary {
  id: string;
  numero: string;
  nome: string;
  cliente_nome: string;
  videos: VideoSummary[];
}

export interface VersionDetail {
  id: string;
  numero: number;
  file_name: string;
  fps: number;
  duration_ms: number;
  stream_uid: string;
  thumbnail_base_url: string | null;
}

export interface CommentPermissions {
  can_see_client_comments: boolean;
  can_resolve: boolean;
}

export interface CommentsResponse {
  version: VersionDetail;
  permissions: CommentPermissions;
  comments: Comment[];
}

export interface ProjectsResponse {
  projects: ProjectSummary[];
}

export interface LuluUser {
  id: string;
  name: string;
  email: string;
  kind: UserKind;
}

export interface AuthStartResponse {
  code: string;
  secret: string;
  authorize_url: string;
  expires_at: string;
}

export interface AuthPollResponse {
  status: AuthStatus;
  token?: string;
  expires_at?: string;
  user?: LuluUser;
}

export interface ResolveResponse {
  id: string;
  resolved: boolean;
}

export interface ReplyResponse {
  reply: Reply;
}

export type UploadStatus = "incompleto" | "processando" | "registrada";

export interface UploadInitRequest {
  video_version_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
}

export interface UploadInitResponse {
  upload_id: string;
  upload_url: string;
  file_name_final: string;
}

export interface UploadedVersion {
  id: string;
  numero: number;
  group_id: string | null;
  file_name: string;
}

export interface UploadCompleteResponse {
  status: UploadStatus;
  /** Bytes que o Drive já recebeu (só quando status = incompleto). */
  received: number | null;
  version: UploadedVersion | null;
}
