import type { Annotation, AnnotationPoint } from "./api/types";

export interface ArrowShape {
  kind: "arrow";
  color: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  head: string;
}

export interface RectShape {
  kind: "rect";
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PathShape {
  kind: "path";
  color: string;
  d: string;
}

export type SvgShape = ArrowShape | RectShape | PathShape;

const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-zA-Z]{1,20})$/;

export function safeAnnotationColor(color: string): string {
  const trimmed = color.trim();
  if (SAFE_COLOR.test(trimmed)) return trimmed;
  return "#ff5a4a";
}

function finitePoint(point: AnnotationPoint | undefined): point is AnnotationPoint {
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function px(value: number): number {
  return Math.round(value * 100) / 100;
}

function scale(point: AnnotationPoint, width: number, height: number): { x: number; y: number } {
  return { x: px(point.x * width), y: px(point.y * height) };
}

function arrowHead(x1: number, y1: number, x2: number, y2: number, frame: number): string | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  const head = Math.min(length * 0.42, Math.max(frame * 0.045, 12));
  if (length < Math.max(1, head * 0.8)) return null;
  const ux = dx / length;
  const uy = dy / length;
  const baseX = x2 - ux * head;
  const baseY = y2 - uy * head;
  const wing = head * 0.55;
  const leftX = baseX + -uy * wing;
  const leftY = baseY + ux * wing;
  const rightX = baseX - -uy * wing;
  const rightY = baseY - ux * wing;
  return `${x2},${y2} ${leftX},${leftY} ${rightX},${rightY}`;
}

export function layoutAnnotations(annotations: readonly Annotation[], width: number, height: number): SvgShape[] {
  if (width <= 0 || height <= 0) return [];
  const shapes: SvgShape[] = [];
  for (const annotation of annotations) {
    if (annotation.tool === "image") continue;
    const points = annotation.points.filter(finitePoint);
    if (points.length < 2) continue;
    const color = safeAnnotationColor(annotation.color);
    if (annotation.tool === "rect") {
      const xs = points.map((point) => point.x);
      const ys = points.map((point) => point.y);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);
      const rectWidth = px((maxX - minX) * width);
      const rectHeight = px((maxY - minY) * height);
      if (rectWidth <= 0 && rectHeight <= 0) continue;
      shapes.push({
        kind: "rect",
        color,
        x: px(minX * width),
        y: px(minY * height),
        width: rectWidth,
        height: rectHeight,
      });
      continue;
    }
    if (annotation.tool === "arrow") {
      const start = points[0];
      const end = points[points.length - 1];
      if (!start || !end) continue;
      const from = scale(start, width, height);
      const to = scale(end, width, height);
      const head = arrowHead(from.x, from.y, to.x, to.y, Math.max(width, height));
      if (!head) continue;
      shapes.push({ kind: "arrow", color, x1: from.x, y1: from.y, x2: to.x, y2: to.y, head });
      continue;
    }
    if (annotation.tool === "draw") {
      const commands = points.map((point, index) => {
        const scaled = scale(point, width, height);
        const verb = index === 0 ? "M" : "L";
        return `${verb} ${scaled.x} ${scaled.y}`;
      });
      shapes.push({ kind: "path", color, d: commands.join(" ") });
    }
  }
  return shapes;
}

export function hasDrawableAnnotations(annotations: readonly Annotation[]): boolean {
  return layoutAnnotations(annotations, 100, 100).length > 0;
}
