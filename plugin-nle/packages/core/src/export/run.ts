import type { Comment } from "../api/types";
import { hasDrawableAnnotations } from "../annotations";
import type { ExportFolder, PngExporter } from "../bridge/types";
import { exportFileName, uniqueFileNames } from "./filename";
import { renderAnnotationsToPng, type RenderedPng } from "./pngRenderer";

export interface ExportRunResult {
  saved: string[];
  skipped: number;
  failed: { commentId: string; message: string }[];
  warnings: number;
}

export type PngRender = (annotations: Comment["annotations"], size?: { width?: number; height?: number }) => RenderedPng;

/** Comentários que têm algo para desenhar (ignora `image` e anotação sem pontos). */
export function commentsWithDrawing(comments: readonly Comment[]): Comment[] {
  return comments.filter((comment) => hasDrawableAnnotations(comment.annotations));
}

/**
 * Gera e salva um PNG transparente por comentário com desenho. Um comentário que falha não derruba o lote.
 * `fps` é o da versão em revisão (o mesmo que o app usa para o timecode do comentário).
 */
export async function exportCommentsAsPng(
  exporter: Pick<PngExporter, "savePng">,
  folder: ExportFolder,
  comments: readonly Comment[],
  fps: number,
  size?: { width?: number; height?: number },
  render: PngRender = (annotations, dims) => renderAnnotationsToPng(annotations, dims),
): Promise<ExportRunResult> {
  const result: ExportRunResult = { saved: [], skipped: 0, failed: [], warnings: 0 };
  const drawable = commentsWithDrawing(comments);
  result.skipped = comments.length - drawable.length;
  const names = uniqueFileNames(drawable.map((comment) => exportFileName(comment, fps)));
  for (let index = 0; index < drawable.length; index += 1) {
    const comment = drawable[index]!;
    const fileName = names[index]!;
    try {
      const png = render(comment.annotations, size);
      result.warnings += png.warnings.length;
      await exporter.savePng(folder, fileName, png.base64);
      result.saved.push(fileName);
    } catch (error) {
      result.failed.push({
        commentId: comment.id,
        message: error instanceof Error && error.message ? error.message : "Não consegui salvar o PNG.",
      });
    }
  }
  return result;
}

export function formatExportSummary(result: ExportRunResult): string {
  const parts = [`${result.saved.length} ${result.saved.length === 1 ? "PNG salvo" : "PNGs salvos"}`];
  if (result.failed.length > 0) parts.push(`${result.failed.length} com erro`);
  if (result.skipped > 0) parts.push(`${result.skipped} sem desenho`);
  return parts.join(" · ");
}
