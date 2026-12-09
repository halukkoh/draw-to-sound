/**
 * Per-hand state machine (spec 03 §3.2).
 *
 *  ABSENT ─seen N frames─▶ TRACKING ─pinch closes─▶ ENGAGED
 *  ENGAGED ─pinch opens─▶ TRACKING
 *  ENGAGED ─hand lost─▶ GRACE ─returns, still pinched─▶ ENGAGED
 *  GRACE ─timeout─▶ ABSENT (natural release; caller must re-arm with a new pinch)
 */
export type HandPhase = "ABSENT" | "TRACKING" | "ENGAGED" | "GRACE";

export interface HandStateConfig {
  /** Pinch closes when normalised pinch distance drops below this. */
  pinchOn: number;
  /** Pinch opens when it rises above this (hysteresis: pinchOff > pinchOn). */
  pinchOff: number;
  /** Frames a condition must hold before switching (debounce). */
  minFrames: number;
  /** Frames a hand must be visible before it counts as tracked. */
  acquireFrames: number;
  /** How long a lost hand keeps sounding before release, ms. */
  graceMs: number;
}

export const DEFAULT_HAND_STATE: HandStateConfig = {
  pinchOn: 0.25,
  pinchOff: 0.4,
  minFrames: 2,
  acquireFrames: 3,
  graceMs: 250,
};

export type HandEvent = { type: "engage" } | { type: "release"; reason: "open" | "lost" };

export class HandStateMachine {
  phase: HandPhase = "ABSENT";
  private seenFrames = 0;
  private pendingFrames = 0;
  private lostAt = 0;

  constructor(private cfg: HandStateConfig = DEFAULT_HAND_STATE) {}

  setConfig(cfg: Partial<HandStateConfig>): void {
    this.cfg = { ...this.cfg, ...cfg };
  }

  /**
   * @param pinch normalised pinch distance, or null when the hand is not detected this frame
   * @param tMs frame timestamp
   */
  update(pinch: number | null, tMs: number): HandEvent | null {
    const c = this.cfg;
    if (pinch === null) {
      this.pendingFrames = 0;
      this.seenFrames = 0;
      switch (this.phase) {
        case "ENGAGED":
          this.phase = "GRACE";
          this.lostAt = tMs;
          return null;
        case "GRACE":
          if (tMs - this.lostAt >= c.graceMs) {
            this.phase = "ABSENT";
            return { type: "release", reason: "lost" };
          }
          return null;
        default:
          this.phase = "ABSENT";
          return null;
      }
    }

    switch (this.phase) {
      case "ABSENT":
        this.seenFrames++;
        if (this.seenFrames >= c.acquireFrames) this.phase = "TRACKING";
        return null;
      case "GRACE":
        if (pinch < c.pinchOff) {
          this.phase = "ENGAGED";
          return null;
        }
        this.phase = "TRACKING";
        return { type: "release", reason: "open" };
      case "TRACKING":
        this.pendingFrames = pinch < c.pinchOn ? this.pendingFrames + 1 : 0;
        if (this.pendingFrames >= c.minFrames) {
          this.pendingFrames = 0;
          this.phase = "ENGAGED";
          return { type: "engage" };
        }
        return null;
      case "ENGAGED":
        this.pendingFrames = pinch > c.pinchOff ? this.pendingFrames + 1 : 0;
        if (this.pendingFrames >= c.minFrames) {
          this.pendingFrames = 0;
          this.phase = "TRACKING";
          return { type: "release", reason: "open" };
        }
        return null;
    }
  }
}
