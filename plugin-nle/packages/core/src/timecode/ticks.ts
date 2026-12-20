/**
 * Premiere guarda tempo em ticks inteiros.
 * 1 segundo de timeline = 254_016_000_000 ticks, em qualquer FPS.
 */
export const PPRO_TICKS_PER_SECOND = 254016000000n;

export interface Rational {
  readonly num: number;
  readonly den: number;
}

export const FPS = {
  "23.976": { num: 24000, den: 1001 },
  "24": { num: 24, den: 1 },
  "25": { num: 25, den: 1 },
  "29.97": { num: 30000, den: 1001 },
  "30": { num: 30, den: 1 },
  "50": { num: 50, den: 1 },
  "59.94": { num: 60000, den: 1001 },
  "60": { num: 60, den: 1 },
  "120": { num: 120, den: 1 },
} as const satisfies Record<string, Rational>;

export type FpsId = keyof typeof FPS;

export const FPS_IDS = Object.keys(FPS) as FpsId[];

const FPS_MATCH_ORDER: readonly FpsId[] = [
  "23.976",
  "29.97",
  "59.94",
  "24",
  "25",
  "30",
  "50",
  "60",
  "120",
];

export function ticksPerFrameFor(id: FpsId): bigint {
  const rate = FPS[id];
  return (PPRO_TICKS_PER_SECOND * BigInt(rate.den)) / BigInt(rate.num);
}

export function matchFps(timebaseTicks: bigint): FpsId | null {
  for (const id of FPS_MATCH_ORDER) {
    if (ticksPerFrameFor(id) === timebaseTicks) return id;
  }
  return null;
}

export function nominalFromTimebase(ticksPerFrame: bigint): number {
  if (ticksPerFrame <= 0n) return 1;
  const fps = Number(PPRO_TICKS_PER_SECOND) / Number(ticksPerFrame);
  return Math.max(1, Math.round(fps));
}

export function defaultDropFrame(ticksPerFrame: bigint): boolean {
  const matched = matchFps(ticksPerFrame);
  return matched === "29.97" || matched === "59.94";
}

export function parseTicks(value: string): bigint {
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`Ticks inválidos: ${value}`);
  }
  return BigInt(trimmed);
}

export function divRound(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new Error("Divisão por zero.");
  const negative = (numerator < 0n) !== (denominator < 0n);
  const absoluteNumerator = numerator < 0n ? -numerator : numerator;
  const absoluteDenominator = denominator < 0n ? -denominator : denominator;
  const rounded = (absoluteNumerator + absoluteDenominator / 2n) / absoluteDenominator;
  return negative ? -rounded : rounded;
}

export function framesToTicks(frames: number, ticksPerFrame: bigint): bigint {
  return BigInt(Math.round(frames)) * ticksPerFrame;
}
