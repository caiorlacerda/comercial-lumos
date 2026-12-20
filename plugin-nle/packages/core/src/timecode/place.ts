import type { Comment } from "../api/types";
import { buildMarkerSpec, type DesiredMarker } from "../markers";
import type { SequenceInfo } from "./sequence";
import { formatTimecode } from "./format";
import { divRound, PPRO_TICKS_PER_SECOND } from "./ticks";

/**
 * Tempo da Lulu → timeline do Premiere.
 *
 * `timecode_ms` é o instante do comentário em milissegundos reais.
 * No modo `media` (padrão), 0 é o primeiro quadro do vídeo e cai no início
 * da timeline. O TC que o editor vê soma o zeroPoint da sequência.
 * No modo `absolute`, o timecode já inclui o TC inicial, então o zeroPoint
 * é descontado. O deslocamento manual entra nos dois modos.
 * O playhead nunca é enviado para antes do quadro 0.
 */
export type TimecodeMode = "media" | "absolute";

export interface PlacementInput {
  timecodeMs: number;
  offsetMs: number;
  zeroPointTicks: bigint;
  ticksPerFrame: bigint;
  nominalFps: number;
  dropFrame: boolean;
  mode: TimecodeMode;
}

export interface Placement {
  frames: number;
  ticks: bigint;
  seconds: number;
  displayTimecode: string;
  clamped: boolean;
}

const MAX_ABS_MS = 1e12;

function signedMicroseconds(ms: number): bigint {
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_ABS_MS) {
    throw new Error("Tempo fora do intervalo suportado.");
  }
  const negative = ms < 0;
  const micro = BigInt(Math.round(Math.abs(ms) * 1000));
  return negative ? -micro : micro;
}

export function msToFramesFromTimebase(ms: number, ticksPerFrame: bigint): number {
  if (ticksPerFrame <= 0n) throw new Error("Timebase inválida.");
  const micro = signedMicroseconds(ms);
  const frames = divRound(micro * PPRO_TICKS_PER_SECOND, 1_000_000n * ticksPerFrame);
  return Number(frames);
}

export function framesToMsFromTimebase(frames: number, ticksPerFrame: bigint): number {
  if (!Number.isFinite(frames)) return 0;
  if (ticksPerFrame <= 0n) throw new Error("Timebase inválida.");
  const negative = frames < 0;
  const absoluteFrames = BigInt(Math.abs(Math.round(frames)));
  const micro = divRound(absoluteFrames * ticksPerFrame * 1_000_000n, PPRO_TICKS_PER_SECOND);
  const ms = Number(micro) / 1000;
  return negative ? -ms : ms;
}

export function framesToSecondsFromTimebase(frames: number, ticksPerFrame: bigint): number {
  if (frames <= 0) return 0;
  const micro = divRound(BigInt(Math.round(frames)) * ticksPerFrame * 1_000_000n, PPRO_TICKS_PER_SECOND);
  return Number(micro) / 1_000_000;
}

export function placeComment(input: PlacementInput): Placement {
  const zeroFrames = Number(divRound(input.zeroPointTicks, input.ticksPerFrame));
  let frames = msToFramesFromTimebase(input.timecodeMs + input.offsetMs, input.ticksPerFrame);
  if (input.mode === "absolute") frames -= zeroFrames;
  const clamped = frames < 0;
  if (clamped) frames = 0;
  const ticks = BigInt(frames) * input.ticksPerFrame;
  return {
    frames,
    ticks,
    seconds: framesToSecondsFromTimebase(frames, input.ticksPerFrame),
    displayTimecode: formatTimecode(frames + zeroFrames, input.nominalFps, input.dropFrame),
    clamped,
  };
}

export function formatTicksOnSequence(
  ticks: bigint,
  ticksPerFrame: bigint,
  zeroPointTicks: bigint,
  nominalFps: number,
  dropFrame: boolean,
): string {
  const frames = Number(divRound(ticks, ticksPerFrame));
  const zeroFrames = Number(divRound(zeroPointTicks, ticksPerFrame));
  return formatTimecode(frames + zeroFrames, nominalFps, dropFrame);
}

export function formatZeroPoint(
  sequence: Pick<SequenceInfo, "zeroPointTicks" | "ticksPerFrame" | "nominalFps" | "dropFrame">,
): string {
  return formatTicksOnSequence(
    0n,
    BigInt(sequence.ticksPerFrame),
    BigInt(sequence.zeroPointTicks),
    sequence.nominalFps,
    sequence.dropFrame,
  );
}

export function formatPlayhead(
  sequence: Pick<
    SequenceInfo,
    "playheadTicks" | "zeroPointTicks" | "ticksPerFrame" | "nominalFps" | "dropFrame"
  >,
): string {
  return formatTicksOnSequence(
    BigInt(sequence.playheadTicks),
    BigInt(sequence.ticksPerFrame),
    BigInt(sequence.zeroPointTicks),
    sequence.nominalFps,
    sequence.dropFrame,
  );
}

export function buildMarkerPayload(
  comments: readonly Comment[],
  sequence: SequenceInfo,
  offsetMs: number,
  mode: TimecodeMode,
): { markers: DesiredMarker[]; clamped: number } {
  const ticksPerFrame = BigInt(sequence.ticksPerFrame);
  const zeroPointTicks = BigInt(sequence.zeroPointTicks);
  const markers: DesiredMarker[] = [];
  let clamped = 0;
  for (const comment of comments) {
    const placement = placeComment({
      timecodeMs: comment.timecode_ms,
      offsetMs,
      zeroPointTicks,
      ticksPerFrame,
      nominalFps: sequence.nominalFps,
      dropFrame: sequence.dropFrame,
      mode,
    });
    if (placement.clamped) clamped += 1;
    markers.push(
      buildMarkerSpec(comment, {
        ticks: placement.ticks,
        seconds: placement.seconds,
      }),
    );
  }
  return { markers, clamped };
}
