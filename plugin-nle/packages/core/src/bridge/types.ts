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

/**
 * Contrato do editor. O painel da Lulu só conhece esta interface.
 * Premiere implementa com CEP/ExtendScript. O DaVinci Resolve, na fase 2,
 * implementa com o Workflow Integration e reutiliza o resto do núcleo.
 */
export interface NleBridge {
  getActiveSequence(): Promise<SequenceInfo | null>;
  seekToMs(timecodeMs: number, offsetMs: number): Promise<void>;
  syncMarkers(comments: Comment[], offsetMs: number): Promise<MarkerSyncResult>;
  onSequenceChange?(listener: (sequence: SequenceInfo | null) => void): () => void;
  setTimecodeMode?(mode: TimecodeMode): void;
  updateMarker?(comment: Comment, offsetMs: number): Promise<MarkerSyncResult>;
}
