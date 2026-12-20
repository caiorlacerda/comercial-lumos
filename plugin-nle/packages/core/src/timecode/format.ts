export interface TimecodeParts {
  hours: number;
  minutes: number;
  seconds: number;
  frames: number;
}

function pad(value: number, width: number): string {
  const text = String(Math.floor(Math.abs(value)));
  if (text.length >= width) return text;
  return `${"0".repeat(width - text.length)}${text}`;
}

function nonDropParts(frames: number, nominal: number): TimecodeParts {
  const frame = frames % nominal;
  const totalSeconds = Math.floor(frames / nominal);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  return {
    frames: frame,
    seconds,
    minutes: totalMinutes % 60,
    hours: Math.floor(totalMinutes / 60),
  };
}

/**
 * Drop-frame SMPTE: 29.97 pula os números :00 e :01 no começo de cada
 * minuto, exceto a cada dez minutos. 59.94 pula quatro números (:00–:03).
 */
function dropFrameParts(frames: number, nominal: number): TimecodeParts {
  const drop = nominal === 60 ? 4 : 2;
  const framesPerMinute = nominal * 60;
  const framesPerMinuteDrop = framesPerMinute - drop;
  const framesPer10Min = framesPerMinute + framesPerMinuteDrop * 9;
  const framesPerHour = framesPer10Min * 6;
  const hours = Math.floor(frames / framesPerHour);
  let remainder = frames % framesPerHour;
  const tenMinutes = Math.floor(remainder / framesPer10Min);
  remainder %= framesPer10Min;

  if (remainder < framesPerMinute) {
    return {
      hours,
      minutes: tenMinutes * 10,
      seconds: Math.floor(remainder / nominal),
      frames: remainder % nominal,
    };
  }

  const adjusted = remainder - framesPerMinute;
  const minuteIndex = Math.floor(adjusted / framesPerMinuteDrop);
  const within = adjusted % framesPerMinuteDrop;
  const firstSecondRealFrames = nominal - drop;
  if (within < firstSecondRealFrames) {
    return {
      hours,
      minutes: tenMinutes * 10 + minuteIndex + 1,
      seconds: 0,
      frames: within + drop,
    };
  }
  const after = within - firstSecondRealFrames;
  return {
    hours,
    minutes: tenMinutes * 10 + minuteIndex + 1,
    seconds: 1 + Math.floor(after / nominal),
    frames: after % nominal,
  };
}

export function formatTimecode(frameCount: number, nominalFps: number, dropFrame: boolean): string {
  if (!Number.isFinite(frameCount) || !Number.isFinite(nominalFps) || nominalFps <= 0) {
    return dropFrame ? "00:00:00;00" : "00:00:00:00";
  }
  const sign = frameCount < 0 ? "-" : "";
  const frames = Math.floor(Math.abs(frameCount));
  const nominal = Math.max(1, Math.round(nominalFps));
  const useDrop = dropFrame && (nominal === 30 || nominal === 60);
  const frameWidth = Math.max(2, String(nominal - 1).length);
  const separator = useDrop ? ";" : ":";
  const clock = useDrop ? dropFrameParts(frames, nominal) : nonDropParts(frames, nominal);
  return `${sign}${pad(clock.hours, 2)}:${pad(clock.minutes, 2)}:${pad(clock.seconds, 2)}${separator}${pad(clock.frames, frameWidth)}`;
}
