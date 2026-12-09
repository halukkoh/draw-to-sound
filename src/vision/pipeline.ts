/**
 * Gesture pipeline shared by the worker and the main-thread fallback:
 * landmarks → One Euro filter → features → state machine → control events.
 * Pure TypeScript (no MediaPipe import) so it can be unit-tested with recorded landmarks.
 */
import { OneEuroPoint, OneEuroFilter, DEFAULT_ONE_EURO, type OneEuroParams } from "./oneEuro";
import { computeHandFeatures, type Pt } from "./handFeatures";
import { HandStateMachine, DEFAULT_HAND_STATE, type HandPhase, type HandStateConfig } from "./handState";
import { PitchLanes, DEFAULT_LANES, type LaneConfig } from "./pitchLanes";
import { EV, GESTURE_FIST, GESTURE_WAVE, JAM_LANES } from "../audio/controlEvents";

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
  /** Jam mode: hand is a fist (loop capture gesture). */
  fist: boolean;
  /** Jam mode: a wave (undo) was recognised this frame. */
  waved: boolean;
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
  /** notes: lanes are scale notes; groove: lanes are drum-groove intensity levels (NOTE_ON/PITCH carry the level). */
  mode: "notes" | "groove" | "jam";
  /** Jam mode gesture thresholds (finger curl, see HandFeatures.curl). */
  fistCurl: number;
  openCurl: number;
  fistHoldMs: number;
  /** Wave: palm x swing (normalised width) per direction change, changes needed, window. */
  waveAmp: number;
  waveTurns: number;
  waveWindowMs: number;
}

export { JAM_LANES };

/** Number of groove intensity levels (bands on screen in groove mode). */
export const GROOVE_LEVELS = 6;

export const DEFAULT_PIPELINE: PipelineConfig = {
  oneEuro: DEFAULT_ONE_EURO,
  hand: DEFAULT_HAND_STATE,
  lanes: DEFAULT_LANES,
  fullVelocitySpeed: 8,
  predictMs: 30,
  pitchMode: "restrike",
  menuZoneX: 0.9,
  mode: "notes",
  fistCurl: 0.85,
  openCurl: 1.1,
  fistHoldMs: 180,
  waveAmp: 0.05,
  waveTurns: 3,
  waveWindowMs: 1400,
};

export type ControlEvent = [type: number, id: number, a: number, b: number];

interface HandSlot {
  tip: OneEuroPoint;
  pinch: OneEuroFilter;
  state: HandStateMachine;
  lanes: PitchLanes;
  levels: PitchLanes;
  jamLanes: PitchLanes;
  midi: number | null;
  fistSince: number | null;
  fist: boolean;
  waveDir: number;
  waveExtreme: number;
  waveTurnsAt: number[];
  waveCooldownUntil: number;
  silent: boolean;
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
      s.levels.cfg = { ...this.cfg.lanes, lanes: GROOVE_LEVELS };
      s.jamLanes.cfg = { ...this.cfg.lanes, lanes: JAM_LANES };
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
        levels: new PitchLanes({ ...this.cfg.lanes, lanes: GROOVE_LEVELS }),
        jamLanes: new PitchLanes({ ...this.cfg.lanes, lanes: JAM_LANES }),
        midi: null,
        fistSince: null,
        fist: false,
        waveDir: 0,
        waveExtreme: NaN,
        waveTurnsAt: [],
        waveCooldownUntil: 0,
        silent: false,
        lastSeen: 0,
        lastTip: { x: 0.5, y: 0.5 },
        handedness: label,
      };
      this.slots.set(label, s);
      this.ids.set(label, this.nextId++);
    }
    return s;
  }

  /** MIDI note (notes mode) or groove level 0..GROOVE_LEVELS-1 (groove mode) under the fingertip. */
  private pitchAt(s: HandSlot, y: number): number {
    if (this.cfg.mode === "jam") return s.jamLanes.lane(y);
    return this.cfg.mode === "groove" ? s.levels.lane(y) : s.lanes.midi(y);
  }

  /**
   * Jam gestures. Fist (all four fingers curled, held briefly) → GESTURE_FIST once per fist;
   * it also silences the hand until it opens. Open palm swung left-right → GESTURE_WAVE.
   */
  private gestures(s: HandSlot, id: number, curl: number, palmX: number, tMs: number, events: ControlEvent[]): boolean {
    const c = this.cfg;
    let waved = false;
    if (curl < c.fistCurl) {
      s.fistSince ??= tMs;
      if (!s.fist && tMs - s.fistSince >= c.fistHoldMs) {
        s.fist = true;
        events.push([EV.GESTURE, id, GESTURE_FIST, 0]);
        if (s.midi !== null) events.push([EV.NOTE_OFF, id, 0, 0]);
        s.midi = null;
        s.silent = true;
      }
    } else if (curl > c.fistCurl + 0.15) {
      s.fistSince = null;
      if (s.fist) {
        s.fist = false;
        if (s.state.phase !== "ENGAGED") s.silent = false;
      }
    }
    if (curl > c.openCurl && s.state.phase !== "ENGAGED" && tMs >= s.waveCooldownUntil) {
      if (Number.isNaN(s.waveExtreme)) s.waveExtreme = palmX;
      else if (s.waveDir === 0) {
        if (Math.abs(palmX - s.waveExtreme) > c.waveAmp) {
          s.waveDir = Math.sign(palmX - s.waveExtreme);
          s.waveExtreme = palmX;
        }
      } else if ((palmX - s.waveExtreme) * s.waveDir > 0) {
        s.waveExtreme = palmX; // still moving the same way
      } else if (Math.abs(palmX - s.waveExtreme) > c.waveAmp) {
        s.waveDir = -s.waveDir;
        s.waveExtreme = palmX;
        s.waveTurnsAt.push(tMs);
      }
      s.waveTurnsAt = s.waveTurnsAt.filter((t) => tMs - t <= c.waveWindowMs);
      if (s.waveTurnsAt.length >= c.waveTurns) {
        events.push([EV.GESTURE, id, GESTURE_WAVE, 0]);
        waved = true;
        s.waveTurnsAt = [];
        s.waveDir = 0;
        s.waveCooldownUntil = tMs + 1500;
      }
    } else {
      s.waveDir = 0;
      s.waveTurnsAt = [];
      s.waveExtreme = NaN;
    }
    return waved;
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
      const jam = this.cfg.mode === "jam";
      const waved = jam ? this.gestures(s, id, f.curl, f.palm.x, tMs, events) : false;
      if (ev?.type === "engage" && ((!jam && predicted.x > this.cfg.menuZoneX) || (jam && f.curl < this.cfg.fistCurl))) {
        s.silent = true; // menu gesture: no note for this whole pinch
      } else if (ev?.type === "release" && s.silent) {
        s.silent = false;
      } else if (s.silent) {
        // still holding the menu pinch
      } else if (ev?.type === "engage") {
        s.lanes.reset();
        s.levels.reset();
        s.midi = this.pitchAt(s, predicted.y);
        const velocity = Math.min(1, 0.25 + speed / this.cfg.fullVelocitySpeed);
        events.push([EV.NOTE_ON, id, s.midi, velocity]);
      } else if (ev?.type === "release") {
        events.push([EV.NOTE_OFF, id, 0, 0]);
        s.midi = null;
      } else if (s.state.phase === "ENGAGED") {
        const m = this.pitchAt(s, predicted.y);
        if (m !== s.midi) {
          if (this.cfg.pitchMode === "glide" || this.cfg.mode === "groove") {
            // groove: level change; jam: lane number (the engine maps lanes to chord notes)
            events.push([EV.PITCH, id, m, 0]);
          } else {
            // Scale-locked re-strike (piano-like).
            events.push([EV.NOTE_OFF, id, 0, 0]);
            events.push([EV.NOTE_ON, id, m, Math.min(1, 0.35 + speed / this.cfg.fullVelocitySpeed)]);
          }
          s.midi = m;
        }
      }
      views.push({ id, handedness: label, phase: s.state.phase, tip: predicted, pinch, speed, midi: s.midi, silent: s.silent, fist: s.fist, waved, landmarks: h.landmarks });
    }

    // Hands not seen this frame advance their state machines with `null` (grace / release).
    for (const [label, s] of this.slots) {
      if (seen.has(label)) continue;
      const ev = s.state.update(null, tMs);
      if (ev?.type === "release") {
        if (!s.silent) events.push([EV.NOTE_OFF, this.ids.get(label)!, 0, 0]);
        s.silent = false;
        s.midi = null;
      }
      if (ev === null && s.state.phase === "ABSENT") {
        s.tip.reset();
        s.pinch.reset();
      }
      if (s.state.phase === "GRACE") {
        views.push({ id: this.ids.get(label)!, handedness: label, phase: "GRACE", tip: s.lastTip, pinch: 0, speed: 0, midi: s.midi, silent: s.silent, fist: false, waved: false, landmarks: [] });
      }
    }
    return { events, views };
  }
}
