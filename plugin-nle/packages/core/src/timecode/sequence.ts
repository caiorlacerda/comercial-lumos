import {
  defaultDropFrame,
  matchFps,
  nominalFromTimebase,
  parseTicks,
  ticksPerFrameFor,
  type FpsId,
  type Rational,
  FPS,
} from "./ticks";

export interface SequenceInfo {
  name: string;
  id: string;
  zeroPointTicks: string;
  timebaseTicks: string;
  playheadTicks: string;
  ticksPerFrame: string;
  fpsId: FpsId | "custom";
  fpsLabel: string;
  nominalFps: number;
  rational: Rational;
  dropFrame: boolean;
}

export interface RawSequence {
  name: string;
  id: string;
  zeroPointTicks: string;
  timebaseTicks: string;
  playheadTicks: string;
  videoDisplayFormat?: number | null;
}

const DROP_FRAME_FORMATS = new Set([102, 106]);
const NON_DROP_FORMATS = new Set([103, 107]);

export function dropFrameFromDisplayFormat(format: number | null | undefined, ticksPerFrame: bigint): boolean {
  if (typeof format === "number" && DROP_FRAME_FORMATS.has(format)) return true;
  if (typeof format === "number" && NON_DROP_FORMATS.has(format)) return false;
  return defaultDropFrame(ticksPerFrame);
}

export function fpsIdFromNumber(fps: number): FpsId | "custom" {
  if (!Number.isFinite(fps) || fps <= 0) return "custom";
  const fractional: readonly FpsId[] = ["23.976", "29.97", "59.94"];
  for (const id of fractional) {
    if (Math.abs(fps - Number(id)) <= 0.02) return id;
  }
  const integral: readonly FpsId[] = ["24", "25", "30", "50", "60", "120"];
  for (const id of integral) {
    if (Math.abs(fps - Number(id)) <= 0.01) return id;
  }
  return "custom";
}

export function labelForFps(fps: number): string {
  const id = fpsIdFromNumber(fps);
  if (id !== "custom") return id;
  const rounded = Math.round(fps * 1000) / 1000;
  return String(rounded);
}

function rationalFor(fpsId: FpsId | "custom", ticksPerFrame: bigint): Rational {
  if (fpsId !== "custom") return FPS[fpsId];
  const nominal = nominalFromTimebase(ticksPerFrame);
  return { num: nominal, den: 1 };
}

export function describeSequence(raw: RawSequence): SequenceInfo {
  const timebaseTicks = parseTicks(raw.timebaseTicks);
  if (timebaseTicks <= 0n) throw new Error("Timebase da sequência inválida.");
  const fpsId = matchFps(timebaseTicks) ?? "custom";
  const nominalFps = nominalFromTimebase(timebaseTicks);
  return {
    name: raw.name,
    id: raw.id || raw.name,
    zeroPointTicks: parseTicks(raw.zeroPointTicks).toString(),
    timebaseTicks: timebaseTicks.toString(),
    playheadTicks: parseTicks(raw.playheadTicks || "0").toString(),
    ticksPerFrame: timebaseTicks.toString(),
    fpsId,
    fpsLabel: fpsId === "custom" ? nominalFps.toFixed(3) : fpsId,
    nominalFps,
    rational: rationalFor(fpsId, timebaseTicks),
    dropFrame: dropFrameFromDisplayFormat(raw.videoDisplayFormat, timebaseTicks),
  };
}

export function makeSequence(input: {
  name: string;
  id: string;
  fpsId: FpsId;
  zeroFrames?: number;
  playheadFrames?: number;
  dropFrame?: boolean;
}): SequenceInfo {
  const ticksPerFrame = ticksPerFrameFor(input.fpsId);
  const zeroFrames = input.zeroFrames ?? 0;
  const playheadFrames = input.playheadFrames ?? 0;
  return describeSequence({
    name: input.name,
    id: input.id,
    zeroPointTicks: (BigInt(zeroFrames) * ticksPerFrame).toString(),
    timebaseTicks: ticksPerFrame.toString(),
    playheadTicks: (BigInt(playheadFrames) * ticksPerFrame).toString(),
    videoDisplayFormat: input.dropFrame === false ? 103 : input.dropFrame === true ? 102 : null,
  });
}
