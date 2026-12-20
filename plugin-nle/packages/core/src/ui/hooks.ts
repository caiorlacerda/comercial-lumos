import { useEffect, useState } from "react";
import type { NleBridge } from "../bridge/types";
import type { SequenceInfo } from "../timecode/sequence";

export function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

export function useActiveSequence(bridge: NleBridge): SequenceInfo | null {
  const [sequence, setSequence] = useState<SequenceInfo | null>(null);
  useEffect(() => {
    let alive = true;
    const onChange = (next: SequenceInfo | null) => {
      if (alive) setSequence(next);
    };
    const stop = bridge.onSequenceChange?.(onChange);
    if (!stop) {
      void bridge.getActiveSequence().then(
        (next) => {
          if (alive) setSequence(next);
        },
        () => {
          if (alive) setSequence(null);
        },
      );
    }
    return () => {
      alive = false;
      stop?.();
    };
  }, [bridge]);
  return sequence;
}
