import { base64ToBytes, type ExportFolder, type PngExporter } from "@lulu/core";

/** Códigos de erro do `window.cep.fs` (CEP 6+). */
export const CEP_FS_ERRORS: Record<number, string> = {
  1: "erro desconhecido do Premiere",
  2: "parâmetros inválidos",
  3: "pasta ou arquivo não encontrado",
  4: "sem permissão para ler",
  5: "codificação não suportada",
  6: "sem permissão para gravar nessa pasta",
  7: "sem espaço em disco",
  8: "o caminho não é um arquivo",
  9: "o caminho não é uma pasta",
  10: "o arquivo já existe",
};

export interface CepFsLike {
  NO_ERROR?: number;
  ERR_NOT_FOUND?: number;
  showOpenDialog(
    allowMultipleSelection: boolean,
    chooseDirectory: boolean,
    title: string,
    initialPath: string,
    fileTypes: string[],
  ): { data?: string[]; err: number };
  stat(path: string): { data?: unknown; err: number };
  writeFile(path: string, data: string, encoding?: string): { err: number };
}

export const DOWNLOAD_TOKEN = "download";
export const DOWNLOAD_FOLDER_NAME = "Downloads do navegador";
const MAX_FILE_NAME = 120;
const MAX_COLLISION_TRIES = 999;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/** Devolve a mensagem do problema, ou `null` se o nome do PNG é seguro. */
export function fileNameProblem(fileName: unknown): string | null {
  if (typeof fileName !== "string" || fileName.length === 0) return "Nome de arquivo vazio.";
  if (fileName.length > MAX_FILE_NAME) return `Nome de arquivo longo demais (máximo ${MAX_FILE_NAME} caracteres).`;
  if (!/\.png$/i.test(fileName) || fileName.length <= 4) return "O arquivo precisa terminar em .png.";
  if (fileName.startsWith(".")) return "O nome do arquivo não pode começar com ponto.";
  if (/[/\\]/.test(fileName)) return "O nome do arquivo não pode ter barras.";
  if (fileName.includes("..")) return "O nome do arquivo não pode ter '..'.";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(fileName)) return "O nome do arquivo tem caracteres de controle.";
  if (/[:*?"<>|]/.test(fileName)) return 'O nome do arquivo não pode ter : * ? " < > |.';
  return null;
}

/** Só o último segmento do caminho (para mostrar na tela, nunca o caminho completo). */
export function folderBaseName(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  const last = parts[parts.length - 1];
  return last && last.length > 0 ? last : path;
}

export function joinPath(folder: string, fileName: string): string {
  return `${folder.replace(/[\\/]+$/, "")}/${fileName}`;
}

/** `a.png` -> `a-2.png`, `a-3.png`... */
export function withCollisionSuffix(fileName: string, attempt: number): string {
  if (attempt <= 1) return fileName;
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : "";
  return `${stem}-${attempt}${ext}`;
}

function describeFsError(code: number): string {
  return CEP_FS_ERRORS[code] ?? `código ${code}`;
}

function base64Problem(base64: unknown): string | null {
  if (typeof base64 !== "string" || base64.length === 0) return "A imagem PNG está vazia.";
  if (base64.startsWith("data:")) return "A imagem PNG deve vir em base64 puro, sem o prefixo data:.";
  if (!BASE64_PATTERN.test(base64)) return "A imagem PNG não está em base64 válido.";
  return null;
}

export interface CepPngResult {
  /** Nome realmente gravado (pode ter `-2`, `-3`... para não sobrescrever). */
  fileName: string;
}

export function createCepPngExporter(cepFs: CepFsLike, base64Encoding = "Base64"): PngExporter & {
  saveUnique(folder: ExportFolder, fileName: string, base64: string): Promise<CepPngResult>;
} {
  const noError = cepFs.NO_ERROR ?? 0;
  const notFound = cepFs.ERR_NOT_FOUND ?? 3;

  async function chooseFolder(): Promise<ExportFolder | null> {
    const result = cepFs.showOpenDialog(false, true, "Escolha a pasta dos PNGs", "", []);
    if (result.err !== noError) {
      throw new Error(`Não consegui abrir o seletor de pastas: ${describeFsError(result.err)}.`);
    }
    const path = result.data?.[0];
    if (!path) return null;
    return { token: path, name: folderBaseName(path) };
  }

  function freeName(folder: string, fileName: string): string {
    for (let attempt = 1; attempt <= MAX_COLLISION_TRIES; attempt += 1) {
      const candidate = withCollisionSuffix(fileName, attempt);
      const status = cepFs.stat(joinPath(folder, candidate));
      if (status.err === notFound) return candidate;
      if (status.err !== noError) {
        throw new Error(`Não consegui verificar a pasta escolhida: ${describeFsError(status.err)}.`);
      }
    }
    throw new Error("Já existem arquivos demais com esse nome na pasta escolhida.");
  }

  async function saveUnique(folder: ExportFolder, fileName: string, base64: string): Promise<CepPngResult> {
    const nameProblem = fileNameProblem(fileName);
    if (nameProblem) throw new Error(nameProblem);
    const dataProblem = base64Problem(base64);
    if (dataProblem) throw new Error(dataProblem);
    if (!folder || typeof folder.token !== "string" || folder.token.length === 0 || folder.token === DOWNLOAD_TOKEN) {
      throw new Error("Escolha a pasta dos PNGs antes de exportar.");
    }
    const finalName = freeName(folder.token, fileName);
    const written = cepFs.writeFile(joinPath(folder.token, finalName), base64, base64Encoding);
    if (written.err !== noError) {
      throw new Error(`Não consegui gravar ${finalName}: ${describeFsError(written.err)}.`);
    }
    return { fileName: finalName };
  }

  return {
    chooseFolder,
    saveUnique,
    async savePng(folder, fileName, base64) {
      await saveUnique(folder, fileName, base64);
    },
  };
}

export interface DownloadEnv {
  download(fileName: string, bytes: Uint8Array): void;
}

/** Download pelo navegador: cria um Blob e clica num `<a download>`. */
export function browserDownloadEnv(): DownloadEnv {
  return {
    download(fileName, bytes) {
      if (typeof document === "undefined" || typeof URL === "undefined" || typeof Blob === "undefined") {
        throw new Error("Este ambiente não consegue baixar arquivos.");
      }
      const blob = new Blob([bytes as BlobPart], { type: "image/png" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  };
}

export function createDownloadPngExporter(env: DownloadEnv = browserDownloadEnv()): PngExporter {
  return {
    async chooseFolder() {
      return { token: DOWNLOAD_TOKEN, name: DOWNLOAD_FOLDER_NAME };
    },
    async savePng(_folder, fileName, base64) {
      const nameProblem = fileNameProblem(fileName);
      if (nameProblem) throw new Error(nameProblem);
      const dataProblem = base64Problem(base64);
      if (dataProblem) throw new Error(dataProblem);
      env.download(fileName, base64ToBytes(base64));
    },
  };
}

/** `cep.fs` quando o painel roda no Premiere; download do navegador no modo dev. */
export function createPngExporter(cepFs: CepFsLike | undefined, base64Encoding = "Base64"): PngExporter {
  return cepFs ? createCepPngExporter(cepFs, base64Encoding) : createDownloadPngExporter();
}
