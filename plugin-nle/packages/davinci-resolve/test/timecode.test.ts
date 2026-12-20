import { describe, expect, it } from "vitest";
import { describeSequence, formatTimecode, formatPlayhead, formatZeroPoint } from "@lulu/core";
import { parseFrameRate, parseTimecode, ticksPerFrameForFps } from "../src/resolve/timecode";
import { describeResolveTimeline } from "../src/resolve/sequence";

const reading = (over: Partial<Parameters<typeof describeResolveTimeline>[0]> = {}) => ({
  name: "T",
  id: "t1",
  frameRate: "24",
  projectFrameRate: null,
  startTimecode: "01:00:00:00",
  startFrame: null,
  currentTimecode: "01:00:00:00",
  ...over,
});

describe("FPS do Resolve", () => {
  it("aceita número e texto, com DF em qualquer caixa", () => {
    expect(parseFrameRate("24")).toEqual({ fps: 24, dropFrame: false });
    expect(parseFrameRate(25)).toEqual({ fps: 25, dropFrame: false });
    expect(parseFrameRate("23.976")).toEqual({ fps: 23.976, dropFrame: false });
    expect(parseFrameRate("29.97")).toEqual({ fps: 29.97, dropFrame: false });
    expect(parseFrameRate("29.97 DF")).toEqual({ fps: 29.97, dropFrame: true });
    expect(parseFrameRate(" 59.94 df ")).toEqual({ fps: 59.94, dropFrame: true });
    expect(parseFrameRate("59.94DF")).toEqual({ fps: 59.94, dropFrame: true });
    expect(parseFrameRate("")).toBeNull();
    expect(parseFrameRate(null)).toBeNull();
    expect(parseFrameRate("abc")).toBeNull();
    expect(parseFrameRate(0)).toBeNull();
  });

  it("ticks por quadro: FPS conhecidos exatos, os outros arredondados", () => {
    expect(ticksPerFrameForFps(24)).toBe(10584000000n);
    expect(ticksPerFrameForFps(23.976)).toBe(10594584000n);
    expect(ticksPerFrameForFps(29.97)).toBe(8475667200n);
    expect(ticksPerFrameForFps(48)).toBe(5292000000n);
  });
});

describe("timecode do Resolve", () => {
  it("lê HH:MM:SS:FF e HH:MM:SS;FF em quadros absolutos", () => {
    expect(parseTimecode("00:00:00:00", 24, false)?.frames).toBe(0);
    expect(parseTimecode("01:00:00:00", 24, false)?.frames).toBe(86400);
    expect(parseTimecode("00:00:01:12", 24, false)?.frames).toBe(36);
    expect(parseTimecode("01:00:00;00", 30, true)?.frames).toBe(107892);
    expect(parseTimecode("00:01:00;02", 30, true)?.frames).toBe(1800);
    expect(parseTimecode("00:10:00;00", 30, true)?.frames).toBe(17982);
    expect(parseTimecode("00:00:00;00", 60, true)?.frames).toBe(0);
    expect(parseTimecode("lixo", 24, false)).toBeNull();
    expect(parseTimecode("00:00:00:30", 24, false)).toBeNull();
  });

  it("ida e volta com o formatador do núcleo, inclusive drop frame 29.97 e 59.94", () => {
    for (const [nominal, drop] of [[24, false], [25, false], [30, false], [30, true], [60, true]] as const) {
      for (let frames = 0; frames < 400000; frames += 997) {
        const text = formatTimecode(frames, nominal, drop);
        expect(parseTimecode(text, nominal, drop)?.frames).toBe(frames);
      }
      for (const frames of [1799, 1800, 1801, 17981, 17982, 17983, 107891, 107892, 107893]) {
        expect(parseTimecode(formatTimecode(frames, nominal, drop), nominal, drop)?.frames).toBe(frames);
      }
    }
  });
});

describe("timeline do Resolve → SequenceInfo", () => {
  it("24 fps com TC inicial 01:00:00:00 e 00:00:00:00", () => {
    const a = describeResolveTimeline(reading());
    expect(a.fpsLabel).toBe("24");
    expect(a.dropFrame).toBe(false);
    expect(a.zeroPointTicks).toBe((86400n * 10584000000n).toString());
    expect(formatZeroPoint(a)).toBe("01:00:00:00");
    expect(a.playheadTicks).toBe("0");

    const b = describeResolveTimeline(reading({ startTimecode: "00:00:00:00", currentTimecode: "00:00:10:12" }));
    expect(b.zeroPointTicks).toBe("0");
    expect(formatPlayhead(b)).toBe("00:00:10:12");
  });

  it("23.976, 25 e 29.97 sem drop", () => {
    const a = describeResolveTimeline(reading({ frameRate: "23.976" }));
    expect(a.fpsId).toBe("23.976");
    expect(a.dropFrame).toBe(false);
    expect(formatZeroPoint(a)).toBe("01:00:00:00");
    expect(describeResolveTimeline(reading({ frameRate: 25 })).fpsId).toBe("25");
    const c = describeResolveTimeline(reading({ frameRate: "29.97" }));
    expect(c.fpsId).toBe("29.97");
    expect(c.dropFrame).toBe(false);
  });

  it("29.97 DF e 59.94 DF usam ';' e contam o drop frame", () => {
    const a = describeResolveTimeline(reading({ frameRate: "29.97 DF", startTimecode: "01:00:00;00", currentTimecode: "01:00:01;00" }));
    expect(a.dropFrame).toBe(true);
    expect(a.fpsLabel).toBe("29.97");
    expect(formatZeroPoint(a)).toBe("01:00:00;00");
    expect(formatPlayhead(a)).toBe("01:00:01;00");
    expect(BigInt(a.playheadTicks) / BigInt(a.ticksPerFrame)).toBe(30n);

    const b = describeResolveTimeline(reading({ frameRate: "59.94 DF", startTimecode: "01:00:00;00", currentTimecode: "01:00:00;10" }));
    expect(b.dropFrame).toBe(true);
    expect(b.fpsId).toBe("59.94");
    expect(formatPlayhead(b)).toBe("01:00:00;10");
  });

  it("usa o FPS do projeto se a timeline não informar, e GetStartFrame se o TC inicial falhar", () => {
    const a = describeResolveTimeline(reading({ frameRate: "", projectFrameRate: "25", startTimecode: null, startFrame: 90000 }));
    expect(a.fpsId).toBe("25");
    expect(formatZeroPoint(a)).toBe("01:00:00:00");
    expect(() => describeResolveTimeline(reading({ frameRate: null, projectFrameRate: null }))).toThrow();
  });

  it("playhead ilegível (Media/Fusion) vira 0 e nunca fica antes do início", () => {
    expect(describeResolveTimeline(reading({ currentTimecode: null })).playheadTicks).toBe("0");
    expect(describeResolveTimeline(reading({ currentTimecode: "00:59:59:00" })).playheadTicks).toBe("0");
  });

  it("combina com describeSequence do núcleo", () => {
    const a = describeResolveTimeline(reading());
    const b = describeSequence({ name: "T", id: "t1", zeroPointTicks: a.zeroPointTicks, timebaseTicks: a.timebaseTicks, playheadTicks: "0", videoDisplayFormat: 103 });
    expect(b).toEqual(a);
  });
});
