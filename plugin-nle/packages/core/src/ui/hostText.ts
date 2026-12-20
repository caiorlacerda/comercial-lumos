/**
 * Textos do painel que dependem do editor em que ele roda. O padrão ("premiere") mantém exatamente os textos da fase 1.
 */
export type HostName = "premiere" | "resolve";

export interface HostText {
  /** Nome do que o editor chama de "sequência" (Premiere) ou "timeline" (Resolve). */
  timelineLabel: string;
  noTimeline: string;
  openTimelineHelp: string;
  /** "… e a <sequência|timeline> em X fps. O playhead usa o tempo real, na grade da <…>." */
  fpsMismatch: (versionFps: string, timelineFps: string) => string;
  absoluteHelp: string;
  loginSubtitle: string;
  demoHelp: string;
  /** Início da frase "A <sequência|timeline> ativa parece ser …". */
  suggestionLead: string;
  footer: string;
}

const PREMIERE: HostText = {
  timelineLabel: "Sequência",
  noTimeline: "Nenhuma sequência ativa",
  openTimelineHelp: "Abra uma sequência no Premiere para posicionar o playhead e gravar marcadores.",
  fpsMismatch: (versionFps, timelineFps) =>
    `A versão está em ${versionFps} fps e a sequência em ${timelineFps} fps. O playhead usa o tempo real, na grade da sequência.`,
  absoluteHelp: "Início do vídeo: o comentário 0 cai no começo da timeline. TC absoluto desconta o TC inicial da sequência.",
  loginSubtitle: "Comentários da Lulu no playhead do Premiere, com marcadores na timeline.",
  demoHelp:
    "Usa projetos de exemplo neste painel, sem falar com o servidor. Se o painel estiver no Premiere, os marcadores de exemplo ainda vão para a sequência.",
  suggestionLead: "A sequência ativa parece ser",
  footer: "v0.2.0 · Premiere Pro 24, 25 e 26",
};

const RESOLVE: HostText = {
  timelineLabel: "Timeline",
  noTimeline: "Nenhuma timeline ativa",
  openTimelineHelp: "Abra uma timeline no DaVinci Resolve Studio para posicionar o playhead e gravar marcadores.",
  fpsMismatch: (versionFps, timelineFps) =>
    `A versão está em ${versionFps} fps e a timeline em ${timelineFps} fps. O playhead usa o tempo real, na grade da timeline.`,
  absoluteHelp: "Início do vídeo: o comentário 0 cai no começo da timeline. TC absoluto desconta o TC inicial da timeline.",
  loginSubtitle: "Comentários da Lulu no playhead do DaVinci Resolve Studio, com marcadores na timeline.",
  demoHelp:
    "Usa projetos de exemplo neste painel, sem falar com o servidor. Se o painel estiver no DaVinci Resolve Studio, os marcadores de exemplo ainda vão para a timeline.",
  suggestionLead: "A timeline ativa parece ser",
  footer: "v0.2.0 · DaVinci Resolve Studio",
};

export function hostText(host: HostName = "premiere"): HostText {
  return host === "resolve" ? RESOLVE : PREMIERE;
}
