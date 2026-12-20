import type { Annotation } from "../api/types";
import { safeAnnotationColor } from "../annotations";

/**
 * Renderizador de desenhos da revisão em PNG transparente.
 *
 * É uma cópia fiel de `drawShape` em `src/lib/reviewCanvas.ts` do app (mesma espessura, mesmo contorno
 * escuro, mesma geometria da seta). Se aquele arquivo mudar, `test/pngRenderer.test.ts` compara os dois
 * e falha. Coordenadas dos pontos são normalizadas (0 a 1) em relação ao quadro inteiro do vídeo:
 * x * largura, y * altura. Em sequência com proporção diferente de 16:9 o desenho cobre o quadro todo
 * (estica junto com o quadro), o mesmo que o player de revisão faz.
 */

export const EXPORT_DEFAULT_WIDTH = 1920;
export const EXPORT_DEFAULT_HEIGHT = 1080;
export const EXPORT_MAX_SIDE = 8192;

/** Mesma lista do app (`COLORS` em reviewCanvas.ts). A primeira vale para cor ausente. */
export const REVIEW_COLORS = ["#ef4444", "#EFC700", "#3b82f6", "#22c55e", "#ffffff"] as const;

/** Só o que o renderizador usa do contexto 2D (e que o teste grava com um contexto falso). */
export interface Canvas2DLike {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineCap: unknown;
  lineJoin: unknown;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  stroke(): void;
  fill(): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
}

export interface RenderWarning {
  tool: string;
  reason: "image_ignorada" | "sem_pontos" | "cor_invalida";
}

export interface RenderResult {
  drawn: number;
  warnings: RenderWarning[];
}

const espessura = (w: number) => Math.max(3, Math.round(w * 0.0045));

function tracar(ctx: Canvas2DLike, cor: string, largura: number, desenhar: () => void) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.lineWidth = largura + Math.max(2, largura * 0.6);
  desenhar();
  ctx.strokeStyle = cor;
  ctx.lineWidth = largura;
  desenhar();
}

/** Cor da anotação: a do app quando válida; sem cor, a primeira da lista. */
export function colorForExport(color: string | undefined | null): string {
  if (!color || !color.trim()) return REVIEW_COLORS[0];
  return safeAnnotationColor(color);
}

interface Point {
  x: number;
  y: number;
}

function drawOne(ctx: Canvas2DLike, tool: "draw" | "arrow" | "rect", color: string, points: Point[], w: number, h: number) {
  const lw = espessura(w);
  ctx.fillStyle = color;
  const pts = points.map((p) => ({ x: p.x * w, y: p.y * h }));
  if (pts.length === 0) return;

  if (tool === "draw") {
    tracar(ctx, color, lw, () => {
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      pts.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.stroke();
    });
    return;
  }
  if (pts.length < 2) return;
  const a = pts[0]!;
  const b = pts[1]!;
  if (tool === "rect") {
    tracar(ctx, color, lw, () => {
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    });
    return;
  }
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const comprimento = Math.hypot(b.x - a.x, b.y - a.y);
  const corpo = Math.min(Math.max(comprimento * 0.055, lw * 1.2), w * 0.022);
  const cabecaL = corpo * 2.9;
  const cabecaC = corpo * 3.2;
  const baseCabeca = {
    x: b.x - cabecaC * Math.cos(ang),
    y: b.y - cabecaC * Math.sin(ang),
  };
  const nx = -Math.sin(ang);
  const ny = Math.cos(ang);
  const rabo = corpo * 0.3;

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(a.x + nx * rabo, a.y + ny * rabo);
  ctx.lineTo(baseCabeca.x + nx * corpo * 0.5, baseCabeca.y + ny * corpo * 0.5);
  ctx.lineTo(baseCabeca.x + nx * cabecaL * 0.5, baseCabeca.y + ny * cabecaL * 0.5);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(baseCabeca.x - nx * cabecaL * 0.5, baseCabeca.y - ny * cabecaL * 0.5);
  ctx.lineTo(baseCabeca.x - nx * corpo * 0.5, baseCabeca.y - ny * corpo * 0.5);
  ctx.lineTo(a.x - nx * rabo, a.y - ny * rabo);
  ctx.closePath();
  ctx.fill();
}

/** Desenha as anotações no contexto. Anotação do tipo `image` é ignorada com aviso. */
export function drawAnnotations(ctx: Canvas2DLike, annotations: readonly Annotation[], width: number, height: number): RenderResult {
  const result: RenderResult = { drawn: 0, warnings: [] };
  for (const annotation of annotations) {
    if (annotation.tool === "image") {
      result.warnings.push({ tool: "image", reason: "image_ignorada" });
      continue;
    }
    const points = annotation.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (points.length === 0) {
      result.warnings.push({ tool: annotation.tool, reason: "sem_pontos" });
      continue;
    }
    drawOne(ctx, annotation.tool, colorForExport(annotation.color), points, width, height);
    result.drawn += 1;
  }
  return result;
}

export function clampExportSize(width: number | undefined, height: number | undefined): { width: number; height: number } {
  const ok = (value: number | undefined, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value >= 16 ? Math.min(Math.round(value), EXPORT_MAX_SIDE) : fallback;
  return { width: ok(width, EXPORT_DEFAULT_WIDTH), height: ok(height, EXPORT_DEFAULT_HEIGHT) };
}

export interface RenderedPng {
  /** PNG puro em base64, sem o prefixo `data:`. */
  base64: string;
  width: number;
  height: number;
  warnings: RenderWarning[];
}

const DATA_PREFIX = "data:image/png;base64,";

/** Gera o PNG transparente no painel (CEP ou Electron). Precisa de DOM; o desenho em si é `drawAnnotations`. */
export function renderAnnotationsToPng(
  annotations: readonly Annotation[],
  size?: { width?: number; height?: number },
  doc: Document = document,
): RenderedPng {
  const { width, height } = clampExportSize(size?.width, size?.height);
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("O painel não conseguiu criar a imagem do desenho.");
  ctx.clearRect(0, 0, width, height);
  const result = drawAnnotations(ctx as unknown as Canvas2DLike, annotations, width, height);
  if (result.drawn === 0) throw new Error("Este comentário não tem desenho para exportar.");
  const url = canvas.toDataURL("image/png");
  if (!url.startsWith(DATA_PREFIX)) throw new Error("O painel não conseguiu gerar o PNG.");
  return { base64: url.slice(DATA_PREFIX.length), width, height, warnings: result.warnings };
}

/** Bytes do PNG, para quem prefere `Uint8Array` a base64. */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
