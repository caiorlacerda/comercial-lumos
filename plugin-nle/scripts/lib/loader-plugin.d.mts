import type { Plugin } from "vite";

export const BASE_DO_PLUGIN_APP: string;
export function lerConfiguracaoDoPlugin(raizPlugin?: string): {
  bridge: Record<string, { version: string; latest: string; min: string }>;
  changelog: string[];
};
export function versaoDaInterface(raizPlugin?: string): string;
export function renderizarLoader(editor: "premiere" | "davinci", raizPlugin?: string): string;
export function luluLoaderPlugin(editor: "premiere" | "davinci", pacote: string): Plugin;
