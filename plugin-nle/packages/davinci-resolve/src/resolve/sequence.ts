import { describeSequence, type SequenceInfo } from "@lulu/core";
import { parseFrameRate, parseTimecode, ticksPerFrameForFps } from "./timecode";

/** O que o painel lê da timeline atual do Resolve, ainda sem interpretar. */
export interface TimelineReading {
  name: string;
  id: string;
  /** Timeline.GetSetting("timelineFrameRate"); vazio quando a timeline não informa. */
  frameRate: unknown;
  /** Project.GetSetting("timelineFrameRate"), usado só se a timeline não informar. */
  projectFrameRate: unknown;
  startTimecode: string | null;
  startFrame: number | null;
  currentTimecode: string | null;
}

/**
 * Timeline do Resolve → SequenceInfo do núcleo.
 *
 * zeroPoint = TC inicial da timeline em quadros ABSOLUTOS (01:00:00:00 a 24 fps = 86400 quadros); o playhead é
 * relativo ao início (0 = primeiro quadro da timeline), como no Premiere.
 */
export function describeResolveTimeline(reading: TimelineReading): SequenceInfo {
  const rate = parseFrameRate(reading.frameRate) ?? parseFrameRate(reading.projectFrameRate);
  if (!rate) throw new Error("Não consegui ler o FPS da timeline do DaVinci Resolve.");
  const ticksPerFrame = ticksPerFrameForFps(rate.fps);
  const nominal = Math.max(1, Math.round(rate.fps));

  const start = reading.startTimecode ? parseTimecode(reading.startTimecode, nominal, rate.dropFrame) : null;
  const dropFrame = rate.dropFrame || Boolean(start?.dropMarker);
  const startFrames =
    start?.frames ?? (typeof reading.startFrame === "number" && Number.isFinite(reading.startFrame) ? Math.max(0, Math.round(reading.startFrame)) : 0);

  const current = reading.currentTimecode ? parseTimecode(reading.currentTimecode, nominal, dropFrame) : null;
  const playheadFrames = current ? Math.max(0, current.frames - startFrames) : 0;

  return describeSequence({
    name: reading.name,
    id: reading.id || reading.name,
    zeroPointTicks: (BigInt(startFrames) * ticksPerFrame).toString(),
    timebaseTicks: ticksPerFrame.toString(),
    playheadTicks: (BigInt(playheadFrames) * ticksPerFrame).toString(),
    // 102 = drop frame, 103 = non-drop (mesma convenção do Premiere): o Resolve diz explicitamente, nada de adivinhar pelo FPS.
    videoDisplayFormat: dropFrame ? 102 : 103,
  });
}
