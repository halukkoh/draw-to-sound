/**
 * Air-drum strike detector (spec 03 §Drums): no pinch needed. A strike fires on
 * the first frame the fingertip's downward speed crosses a threshold (earliest
 * possible moment, latency matters more than finding the exact impact), then
 * locks until the hand slows down or moves up again, so one swing = one hit.
 */

export interface AirDrumConfig {
  /** Downward speed that fires a strike, hand-scales per second. */
  triggerSpeed: number;
  /** Speed below which the detector re-arms. */
  rearmSpeed: number;
  /** Minimum time between two strikes of the same hand, ms. */
  minIntervalMs: number;
  /** Speed that maps to full velocity. */
  fullSpeed: number;
}

export const DEFAULT_AIR_DRUM: AirDrumConfig = { triggerSpeed: 5, rearmSpeed: 1.5, minIntervalMs: 90, fullSpeed: 16 };

export class AirDrumDetector {
  private armed = true;
  private lastHit = -Infinity;

  constructor(private cfg: AirDrumConfig = DEFAULT_AIR_DRUM) {}

  /**
   * @param vy downward speed (positive = down), hand-scales per second
   * @returns velocity 0..1 when a strike fires, otherwise null
   */
  update(vy: number, tMs: number): number | null {
    if (!this.armed) {
      if (vy < this.cfg.rearmSpeed) this.armed = true;
      return null;
    }
    if (vy >= this.cfg.triggerSpeed && tMs - this.lastHit >= this.cfg.minIntervalMs) {
      this.armed = false;
      this.lastHit = tMs;
      const v = (vy - this.cfg.triggerSpeed) / (this.cfg.fullSpeed - this.cfg.triggerSpeed);
      return Math.min(1, 0.35 + 0.65 * Math.max(0, v));
    }
    return null;
  }

  reset(): void {
    this.armed = true;
  }
}

export interface DrumPad {
  name: string;
  note: number;
}

/** 2 × 3 pad grid; top row toms + crash, bottom row kick / snare / hi-hat. */
export const DRUM_PADS: DrumPad[][] = [
  [
    { name: "Tom 1", note: 48 },
    { name: "Tom 2", note: 45 },
    { name: "Crash", note: 49 },
  ],
  [
    { name: "Kick", note: 36 },
    { name: "Snare", note: 38 },
    { name: "Hi-hat", note: 42 },
  ],
];
export const PAD_ROW_SPLIT = 0.5;

/** Pad under a screen point (x limited to the play area left of the menu zone). */
export function padAt(x: number, y: number, rightEdge = 0.9): { row: number; col: number; pad: DrumPad } {
  const col = Math.min(2, Math.max(0, Math.floor((x / rightEdge) * 3)));
  const row = y < PAD_ROW_SPLIT ? 0 : 1;
  return { row, col, pad: DRUM_PADS[row][col] };
}
