import type { ExportFolder, PngExporter } from "@lulu/core";
import type { ResolveEnvelope } from "../resolve";

/** O que o preload expõe para exportar PNG (as duas funções são opcionais: um preload antigo não as tem). */
export interface PngHost {
  chooseExportFolder?: () => Promise<ResolveEnvelope>;
  savePngFile?: (folderToken: string, fileName: string, base64: string) => Promise<ResolveEnvelope>;
}

function unwrap(envelope: ResolveEnvelope): unknown {
  if (!envelope || typeof envelope !== "object" || !("ok" in envelope)) throw new Error("Resposta inválida do DaVinci Resolve.");
  if (!envelope.ok) throw new Error(envelope.error);
  return envelope.data;
}

function asFolder(value: unknown): ExportFolder | null {
  if (!value || typeof value !== "object") return null;
  const { token, name } = value as Record<string, unknown>;
  if (typeof token !== "string" || token === "" || typeof name !== "string") return null;
  return { token, name };
}

/**
 * Exportador de PNG sobre o IPC do processo principal: quem escolhe a pasta é o diálogo do sistema (o painel só recebe
 * { token, name }) e quem grava é o main.js, só dentro da pasta escolhida nesta sessão. undefined quando o preload não oferece as funções.
 */
export function createIpcPngExporter(host: PngHost | undefined): PngExporter | undefined {
  if (!host || typeof host.chooseExportFolder !== "function" || typeof host.savePngFile !== "function") return undefined;
  const choose = host.chooseExportFolder.bind(host);
  const save = host.savePngFile.bind(host);
  return {
    async chooseFolder() {
      return asFolder(unwrap(await choose()));
    },
    async savePng(folder, fileName, base64) {
      unwrap(await save(folder.token, fileName, base64));
    },
  };
}

/** Modo navegador/demonstração (sem preload): sem pasta de verdade, cada PNG vira um download do navegador. */
export function createDownloadPngExporter(): PngExporter | undefined {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return undefined;
  return {
    async chooseFolder() {
      return { token: "navegador", name: "Downloads do navegador" };
    },
    async savePng(_folder, fileName, base64) {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  };
}
