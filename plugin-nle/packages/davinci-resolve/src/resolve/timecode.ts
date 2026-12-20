import { fpsIdFromNumber, ticksPerFrameFor, PPRO_TICKS_PER_SECOND } from "@lulu/core";

export interface FrameRate {
  fps: number;
  dropFrame: boolean;
}

/**
 * timelineFrameRate do Resolve: número ou texto ("24", "23.976", "29.97", "29.97 DF", "59.94 DF").
 * "DF" no fim (qualquer caixa, com ou sem espaço) = drop frame.
 */
export function parseFrameRate(value: unknown): FrameRate | null {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? { fps: value, dropFrame: false } : null;
  if (typeof value !== "string") return null;
  const raw = value.trim();
  const dropFrame = /df$/i.test(raw);
  const numeric = Number(raw.replace(/\s*df$/i, "").trim().replace(",", "."));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return { fps: numeric, dropFrame };
}

/** Ticks de 1 quadro (relógio do Premiere, que o núcleo usa): FPS conhecidos exatos, os outros arredondados. */
export function ticksPerFrameForFps(fps: number): bigint {
  const id = fpsIdFromNumber(fps);
  if (id !== "custom") return ticksPerFrameFor(id);
  return BigInt(Math.round(Number(PPRO_TICKS_PER_SECOND) / fps));
}

const TIMECODE = /^(\d{1,3}):(\d{2}):(\d{2})([:;])(\d{2,3})$/;

export interface ParsedTimecode {
  frames: number;
  /** O texto usava ";" antes dos quadros. */
  dropMarker: boolean;
}

/**
 * "HH:MM:SS:FF" ou "HH:MM:SS;FF" → número absoluto de quadros (contando como o relógio do editor: em drop frame
 * os números :00 e :01 de cada minuto, menos de dez em dez, não existem). Inverso de formatTimecode do núcleo.
 */
export function parseTimecode(text: string, nominalFps: number, dropFrame: boolean): ParsedTimecode | null {
  const match = TIMECODE.exec(text.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const dropMarker = match[4] === ";";
  const frames = Number(match[5]);
  const nominal = Math.max(1, Math.round(nominalFps));
  if (minutes > 59 || seconds > 59 || frames >= nominal) return null;
  const useDrop = (dropFrame || dropMarker) && (nominal === 30 || nominal === 60);
  let total = (hours * 3600 + minutes * 60 + seconds) * nominal + frames;
  if (useDrop) {
    const drop = nominal === 60 ? 4 : 2;
    const totalMinutes = hours * 60 + minutes;
    total -= drop * (totalMinutes - Math.floor(totalMinutes / 10));
  }
  return { frames: total, dropMarker };
}
