import type { Comment } from "../api/types";
import type { TimecodeMode } from "../timecode/place";
import type { SequenceInfo } from "../timecode/sequence";

export interface MarkerSyncResult {
  created: number;
  updated: number;
  unchanged: number;
  collisions: number;
  clamped: number;
}

/** Pasta escolhida pelo editor para salvar os PNGs. `token` só tem sentido para a ponte que o devolveu. */
export interface ExportFolder {
  token: string;
  /** Nome para mostrar na tela (nunca o caminho completo). */
  name: string;
}

/** Quando a ponte sabe salvar arquivos PNG no disco (Premiere: cep.fs; Resolve: IPC do processo principal). */
export interface PngExporter {
  chooseFolder(): Promise<ExportFolder | null>;
  /** `base64` é o PNG puro, sem o prefixo `data:`. */
  savePng(folder: ExportFolder, fileName: string, base64: string): Promise<void>;
}

/**
 * Contrato do editor. O painel da Lulu só conhece esta interface.
 * Premiere implementa com CEP/ExtendScript. O DaVinci Resolve implementa
 * com o Workflow Integration e reutiliza o resto do núcleo.
 */
export interface NleBridge {
  getActiveSequence(): Promise<SequenceInfo | null>;
  seekToMs(timecodeMs: number, offsetMs: number): Promise<void>;
  syncMarkers(comments: Comment[], offsetMs: number): Promise<MarkerSyncResult>;
  onSequenceChange?(listener: (sequence: SequenceInfo | null) => void): () => void;
  /**
   * Erro de comunicação com o editor (o host não responde ou devolve lixo), já em português e pronto para mostrar.
   * `null` quando voltou a responder. Diferente de "não há sequência aberta", que NÃO é erro. Chama o listener na hora
   * com o estado atual.
   */
  onHostError?(listener: (message: string | null) => void): () => void;
  setTimecodeMode?(mode: TimecodeMode): void;
  updateMarker?(comment: Comment, offsetMs: number): Promise<MarkerSyncResult>;
  /**
   * Ids de comentário de todos os marcadores DA LULU na timeline ativa (tag `[lulu:<id>]` no Premiere,
   * customData `lulu:<ids>` no Resolve). Marcadores do editor (sem a tag) NUNCA entram aqui.
   */
  listLuluMarkerIds?(): Promise<string[]>;
  /**
   * Remove da timeline ativa os marcadores da Lulu que contêm algum destes ids. Marcador sem tag da Lulu
   * nunca é tocado. No Resolve, um marcador agrupado com um id a remover é apagado inteiro: o chamador
   * recria os outros ids em seguida com `syncMarkers`. Devolve quantos marcadores foram apagados.
   */
  removeLuluMarkers?(commentIds: string[]): Promise<number>;
  /** Presente quando o editor consegue gravar PNGs em uma pasta. */
  pngExporter?: PngExporter;
}
