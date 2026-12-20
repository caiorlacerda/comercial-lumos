export function buildThumbnailUrl(
  thumbnailBaseUrl: string | null | undefined,
  timecodeMs: number,
  height = 270,
): string | null {
  if (thumbnailBaseUrl == null) return null;
  const base = thumbnailBaseUrl.trim().replace(/\/+$/, "");
  if (!base) return null;
  const seconds = Math.max(0, Number.isFinite(timecodeMs) ? timecodeMs : 0) / 1000;
  const rounded = Math.round(seconds * 1000) / 1000;
  const time = Number.isInteger(rounded) ? String(rounded) : String(rounded);
  return `${base}/thumbnails/thumbnail.jpg?time=${time}s&height=${height}`;
}
