import type { Comment } from "../api/types";

/** Texto sem acento, só `[a-z0-9-]`, sem hífens soltos nas pontas. */
export function slugify(text: string, maxLength = 40): string {
  const plain = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const clipped = plain.length > maxLength ? plain.slice(0, maxLength).replace(/-+$/g, "") : plain;
  return clipped;
}

/** HH-MM-SS-FF do tempo do comentário no vídeo da revisão (mesma conta de `timecode()` do app). */
export function exportTimecode(timecodeMs: number, fps: number): string {
  const safeMs = Number.isFinite(timecodeMs) && timecodeMs > 0 ? timecodeMs : 0;
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 25;
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const frame = Math.min(Math.max(Math.round(safeFps) - 1, 0), Math.floor(((safeMs / 1000) % 1) * safeFps));
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(hours)}-${two(minutes)}-${two(seconds)}-${two(frame)}`;
}

/** `00-01-12-04_<autor>-<trecho>.png`. Nunca devolve caractere fora de `[a-z0-9-_.]`. */
export function exportFileName(comment: Pick<Comment, "timecode_ms" | "author_name" | "body">, fps: number): string {
  const author = slugify(comment.author_name, 18);
  const excerpt = slugify(comment.body, 28);
  const slug = [author, excerpt].filter(Boolean).join("-") || "comentario";
  return `${exportTimecode(comment.timecode_ms, fps)}_${slug}.png`;
}

/** Garante nomes únicos num lote (dois comentários no mesmo quadro com o mesmo texto): `-2`, `-3`... */
export function uniqueFileNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const key = name.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count === 1) return name;
    const dot = name.lastIndexOf(".");
    return `${name.slice(0, dot)}-${count}${name.slice(dot)}`;
  });
}
