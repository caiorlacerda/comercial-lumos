/** Mesma regra do servidor (`proximoNomeDeVersao`): tira a extensão e o sufixo `_vNN`/` v2`/`-v03`. */
const VERSION_SUFFIX = /[ _-]*v[0-9]+$/i;

export const UPLOAD_EXTENSIONS = ["mp4", "mov"] as const;
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024 * 1024;

export function splitFileName(fileName: string): { base: string; ext: string } {
  const name = fileName.trim();
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return { base: name, ext: "" };
  return { base: name.slice(0, dot), ext: name.slice(dot + 1).toLowerCase() };
}

export function versionBaseName(fileName: string): string {
  return splitFileName(fileName).base.replace(VERSION_SUFFIX, "").trim();
}

/** Nome sugerido para a próxima versão, só para mostrar na tela. O nome final é decidido pelo servidor. */
export function nextVersionFileName(currentFileName: string, highestVersion: number, uploadedFileName: string): string {
  const base = versionBaseName(currentFileName) || "video";
  const ext = splitFileName(uploadedFileName).ext || "mp4";
  const next = Math.max(0, Math.floor(highestVersion)) + 1;
  const number = next < 100 ? String(next).padStart(2, "0") : String(next);
  return `${base}_v${number}.${ext}`;
}

export interface PickedFileCheck {
  ok: boolean;
  message: string | null;
}

export function checkUploadFile(file: { name: string; size: number; type?: string }): PickedFileCheck {
  const { ext } = splitFileName(file.name);
  if (!(UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) {
    return { ok: false, message: "Escolha um arquivo MP4 ou MOV." };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) return { ok: false, message: "O arquivo está vazio." };
  if (file.size > UPLOAD_MAX_BYTES) return { ok: false, message: "O arquivo passa de 10 GB." };
  return { ok: true, message: null };
}

export function mimeForUpload(file: { name: string; type?: string }): string {
  const { ext } = splitFileName(file.name);
  if (ext === "mov") return "video/quicktime";
  return "video/mp4";
}
