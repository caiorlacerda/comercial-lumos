import type { Comment, CommentsResponse, ProjectSummary, UserKind } from "./api/types";

const THUMBNAIL = null;

function comment(input: Omit<Comment, "replies"> & { replies?: Comment["replies"] }): Comment {
  return { ...input, replies: input.replies ?? [] };
}

const COMMERCIAL_V03: Comment[] = [
  comment({
    id: "c-cliente-ceu",
    timecode_ms: 3200,
    author_name: "Marina Costa",
    author_tipo: "cliente",
    body: "O produto precisa aparecer antes da locução. Está tarde demais.",
    resolved: false,
    created_at: "2026-12-18T14:10:00.000Z",
    annotations: [],
  }),
  comment({
    id: "c-cliente-desenho",
    timecode_ms: 8600,
    author_name: "Marina Costa",
    author_tipo: "cliente",
    body: "Escurece o céu neste trecho. O retângulo marca a área.",
    resolved: false,
    created_at: "2026-12-18T14:12:00.000Z",
    annotations: [
      {
        id: "ann-rect",
        tool: "rect",
        color: "#f0a202",
        points: [
          { x: 0.18, y: 0.12 },
          { x: 0.72, y: 0.48 },
        ],
      },
      {
        id: "ann-image-vazio",
        tool: "image",
        color: "#ffffff",
        points: [],
      },
    ],
  }),
  comment({
    id: "c-equipe-musica",
    timecode_ms: 12800,
    author_name: "Caio Lacerda",
    author_tipo: "equipe",
    body: "Abaixa a música quando a locução entra.",
    resolved: false,
    created_at: "2026-12-18T15:02:00.000Z",
    annotations: [],
  }),
  comment({
    id: "c-freela-corte",
    timecode_ms: 15100,
    author_name: "Helena Dias",
    author_tipo: "freela",
    body: "O corte para o plano do produto pode entrar um quadro antes.",
    resolved: false,
    created_at: "2026-12-18T16:20:00.000Z",
    annotations: [],
  }),
  comment({
    id: "c-equipe-seta",
    timecode_ms: 18400,
    author_name: "Caio Lacerda",
    author_tipo: "equipe",
    body: "Move o logo para dentro da margem de segurança.",
    resolved: false,
    created_at: "2026-12-18T16:40:00.000Z",
    annotations: [
      {
        id: "ann-arrow",
        tool: "arrow",
        color: "#4aa3ff",
        points: [
          { x: 0.62, y: 0.7 },
          { x: 0.84, y: 0.82 },
        ],
      },
    ],
  }),
  comment({
    id: "c-freela-traco",
    timecode_ms: 21000,
    author_name: "Helena Dias",
    author_tipo: "freela",
    body: "O tracking do título está apertado. Segue o risco no quadro.",
    resolved: false,
    created_at: "2026-12-18T17:05:00.000Z",
    annotations: [
      {
        id: "ann-draw",
        tool: "draw",
        color: "#3ecfcf",
        points: [
          { x: 0.22, y: 0.58 },
          { x: 0.34, y: 0.52 },
          { x: 0.48, y: 0.55 },
          { x: 0.63, y: 0.49 },
        ],
      },
    ],
  }),
  comment({
    id: "c-equipe-ok",
    timecode_ms: 24800,
    author_name: "Caio Lacerda",
    author_tipo: "equipe",
    body: "Corte do plano 4 já foi ajustado.",
    resolved: true,
    created_at: "2026-12-18T18:00:00.000Z",
    annotations: [],
  }),
];

const PROJECTS: ProjectSummary[] = [
  {
    id: "proj-24112",
    numero: "24112",
    nome: "Campanha Verão Maré",
    cliente_nome: "Maré Azul",
    videos: [
      {
        id: "vid-filme-30",
        titulo: "Filme 30s",
        versoes: [
          {
            id: "ver-comercial-v03",
            numero: 3,
            file_name: "Comercial_Verao_v03.mp4",
            fps: 23.976,
            duration_ms: 30000,
            stream_uid: "demo-comercial-v03",
            created_at: "2026-12-18T13:00:00.000Z",
            comment_count: COMMERCIAL_V03.length,
            unresolved_count: COMMERCIAL_V03.filter((item) => !item.resolved).length,
          },
          {
            id: "ver-comercial-v02",
            numero: 2,
            file_name: "Comercial_Verao_v02.mp4",
            fps: 23.976,
            duration_ms: 30000,
            stream_uid: "demo-comercial-v02",
            created_at: "2026-12-17T13:00:00.000Z",
            comment_count: 2,
            unresolved_count: 2,
          },
        ],
      },
      {
        id: "vid-corte-15",
        titulo: "Corte 15s",
        versoes: [
          {
            id: "ver-corte-15-v01",
            numero: 1,
            file_name: "Corte15_Maré_v01.mov",
            fps: 29.97,
            duration_ms: 15000,
            stream_uid: "demo-corte-15",
            created_at: "2026-12-16T11:00:00.000Z",
            comment_count: 1,
            unresolved_count: 1,
          },
        ],
      },
    ],
  },
  {
    id: "proj-24120",
    numero: "24120",
    nome: "Institucional Lumos",
    cliente_nome: "Interno",
    videos: [
      {
        id: "vid-institucional",
        titulo: "Abertura",
        versoes: [
          {
            id: "ver-institucional-v01",
            numero: 1,
            file_name: "Lumos_Abertura_v01.mp4",
            fps: 25,
            duration_ms: 12000,
            stream_uid: "demo-abertura",
            created_at: "2026-12-10T11:00:00.000Z",
            comment_count: 1,
            unresolved_count: 0,
          },
        ],
      },
    ],
  },
];

const EXTRA: Record<string, Comment[]> = {
  "ver-comercial-v02": [
    comment({
      id: "c-v02-cliente",
      timecode_ms: 4000,
      author_name: "Marina Costa",
      author_tipo: "cliente",
      body: "Versão anterior: o final ainda está longo.",
      resolved: false,
      created_at: "2026-12-17T13:30:00.000Z",
      annotations: [],
    }),
    comment({
      id: "c-v02-equipe",
      timecode_ms: 9000,
      author_name: "Caio Lacerda",
      author_tipo: "equipe",
      body: "Testar o encerramento em 2 segundos.",
      resolved: false,
      created_at: "2026-12-17T14:00:00.000Z",
      annotations: [],
    }),
  ],
  "ver-corte-15-v01": [
    comment({
      id: "c-corte-freela",
      timecode_ms: 2400,
      author_name: "Helena Dias",
      author_tipo: "freela",
      body: "O corte de 15s começa tarde no take 2.",
      resolved: false,
      created_at: "2026-12-16T12:00:00.000Z",
      annotations: [],
    }),
  ],
  "ver-institucional-v01": [
    comment({
      id: "c-abertura-ok",
      timecode_ms: 1500,
      author_name: "Caio Lacerda",
      author_tipo: "equipe",
      body: "Abertura aprovada internamente.",
      resolved: true,
      created_at: "2026-12-10T12:00:00.000Z",
      annotations: [],
    }),
  ],
};

function cloneComment(source: Comment): Comment {
  return {
    ...source,
    annotations: source.annotations.map((annotation) => ({
      ...annotation,
      points: annotation.points.map((point) => ({ ...point })),
    })),
  };
}

export function demoProjects(): ProjectSummary[] {
  return PROJECTS.map((project) => ({
    ...project,
    videos: project.videos.map((video) => ({
      ...video,
      versoes: video.versoes.map((version) => ({ ...version })),
    })),
  }));
}

export function getDemoComments(versionId: string, role: UserKind): CommentsResponse | null {
  const version = PROJECTS.flatMap((project) => project.videos.flatMap((video) => video.versoes)).find(
    (item) => item.id === versionId,
  );
  if (!version) return null;
  const comments = versionId === "ver-comercial-v03" ? COMMERCIAL_V03 : (EXTRA[versionId] ?? []);
  return {
    version: {
      id: version.id,
      numero: version.numero,
      file_name: version.file_name,
      fps: version.fps,
      duration_ms: version.duration_ms,
      stream_uid: version.stream_uid,
      thumbnail_base_url: THUMBNAIL,
    },
    permissions:
      role === "freela"
        ? { can_see_client_comments: false, can_resolve: false }
        : { can_see_client_comments: true, can_resolve: true },
    comments: comments.map(cloneComment),
  };
}
