import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

export const TICKS_PER_SECOND = 254016000000;
const HOST_FILE = path.resolve(__dirname, "../host/index.jsx");

export interface FakeMarker {
  name: string;
  comments: string;
  start: { ticks: string; seconds: number };
  end: { ticks: string; seconds: number };
  color: number;
  setColorByIndex(index: number): void;
  getColorByIndex(): number;
}

function ticksOf(seconds: number): string {
  return String(Math.round(seconds * TICKS_PER_SECOND));
}

export function makeMarker(seconds: number, name = "", comments = "", color = 0): FakeMarker {
  const marker: FakeMarker = {
    name,
    comments,
    start: { ticks: ticksOf(seconds), seconds },
    end: { ticks: ticksOf(seconds), seconds },
    color,
    setColorByIndex(index) {
      marker.color = index;
    },
    getColorByIndex() {
      return marker.color;
    },
  };
  return marker;
}

/**
 * Coleção de marcadores no estilo do ExtendScript do Premiere: lista encadeada por
 * getFirstMarker/getNextMarker, `numMarkers`, createMarker(segundos) e deleteMarker(marcador).
 * `reuseSameTime` imita um Premiere que devolve o marcador existente quando já há um no mesmo instante.
 */
export class FakeMarkerCollection {
  list: FakeMarker[] = [];
  deleteFailures = new Set<FakeMarker>();

  constructor(private readonly reuseSameTime = false) {}

  get numMarkers(): number {
    return this.list.length;
  }

  getFirstMarker(): FakeMarker | null {
    return this.list[0] ?? null;
  }

  getNextMarker(marker: FakeMarker): FakeMarker | null {
    const index = this.list.indexOf(marker);
    return index >= 0 ? (this.list[index + 1] ?? null) : null;
  }

  createMarker(seconds: number): FakeMarker {
    if (this.reuseSameTime) {
      const found = this.list.find((marker) => marker.start.seconds === seconds);
      if (found) return found;
    }
    const marker = makeMarker(seconds);
    this.list.push(marker);
    this.list.sort((a, b) => a.start.seconds - b.start.seconds);
    return marker;
  }

  deleteMarker(marker: FakeMarker): void {
    if (this.deleteFailures.has(marker)) throw new Error("falha simulada");
    const index = this.list.indexOf(marker);
    if (index >= 0) this.list.splice(index, 1);
  }
}

export interface FakeSequence {
  name: string;
  sequenceID: string;
  timebase: string;
  /** No Premiere real é uma String de ticks (Sequence.zeroPoint); os testes também cobrem número e objeto Time. */
  zeroPoint: unknown;
  markers: FakeMarkerCollection;
  getPlayerPosition(): { ticks: string };
  setPlayerPosition(ticks: string): void;
  getSettings(): { videoDisplayFormat: number };
}

export function makeSequence(options: { reuseSameTime?: boolean; zeroPoint?: unknown } = {}): FakeSequence {
  let playhead = "0";
  return {
    name: "Comercial_v03",
    sequenceID: "seq-1",
    // 24 fps: 254016000000 / 24
    timebase: String(TICKS_PER_SECOND / 24),
    zeroPoint: "zeroPoint" in options ? options.zeroPoint : "0",
    markers: new FakeMarkerCollection(options.reuseSameTime ?? false),
    getPlayerPosition: () => ({ ticks: playhead }),
    setPlayerPosition(ticks) {
      playhead = String(ticks);
    },
    getSettings: () => ({ videoDisplayFormat: 100 }),
  };
}

export interface HostVm {
  sequence: FakeSequence | null;
  call(script: string): string;
  evalScript(script: string, callback: (result: string) => void): void;
}

/**
 * O que NÃO existe no ExtendScript do Premiere (ECMAScript 3). Apagado de dentro do contexto: passar `{ JSON: undefined }` ao
 * createContext não remove o JSON nativo do vm.
 */
export const ES3_REMOVALS =
  "JSON = undefined; Array.isArray = undefined; Object.keys = undefined; Object.values = undefined; Object.entries = undefined; " +
  "Object.assign = undefined; String.prototype.trim = undefined; Array.prototype.forEach = undefined; Array.prototype.map = undefined; " +
  "Array.prototype.filter = undefined; Array.prototype.includes = undefined; String.prototype.includes = undefined; " +
  "String.prototype.startsWith = undefined; String.prototype.endsWith = undefined;";

export interface LoadHostOptions {
  /** `true` (padrão): sandbox ES3 sem JSON e sem os métodos ES5+. `false` só para comparar com o Node puro. */
  es3?: boolean;
  /** Fonte alternativa do host (testes do próprio check). */
  source?: string;
}

/** Carrega `host/index.jsx` (ES3) num contexto isolado, com um `app` falso do Premiere. */
export function loadHost(sequence: FakeSequence | null, options: LoadHostOptions = {}): HostVm {
  const app = { project: { activeSequence: sequence } };
  const context = vm.createContext({ app });
  if (options.es3 !== false) {
    vm.runInContext(ES3_REMOVALS, context);
    if (vm.runInContext("typeof JSON", context) !== "undefined") throw new Error("o sandbox ES3 ainda tem JSON");
  }
  vm.runInContext(options.source ?? readFileSync(HOST_FILE, "utf8"), context, { filename: HOST_FILE });
  const call = (script: string): string => String(vm.runInContext(script, context));
  return {
    sequence,
    call,
    evalScript(script, callback) {
      try {
        callback(call(script));
      } catch {
        callback("EvalScript error.");
      }
    },
  };
}

export function parse<T = Record<string, unknown>>(raw: string): T {
  return JSON.parse(raw) as T;
}
