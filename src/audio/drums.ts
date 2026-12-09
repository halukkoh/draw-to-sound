/**
 * Synthesised drum kits (spec 05 §E, Electronic kit via synthesis). One-shot
 * voices: pitch-swept sine for kick/toms, tone + noise for snare, high-passed
 * noise and metallic squares for hats and cymbals. Pure TS (worklet + tests).
 */

export type DrumPiece = "kick" | "snare" | "hihat" | "tom1" | "tom2" | "crash";

export interface DrumKit {
  kick: { f0: number; f1: number; pitchDecay: number; decay: number; click: number };
  snare: { tone: number; toneDecay: number; noiseDecay: number; noiseMix: number };
  hihat: { decay: number; cutoff: number };
  tom: { f0: number; f1: number; decay: number };
  crash: { decay: number; metal: number };
  gain: number;
}

/** General MIDI drum notes used by the pads. */
export const GM: Record<DrumPiece, number> = { kick: 36, snare: 38, hihat: 42, tom1: 48, tom2: 45, crash: 49 };
const BY_NOTE = new Map<number, DrumPiece>(Object.entries(GM).map(([k, v]) => [v, k as DrumPiece]));

interface Hit {
  piece: DrumPiece;
  vel: number;
  t: number;
  phase: number;
  hpY: number;
  hpX: number;
  metal: number[];
  active: boolean;
}

const METAL_HZ = [205.3, 304.4, 369.6, 522.7, 540, 800]; // classic 6-square cymbal cluster

export class DrumSynth {
  private hits: Hit[] = [];
  private seed = 0x1234567;

  constructor(private sampleRate: number, private kit: DrumKit, private maxHits = 24) {}

  setKit(kit: DrumKit): void {
    this.kit = kit;
  }

  get activeHits(): number {
    return this.hits.filter((h) => h.active).length;
  }

  private noise(): number {
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x >>> 0;
    return (this.seed / 0xffffffff) * 2 - 1;
  }

  /** Triggers the piece mapped to a GM note. Unknown notes are ignored. */
  trigger(note: number, velocity: number): boolean {
    const piece = BY_NOTE.get(Math.round(note));
    if (!piece) return false;
    // A new closed hi-hat chokes the previous one.
    if (piece === "hihat") for (const h of this.hits) if (h.active && h.piece === "hihat") h.active = false;
    let h = this.hits.find((x) => !x.active);
    if (!h) {
      if (this.hits.length < this.maxHits) {
        h = { piece, vel: 0, t: 0, phase: 0, hpY: 0, hpX: 0, metal: [0, 0, 0, 0, 0, 0], active: false };
        this.hits.push(h);
      } else {
        h = this.hits.reduce((a, b) => (a.t > b.t ? a : b)); // oldest
      }
    }
    h.piece = piece;
    h.vel = Math.max(0.05, Math.min(1, velocity));
    h.t = 0;
    h.phase = 0;
    h.hpX = h.hpY = 0;
    h.metal = METAL_HZ.map(() => Math.random());
    h.active = true;
    return true;
  }

  allOff(): void {
    for (const h of this.hits) h.active = false;
  }

  /** Adds the kit's output into `out` (mono). */
  render(out: Float32Array): void {
    const sr = this.sampleRate;
    const dt = 1 / sr;
    const k = this.kit;
    for (const h of this.hits) {
      if (!h.active) continue;
      const g = k.gain * (0.25 + 0.75 * h.vel * h.vel);
      for (let i = 0; i < out.length; i++) {
        const t = h.t;
        let s = 0;
        let env = 0;
        switch (h.piece) {
          case "kick": {
            const f = k.kick.f1 + (k.kick.f0 - k.kick.f1) * Math.exp(-t / k.kick.pitchDecay);
            h.phase += f * dt;
            env = Math.exp(-t / k.kick.decay);
            s = Math.sin(2 * Math.PI * h.phase) * env + (t < 0.003 ? this.noise() * k.kick.click * (1 - t / 0.003) : 0);
            break;
          }
          case "tom1":
          case "tom2": {
            const scale = h.piece === "tom1" ? 1 : 0.75;
            const f = (k.tom.f1 + (k.tom.f0 - k.tom.f1) * Math.exp(-t / 0.05)) * scale;
            h.phase += f * dt;
            env = Math.exp(-t / k.tom.decay);
            s = Math.sin(2 * Math.PI * h.phase) * env;
            break;
          }
          case "snare": {
            h.phase += k.snare.tone * dt;
            const tone = Math.sin(2 * Math.PI * h.phase) * Math.exp(-t / k.snare.toneDecay);
            const nEnv = Math.exp(-t / k.snare.noiseDecay);
            s = this.highpass(h, this.noise(), 1200) * nEnv * k.snare.noiseMix + tone * (1 - k.snare.noiseMix);
            env = Math.max(nEnv, Math.exp(-t / k.snare.toneDecay));
            break;
          }
          case "hihat":
          case "crash": {
            const decay = h.piece === "hihat" ? k.hihat.decay : k.crash.decay;
            let metal = 0;
            for (let m = 0; m < METAL_HZ.length; m++) {
              h.metal[m] += METAL_HZ[m] * (h.piece === "hihat" ? 1.9 : 1.3) * dt;
              h.metal[m] -= Math.floor(h.metal[m]);
              metal += h.metal[m] < 0.5 ? 1 : -1;
            }
            const mix = h.piece === "hihat" ? 0.5 : k.crash.metal;
            const src = this.noise() * (1 - mix) + (metal / METAL_HZ.length) * mix;
            env = Math.exp(-t / decay);
            s = this.highpass(h, src, h.piece === "hihat" ? k.hihat.cutoff : 4000) * env * 0.8;
            break;
          }
        }
        out[i] += s * g;
        h.t += dt;
        if (env < 1e-3 && t > 0.01) {
          h.active = false;
          break;
        }
      }
    }
  }

  private highpass(h: Hit, x: number, cutoff: number): number {
    const rc = 1 / (2 * Math.PI * cutoff);
    const a = rc / (rc + 1 / this.sampleRate);
    h.hpY = a * (h.hpY + x - h.hpX);
    h.hpX = x;
    return h.hpY;
  }
}

// ---------------------------------------------------------------------------
// Groove sequencer: drums play themselves. The hand only chooses how busy the
// groove is (level = screen band, like a note lane) and its accent (velocity).
// ---------------------------------------------------------------------------

export const GROOVE_NAMES = ["Sade", "Temel", "Groove", "Yoğun", "Coşkulu", "Fill"];

/** 16 steps per bar. x = hit, o = soft (ghost) hit, . = rest. */
type Pattern = Partial<Record<DrumPiece, string>>;
export const GROOVES: Pattern[] = [
  { kick: "x.......x.......", hihat: "o...o...o...o..." },
  { kick: "x.......x.......", snare: "....x.......x...", hihat: "o.o.o.o.o.o.o.o." },
  { kick: "x.....x.x.......", snare: "....x.......x...", hihat: "x.o.x.o.x.o.x.o." },
  { kick: "x.....x.x.x.....", snare: "....x..o....x..o", hihat: "xoooxoooxoooxooo" },
  { kick: "x.x...x.x.x...x.", snare: "....x..o.o..x..o", hihat: "xoxoxoxoxoxoxoxo", tom2: "..............o." },
  { kick: "x.....x.x.......", snare: "....x...xox.xoxo", hihat: "x.x.x.x.........", tom1: "..........x.x...", tom2: "..............xx" },
];
const STEP_VEL: Record<string, number> = { x: 1, o: 0.45 };

export class GrooveSequencer {
  bpm = 100;
  swing = 0.08;
  playing = false;
  level = 0;
  step = 0;
  private accent = 1;
  private untilNext = 0;
  private stopAtBarEnd = false;
  private crashNext = false;
  /** Called on every step (from the audio thread). */
  onStep: ((step: number, level: number) => void) | null = null;

  constructor(private sampleRate: number, private drums: DrumSynth) {}

  /**
   * Pinch: start (or keep) the groove at `level`. With `barPos` (samples since the
   * transport's bar start) the groove locks to the loop grid instead of starting at step 0.
   */
  start(level: number, velocity: number, barPos?: number): void {
    this.accent = Math.max(0.3, Math.min(1, velocity));
    this.stopAtBarEnd = false;
    if (this.playing) {
      this.setLevel(level);
      return;
    }
    this.playing = true;
    this.level = this.clampLevel(level);
    this.crashNext = true;
    if (barPos === undefined) {
      this.step = 0;
      this.untilNext = 0; // first step fires immediately → no added latency
    } else {
      this.alignTo(barPos);
    }
  }

  /** Puts the step clock on the bar grid. A step that began < 30 ms ago fires now (feels on time). */
  alignTo(barPos: number): void {
    const base = (60 / this.bpm / 4) * this.sampleRate;
    const pair = 2 * base;
    const first = base * (1 + this.swing);
    const p = ((barPos % (16 * base)) + 16 * base) % (16 * base);
    const pairIdx = Math.floor(p / pair);
    const inPair = p - pairIdx * pair;
    const late = 0.03 * this.sampleRate;
    if (inPair < late) {
      this.step = (pairIdx * 2) % 16;
      this.untilNext = 0;
    } else if (inPair < first) {
      this.step = (pairIdx * 2 + 1) % 16;
      this.untilNext = first - inPair;
    } else if (inPair - first < late) {
      this.step = (pairIdx * 2 + 1) % 16;
      this.untilNext = 0;
    } else {
      this.step = (pairIdx * 2 + 2) % 16;
      this.untilNext = pair - inPair;
    }
  }

  setLevel(level: number): void {
    const l = this.clampLevel(level);
    if (l > this.level) this.crashNext = true; // lifting the hand → crash on the next downbeat
    this.level = l;
  }

  /** A crash on the next downbeat (phrase start). */
  crash(): void {
    this.crashNext = true;
  }

  /** Release: the bar plays to its end, then the groove stops. */
  release(): void {
    if (this.playing) this.stopAtBarEnd = true;
  }

  stop(): void {
    this.playing = false;
    this.stopAtBarEnd = false;
  }

  private clampLevel(l: number) {
    return Math.max(0, Math.min(GROOVES.length - 1, Math.round(l)));
  }

  private stepSamples(step: number): number {
    const base = (60 / this.bpm / 4) * this.sampleRate;
    return base * (step % 2 === 0 ? 1 + this.swing : 1 - this.swing);
  }

  private fire(): void {
    if (this.step === 0 && this.stopAtBarEnd) {
      this.stop();
      return;
    }
    const pat = GROOVES[this.level];
    for (const [piece, steps] of Object.entries(pat) as [DrumPiece, string][]) {
      const v = STEP_VEL[steps[this.step]];
      if (v) this.drums.trigger(GM[piece], v * this.accent);
    }
    if (this.step === 0 && this.crashNext) {
      this.drums.trigger(GM.crash, 0.8 * this.accent);
      this.crashNext = false;
    }
    this.onStep?.(this.step, this.level);
  }

  /** Renders drums into `out`, firing steps at sample-accurate positions. */
  render(out: Float32Array): void {
    let pos = 0;
    while (pos < out.length) {
      if (this.playing && this.untilNext <= 0) {
        this.fire();
        if (this.playing) {
          this.untilNext += this.stepSamples(this.step);
          this.step = (this.step + 1) % 16;
        }
      }
      const n = this.playing ? Math.min(out.length - pos, Math.max(1, Math.ceil(this.untilNext))) : out.length - pos;
      this.drums.render(out.subarray(pos, pos + n));
      if (this.playing) this.untilNext -= n;
      pos += n;
    }
  }
}
