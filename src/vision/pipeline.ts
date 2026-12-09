/**
 * Gesture pipeline shared by the worker and the main-thread fallback:
 * landmarks → One Euro filter → features → state machine → control events.
 * Pure TypeScript (no MediaPipe import) so it can be unit-tested with recorded landmarks.
 */
import { OneEuroPoint, OneEuroFilter, DEFAULT_ONE_EURO, type OneEuroParams } from "./oneEuro";
import { computeHandFeatures, type Pt } from "./handFeatures";
import { HandStateMachine, DEFAULT_HAND_STATE, type HandPhase, type HandStateConfig } from "./handState";
import { PitchLanes, DEFAULT_LANES, type LaneConfig } from "./pitchLanes";
import { EV } from "../audio/controlEvents";
import { AirDrumDetector, padAt } from "./airDrum";

export interface HandInput {
  /** 21 normalised landmarks (x,y in 0..1, image space, already mirrored for display). */
  landmarks: Pt[];
  /** "Left" | "Right" from the user's perspective. */
  handedness: string;
  score: number;
}

export interface HandView {
  id: number;
  handedness: string;
  phase: HandPhase;
  tip: Pt;
  pinch: number;
  speed: number;
  midi: number | null;
  /** True while a pinch that started in the menu zone is held: it plays nothing (menu gesture). */
  silent: boolean;
  /** Drum mode: the pad struck on this frame, if any. */
  hit: { row: number; col: number } | null;
  landmarks: Pt[];
}

export interface PipelineConfig {
  oneEuro: OneEuroParams;
  hand: HandStateConfig;
  lanes: LaneConfig;
  /** Velocity: hand-scales per second that map to full velocity. */
  fullVelocitySpeed: number;
  /** Constant-velocity extrapolation of the fingertip, ms (latency compensation). */
  predictMs: number;
  /** restrike: a lane change re-strikes the note (piano); glide: it sends EV.PITCH (synths). */
  pitchMode: "restrike" | "glide";
  /** Pinches that start at x > menuZoneX (right screen edge) are reserved for the radial menu. */
  menuZoneX: number;
  /** notes: pinch plays scale lanes; drums: downward strikes hit pads (no pinch needed). */
  mode: "notes" | "drums";
}

export const DEFAULT_PIPELINE: PipelineConfig = {
  oneEuro: DEFAULT_ONE_EURO,
  hand: DEFAULT_HAND_STATE,
  lanes: DEFAULT_LANES,
  fullVelocitySpeed: 8,
  predictMs: 30,
  pitchMode: "restrike",
  menuZoneX: 0.9,
  mode: "notes",
};

export type ControlEvent = [type: number, id: number, a: number, b: number];

interface HandSlot {
  tip: OneEuroPoint;
  pinch: OneEuroFilter;
  state: HandStateMachine;
  lanes: PitchLanes;
  midi: number | null;
  silent: boolean;
  drum: AirDrumDetector;
  /** Raw fingertip y and its lightly smoothed speed for strike detection (the One Euro
   *  derivative is filtered at 1 Hz, far too slow for a drum hit). */
  rawY: number;
  rawT: number;
  vyFast: number;
  lastSeen: number;
  lastTip: Pt;
  handedness: string;
}

/** Hands are keyed by handedness label (2 slots). Phase 3 adds position-continuity ID tracking. */
export class GesturePipeline {
  private slots = new Map<string, HandSlot>();
  private nextId = 0;
  private ids = new Map<string, number>();

  constructor(private cfg: PipelineConfig = DEFAULT_PIPELINE) {}

  /** Applies lab/calibration settings on top of the current config. */
  applySettings(s: import("./messages").PipelineSettings): void {
    const hand = { ...this.cfg.hand };
    if (s.pinchOn !== undefined) hand.pinchOn = s.pinchOn;
    if (s.pinchOff !== undefined) hand.pinchOff = s.pinchOff;
    const lanes = { ...this.cfg.lanes };
    if (s.lanesTop !== undefined) lanes.top = s.lanesTop;
    if (s.lanesBottom !== undefined) lanes.bottom = s.lanesBottom;
    this.configure({
      hand,
      lanes,
      ...(s.predictMs !== undefined ? { predictMs: s.predictMs } : {}),
      ...(s.pitchMode !== undefined ? { pitchMode: s.pitchMode } : {}),
      ...(s.mode !== undefined ? { mode: s.mode } : {}),
    });
  }

  get config(): PipelineConfig {
    return this.cfg;
  }

  configure(cfg: Partial<PipelineConfig>): void {
    this.cfg = { ...this.cfg, ...cfg };
    for (const s of this.slots.values()) {
      s.state.setConfig(this.cfg.hand);
      s.lanes.cfg = this.cfg.lanes;
    }
  }

  private slot(label: string): HandSlot {
    let s = this.slots.get(label);
    if (!s) {
      s = {
        tip: new OneEuroPoint(this.cfg.oneEuro),
        pinch: new OneEuroFilter({ ...this.cfg.oneEuro, minCutoff: 3 }),
        state: new HandStateMachine(this.cfg.hand),
        lanes: new PitchLanes(this.cfg.lanes),
        midi: null,
        silent: false,
        drum: new AirDrumDetector(),
        rawY: NaN,
        rawT: 0,
        vyFast: 0,
        lastSeen: 0,
        lastTip: { x: 0.5, y: 0.5 },
        handedness: label,
      };
      this.slots.set(label, s);
      this.ids.set(label, this.nextId++);
    }
    return s;
  }

  /** Processes one camera frame. Returns control events for the audio engine and a view model for rendering. */
  process(hands: HandInput[], tMs: number): { events: ControlEvent[]; views: HandView[] } {
    const events: ControlEvent[] = [];
    const views: HandView[] = [];
    const tSec = tMs / 1000;
    const seen = new Set<string>();

    for (const h of hands) {
      const label = seen.has(h.handedness) ? `${h.handedness}#2` : h.handedness;
      seen.add(label);
      const s = this.slot(label);
      const id = this.ids.get(label)!;
      const f = computeHandFeatures(h.landmarks);
      const tip = s.tip.filter(f.indexTip, tSec);
      const vel = s.tip.velocity();
      const pinch = s.pinch.filter(f.pinch, tSec);
      const speed = Math.hypot(vel.x, vel.y) / f.handScale;
      const pt = Math.min(this.cfg.predictMs, 50) / 1000;
      const predicted = { x: tip.x + vel.x * pt, y: tip.y + vel.y * pt };
      s.lastSeen = tMs;
      s.lastTip = predicted;

      const ev = s.state.update(pinch, tMs);
      let hit: HandView["hit"] = null;
      if (this.cfg.mode === "drums") {
        // Pinch only matters for the menu; strikes come from downward speed.
        if (ev?.type === "engage" && predicted.x > this.cfg.menuZoneX) s.silent = true;
        else if (ev?.type === "release") s.silent = false;
        const dtRaw = (tMs - s.rawT) / 1000;
        if (Number.isFinite(s.rawY) && dtRaw > 0 && dtRaw < 0.2) {
          const vy = (f.indexTip.y - s.rawY) / dtRaw / f.handScale;
          s.vyFast = s.vyFast * 0.35 + vy * 0.65;
        } else s.vyFast = 0;
        s.rawY = f.indexTip.y;
        s.rawT = tMs;
        const v = s.drum.update(s.vyFast, tMs);
        if (v !== null && !s.silent && predicted.x <= this.cfg.menuZoneX) {
          const p = padAt(predicted.x, predicted.y, this.cfg.menuZoneX);
          events.push([EV.NOTE_ON, id, p.pad.note, v]);
          hit = { row: p.row, col: p.col };
        }
      } else if (ev?.type === "engage" && predicted.x > this.cfg.menuZoneX) {
        s.silent = true; // menu gesture: no note for this whole pinch
      } else if (ev?.type === "release" && s.silent) {
        s.silent = false;
      } else if (s.silent) {
        // still holding the menu pinch
      } else if (ev?.type === "engage") {
        s.lanes.reset();
        s.midi = s.lanes.midi(predicted.y);
        const velocity = Math.min(1, 0.25 + speed / this.cfg.fullVelocitySpeed);
        events.push([EV.NOTE_ON, id, s.midi, velocity]);
      } else if (ev?.type === "release") {
        events.push([EV.NOTE_OFF, id, 0, 0]);
        s.midi = null;
      } else if (s.state.phase === "ENGAGED") {
        const m = s.lanes.midi(predicted.y);
        if (m !== s.midi) {
          if (this.cfg.pitchMode === "glide") {
            events.push([EV.PITCH, id, m, 0]);
          } else {
            // Scale-locked re-strike (piano-like).
            events.push([EV.NOTE_OFF, id, 0, 0]);
            events.push([EV.NOTE_ON, id, m, Math.min(1, 0.35 + speed / this.cfg.fullVelocitySpeed)]);
          }
          s.midi = m;
        }
      }
      views.push({ id, handedness: label, phase: s.state.phase, tip: predicted, pinch, speed, midi: s.midi, silent: s.silent, hit, landmarks: h.landmarks });
    }

    // Hands not seen this frame advance their state machines with `null` (grace / release).
    for (const [label, s] of this.slots) {
      if (seen.has(label)) continue;
      const ev = s.state.update(null, tMs);
      if (ev?.type === "release") {
        if (!s.silent && this.cfg.mode === "notes") events.push([EV.NOTE_OFF, this.ids.get(label)!, 0, 0]);
        s.silent = false;
        s.midi = null;
      }
      if (ev === null && s.state.phase === "ABSENT") {
        s.drum.reset();
        s.rawY = NaN;
        s.tip.reset();
        s.pinch.reset();
      }
      if (s.state.phase === "GRACE") {
        views.push({ id: this.ids.get(label)!, handedness: label, phase: "GRACE", tip: s.lastTip, pinch: 0, speed: 0, midi: s.midi, silent: s.silent, hit: null, landmarks: [] });
      }
    }
    return { events, views };
  }
}
