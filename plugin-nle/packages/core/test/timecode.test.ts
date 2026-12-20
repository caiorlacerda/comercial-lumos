import { describe, expect, it } from "vitest";
import { formatTimecode } from "../src/timecode/format";
import {
  framesToMsFromTimebase,
  framesToSecondsFromTimebase,
  msToFramesFromTimebase,
  placeComment,
} from "../src/timecode/place";
import { makeSequence } from "../src/timecode/sequence";
import { FPS_IDS, PPRO_TICKS_PER_SECOND, ticksPerFrameFor, type FpsId } from "../src/timecode/ticks";

const EXPECTED_TICKS: Record<FpsId, bigint> = {
  "23.976": 10594584000n,
  "24": 10584000000n,
  "25": 10160640000n,
  "29.97": 8475667200n,
  "30": 8467200000n,
  "50": 5080320000n,
  "59.94": 4237833600n,
  "60": 4233600000n,
  "120": 2116800000n,
};

describe("ticks do Premiere", () => {
  it("usa 254016000000 ticks por segundo", () => {
    expect(PPRO_TICKS_PER_SECOND).toBe(254016000000n);
  });

  it("calcula o timebase exato de cada FPS", () => {
    for (const id of FPS_IDS) {
      expect(ticksPerFrameFor(id)).toBe(EXPECTED_TICKS[id]);
    }
  });

  it("reconverte quadro → ms → quadro em todos os FPS", () => {
    const frames = [0, 1, 2, 23, 24, 30, 120, 1000, 86400];
    for (const id of FPS_IDS) {
      const timebase = ticksPerFrameFor(id);
      for (const frame of frames) {
        const ms = framesToMsFromTimebase(frame, timebase);
        expect(msToFramesFromTimebase(ms, timebase), `${id} quadro ${frame}`).toBe(frame);
      }
    }
  });

  it("converte 1 segundo real para o quadro certo", () => {
    expect(msToFramesFromTimebase(1000, ticksPerFrameFor("23.976"))).toBe(24);
    expect(msToFramesFromTimebase(1001, ticksPerFrameFor("23.976"))).toBe(24);
    expect(msToFramesFromTimebase(1000, ticksPerFrameFor("24"))).toBe(24);
    expect(msToFramesFromTimebase(1000, ticksPerFrameFor("25"))).toBe(25);
    expect(msToFramesFromTimebase(1000, ticksPerFrameFor("29.97"))).toBe(30);
    expect(msToFramesFromTimebase(1000, ticksPerFrameFor("30"))).toBe(30);
    expect(msToFramesFromTimebase(1000, ticksPerFrameFor("120"))).toBe(120);
  });

  it("formata 24 fps em 00:00:00:00 e 01:00:00:00", () => {
    expect(formatTimecode(0, 24, false)).toBe("00:00:00:00");
    expect(formatTimecode(24, 24, false)).toBe("00:00:01:00");
    expect(formatTimecode(86400, 24, false)).toBe("01:00:00:00");
  });

  it("formata 120 fps com três dígitos de quadro", () => {
    expect(formatTimecode(0, 120, false)).toBe("00:00:00:000");
    expect(formatTimecode(120, 120, false)).toBe("00:00:01:000");
    expect(formatTimecode(121, 120, false)).toBe("00:00:01:001");
  });

  it("formata drop-frame de 29.97 e 59.94", () => {
    expect(formatTimecode(0, 30, true)).toBe("00:00:00;00");
    expect(formatTimecode(30, 30, true)).toBe("00:00:01;00");
    expect(formatTimecode(1799, 30, true)).toBe("00:00:59;29");
    expect(formatTimecode(1800, 30, true)).toBe("00:01:00;02");
    expect(formatTimecode(17982, 30, true)).toBe("00:10:00;00");
    expect(formatTimecode(107892, 30, true)).toBe("01:00:00;00");
    expect(formatTimecode(3600, 60, true)).toBe("00:01:00;04");
    const seen = new Set<string>();
    for (let frame = 0; frame < 4000; frame += 1) seen.add(formatTimecode(frame, 30, true));
    expect(seen.has("00:01:00;00")).toBe(false);
    expect(seen.has("00:01:00;01")).toBe(false);
    expect(seen.has("00:01:00;02")).toBe(true);
  });
});

describe("zeroPoint e deslocamento", () => {
  const fpsCases: FpsId[] = ["23.976", "24", "25", "29.97", "30", "120"];

  it("mantém o playhead no início da timeline e soma o TC inicial na leitura", () => {
    for (const id of fpsCases) {
      const nominal = id === "23.976" || id === "24" ? 24 : id === "25" ? 25 : id === "120" ? 120 : 30;
      const drop = id === "29.97";
      const zeroFrames = drop ? 107892 : nominal * 3600;
      const sequence = makeSequence({
        name: "seq",
        id: "seq",
        fpsId: id,
        zeroFrames,
        dropFrame: drop,
      });
      const atStart = placeComment({
        timecodeMs: 0,
        offsetMs: 0,
        zeroPointTicks: BigInt(sequence.zeroPointTicks),
        ticksPerFrame: BigInt(sequence.ticksPerFrame),
        nominalFps: sequence.nominalFps,
        dropFrame: sequence.dropFrame,
        mode: "media",
      });
      expect(atStart.ticks, id).toBe(0n);
      expect(atStart.displayTimecode, id).toBe(drop ? "01:00:00;00" : id === "120" ? "01:00:00:000" : "01:00:00:00");

      const fromZero = placeComment({
        timecodeMs: 0,
        offsetMs: 0,
        zeroPointTicks: 0n,
        ticksPerFrame: BigInt(sequence.ticksPerFrame),
        nominalFps: sequence.nominalFps,
        dropFrame: sequence.dropFrame,
        mode: "media",
      });
      expect(fromZero.displayTimecode, id).toBe(drop ? "00:00:00;00" : id === "120" ? "00:00:00:000" : "00:00:00:00");
    }
  });

  it("aplica deslocamento positivo e negativo e trava antes do quadro 0", () => {
    const timebase = ticksPerFrameFor("24");
    const plus = placeComment({
      timecodeMs: 0,
      offsetMs: framesToMsFromTimebase(2, timebase),
      zeroPointTicks: 0n,
      ticksPerFrame: timebase,
      nominalFps: 24,
      dropFrame: false,
      mode: "media",
    });
    expect(plus.frames).toBe(2);
    expect(plus.displayTimecode).toBe("00:00:00:02");
    expect(plus.ticks).toBe(2n * timebase);

    const minus = placeComment({
      timecodeMs: framesToMsFromTimebase(10, timebase),
      offsetMs: framesToMsFromTimebase(-4, timebase),
      zeroPointTicks: 0n,
      ticksPerFrame: timebase,
      nominalFps: 24,
      dropFrame: false,
      mode: "media",
    });
    expect(minus.frames).toBe(6);
    expect(minus.clamped).toBe(false);

    const clamped = placeComment({
      timecodeMs: 0,
      offsetMs: framesToMsFromTimebase(-3, timebase),
      zeroPointTicks: 86400n * timebase,
      ticksPerFrame: timebase,
      nominalFps: 24,
      dropFrame: false,
      mode: "media",
    });
    expect(clamped.frames).toBe(0);
    expect(clamped.ticks).toBe(0n);
    expect(clamped.clamped).toBe(true);
    expect(clamped.displayTimecode).toBe("01:00:00:00");
  });

  it("no TC absoluto desconta o zeroPoint de 01:00:00:00 e de 00:00:00:00", () => {
    const timebase = ticksPerFrameFor("24");
    const hourFrames = 86400;
    const hourMs = framesToMsFromTimebase(hourFrames + 24, timebase);
    const withHour = placeComment({
      timecodeMs: hourMs,
      offsetMs: 0,
      zeroPointTicks: BigInt(hourFrames) * timebase,
      ticksPerFrame: timebase,
      nominalFps: 24,
      dropFrame: false,
      mode: "absolute",
    });
    expect(withHour.frames).toBe(24);
    expect(withHour.displayTimecode).toBe("01:00:01:00");
    expect(withHour.seconds).toBeCloseTo(1, 6);

    const fromMidnight = placeComment({
      timecodeMs: framesToMsFromTimebase(hourFrames, timebase),
      offsetMs: 0,
      zeroPointTicks: 0n,
      ticksPerFrame: timebase,
      nominalFps: 24,
      dropFrame: false,
      mode: "absolute",
    });
    expect(fromMidnight.frames).toBe(hourFrames);
    expect(fromMidnight.displayTimecode).toBe("01:00:00:00");
    expect(fromMidnight.ticks).toBe(BigInt(hourFrames) * timebase);
  });

  it("mostra o mesmo instante de mídia em TCs diferentes quando o zeroPoint muda", () => {
    const timebase = ticksPerFrameFor("25");
    const second = placeComment({
      timecodeMs: 1000,
      offsetMs: framesToMsFromTimebase(-5, timebase),
      zeroPointTicks: 0n,
      ticksPerFrame: timebase,
      nominalFps: 25,
      dropFrame: false,
      mode: "media",
    });
    expect(second.frames).toBe(20);
    const displayed = placeComment({
      timecodeMs: 1000,
      offsetMs: framesToMsFromTimebase(-5, timebase),
      zeroPointTicks: 25n * 3600n * timebase,
      ticksPerFrame: timebase,
      nominalFps: 25,
      dropFrame: false,
      mode: "media",
    });
    expect(displayed.ticks).toBe(second.ticks);
    expect(displayed.displayTimecode).toBe("01:00:00:20");
    expect(framesToSecondsFromTimebase(displayed.frames, timebase)).toBeCloseTo(0.8, 6);
  });
});
