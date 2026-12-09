/**
 * Maps a vertical position to a scale-locked MIDI note with "magnet" hysteresis
 * so the note does not flicker at lane borders (spec 03 §4).
 */
export const SCALES = {
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
} as const;

export type ScaleName = keyof typeof SCALES;

export interface LaneConfig {
  rootMidi: number;
  scale: ScaleName;
  /** Number of lanes spread over the play area. */
  lanes: number;
  /** Top/bottom of the play area in normalised image y (0 = top). */
  top: number;
  bottom: number;
  /** Fraction of a lane you must enter before switching to it (0..0.5). */
  magnet: number;
}

export const DEFAULT_LANES: LaneConfig = {
  rootMidi: 60,
  scale: "majorPentatonic",
  lanes: 15,
  top: 0.12,
  bottom: 0.88,
  magnet: 0.3,
};

export function laneToMidi(lane: number, cfg: LaneConfig): number {
  const steps = SCALES[cfg.scale];
  const octave = Math.floor(lane / steps.length);
  return cfg.rootMidi + octave * 12 + steps[lane % steps.length];
}

export class PitchLanes {
  private current: number | null = null;
  constructor(public cfg: LaneConfig = DEFAULT_LANES) {}

  reset(): void {
    this.current = null;
  }

  /** Continuous lane coordinate: 0 at bottom edge, `lanes` at top edge. */
  laneCoord(y: number): number {
    const t = (this.cfg.bottom - y) / (this.cfg.bottom - this.cfg.top);
    return Math.min(Math.max(t, 0), 0.999999) * this.cfg.lanes;
  }

  /** Returns the current lane index, applying hysteresis against the previous one. */
  lane(y: number): number {
    const c = this.laneCoord(y);
    const raw = Math.floor(c);
    if (this.current === null || raw === this.current) {
      this.current = raw;
      return raw;
    }
    // Only switch once we are `magnet` deep into the neighbouring lane.
    const enteredDepth = raw > this.current ? c - raw : raw + 1 - c;
    if (Math.abs(raw - this.current) > 1 || enteredDepth >= this.cfg.magnet) this.current = raw;
    return this.current;
  }

  midi(y: number): number {
    return laneToMidi(this.lane(y), this.cfg);
  }
}
