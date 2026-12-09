/**
 * Phase 2a synth engines (spec 06 §4.3): band-limited virtual-analog (PolyBLEP
 * oscillators → TPT state-variable low-pass) and 2-operator FM. Pure TypeScript
 * so it runs in the AudioWorklet and in unit tests; Phase 2.1 ports it to WASM.
 */

export interface Adsr {
  a: number; // seconds
  d: number; // seconds
  s: number; // 0..1
  r: number; // seconds
}

export interface SynthPreset {
  engine: "va" | "fm";
  /** VA oscillator shape. */
  osc?: "saw" | "square";
  /** Unison oscillators per note (1–3) and their spread in cents. */
  unison?: number;
  detuneCents?: number;
  /** Square sub-oscillator one octave down, 0..1. */
  sub?: number;
  /** Filter cutoff Hz at zero envelope, resonance 0..0.95, envelope depth in octaves. */
  cutoff?: number;
  resonance?: number;
  envOctaves?: number;
  /** Velocity → cutoff, octaves at full velocity. */
  velOctaves?: number;
  filterEnv?: Adsr;
  /** FM: modulator frequency ratio, peak index and index decay time. */
  fmRatio?: number;
  fmIndex?: number;
  fmDecay?: number;
  amp: Adsr;
  glideSec: number;
  transpose?: number;
  gain: number;
}

export const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** PolyBLEP residual for a phase t∈[0,1) advancing dt per sample. */
export function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

export const blepSaw = (t: number, dt: number) => 2 * t - 1 - polyBlep(t, dt);
export function blepSquare(t: number, dt: number): number {
  let t2 = t + 0.5;
  if (t2 >= 1) t2 -= 1;
  return (t < 0.5 ? 1 : -1) + polyBlep(t, dt) - polyBlep(t2, dt);
}

class Env {
  value = 0;
  stage = 0; // 0 idle, 1 attack, 2 decay/sustain, 3 release
  constructor(public p: Adsr) {}
  gate(on: boolean) {
    this.stage = on ? 1 : this.stage === 0 ? 0 : 3;
  }
  next(dt: number): number {
    switch (this.stage) {
      case 1:
        this.value += dt / Math.max(this.p.a, 0.0005);
        if (this.value >= 1) {
          this.value = 1;
          this.stage = 2;
        }
        break;
      case 2:
        this.value = this.p.s + (this.value - this.p.s) * Math.exp(-dt / Math.max(this.p.d / 4, 0.0005));
        break;
      case 3:
        this.value *= Math.exp(-dt / Math.max(this.p.r / 4, 0.0005));
        if (this.value < 1e-4) {
          this.value = 0;
          this.stage = 0;
        }
        break;
    }
    return this.value;
  }
}

interface SynthVoice {
  id: number;
  active: boolean;
  releasing: boolean;
  freq: number;
  target: number;
  velocity: number;
  phases: number[];
  subPhase: number;
  modPhase: number;
  ic1: number;
  ic2: number;
  amp: Env;
  flt: Env;
  age: number;
  fmTime: number;
}

const ZERO_ENV: Adsr = { a: 0.001, d: 0.1, s: 1, r: 0.1 };

export class Synth {
  private voices: SynthVoice[];
  private preset: SynthPreset;
  private clock = 0;

  constructor(private sampleRate: number, preset: SynthPreset, maxVoices = 16) {
    this.preset = preset;
    this.voices = Array.from({ length: maxVoices }, () => this.makeVoice());
  }

  private makeVoice(): SynthVoice {
    return {
      id: -1, active: false, releasing: false, freq: 440, target: 440, velocity: 0,
      phases: [0, 0, 0], subPhase: 0, modPhase: 0, ic1: 0, ic2: 0,
      amp: new Env(this.preset.amp), flt: new Env(this.preset.filterEnv ?? ZERO_ENV), age: 0, fmTime: 0,
    };
  }

  setPreset(p: SynthPreset): void {
    this.allOff();
    this.preset = p;
    for (const v of this.voices) {
      v.amp.p = p.amp;
      v.flt.p = p.filterEnv ?? ZERO_ENV;
    }
  }

  get activeVoices(): number {
    return this.voices.filter((v) => v.active).length;
  }

  noteOn(id: number, midi: number, velocity: number): void {
    const hz = midiToHz(midi + (this.preset.transpose ?? 0));
    // Same hand re-striking while a note still sounds → legato retrigger of that voice (keeps glide).
    let v = this.voices.find((x) => x.active && x.id === id && !x.releasing);
    const legato = !!v;
    if (!v) v = this.voices.find((x) => !x.active);
    if (!v) v = this.voices.reduce((a, b) => (a.age < b.age ? a : b));
    v.id = id;
    v.velocity = Math.max(0.05, Math.min(1, velocity));
    v.target = hz;
    if (!legato) {
      v.freq = hz;
      v.ic1 = v.ic2 = 0;
      v.phases = [0, Math.random(), Math.random()];
      v.subPhase = 0;
      v.modPhase = 0;
      v.amp.value = 0;
    }
    v.fmTime = 0;
    v.active = true;
    v.releasing = false;
    v.age = ++this.clock;
    v.amp.gate(true);
    v.flt.gate(true);
  }

  pitch(id: number, midi: number): void {
    const hz = midiToHz(midi + (this.preset.transpose ?? 0));
    for (const v of this.voices) if (v.active && !v.releasing && v.id === id) v.target = hz;
  }

  noteOff(id: number): void {
    for (const v of this.voices) {
      if (v.active && v.id === id && !v.releasing) {
        v.releasing = true;
        v.amp.gate(false);
        v.flt.gate(false);
      }
    }
  }

  allOff(): void {
    for (const v of this.voices) {
      if (!v.active) continue;
      v.releasing = true;
      v.amp.gate(false);
      v.flt.gate(false);
    }
  }

  /** Adds this synth's output into `out` (mono). */
  render(out: Float32Array): void {
    const p = this.preset;
    const sr = this.sampleRate;
    const dt = 1 / sr;
    const glide = p.glideSec > 0 ? 1 - Math.exp(-dt / p.glideSec) : 1;
    const unison = Math.max(1, Math.min(3, p.unison ?? 1));
    const detune = [0, -(p.detuneCents ?? 0), p.detuneCents ?? 0].map((c) => Math.pow(2, c / 1200));
    const uniGain = 1 / Math.sqrt(unison);
    const k = 2 - 2 * Math.min(0.95, p.resonance ?? 0);
    const nyq = sr * 0.45;

    for (const v of this.voices) {
      if (!v.active) continue;
      for (let i = 0; i < out.length; i++) {
        v.freq += (v.target - v.freq) * glide;
        const ampEnv = v.amp.next(dt);
        if (v.amp.stage === 0) {
          v.active = false;
          break;
        }
        let s = 0;
        if (p.engine === "fm") {
          const ratio = p.fmRatio ?? 1;
          const index = (p.fmIndex ?? 2) * (0.4 + 0.6 * v.velocity) * Math.exp(-v.fmTime / Math.max(p.fmDecay ?? 1, 0.01));
          v.fmTime += dt;
          v.modPhase += (v.freq * ratio) * dt;
          v.modPhase -= Math.floor(v.modPhase);
          v.phases[0] += v.freq * dt;
          v.phases[0] -= Math.floor(v.phases[0]);
          s = Math.sin(2 * Math.PI * v.phases[0] + index * Math.sin(2 * Math.PI * v.modPhase));
        } else {
          for (let u = 0; u < unison; u++) {
            const f = v.freq * detune[u];
            const inc = f * dt;
            v.phases[u] += inc;
            if (v.phases[u] >= 1) v.phases[u] -= 1;
            s += (p.osc === "square" ? blepSquare(v.phases[u], inc) : blepSaw(v.phases[u], inc)) * uniGain;
          }
          if (p.sub) {
            const inc = v.freq * 0.5 * dt;
            v.subPhase += inc;
            if (v.subPhase >= 1) v.subPhase -= 1;
            s += blepSquare(v.subPhase, inc) * p.sub;
          }
          // TPT state-variable low-pass (Zavalishin), cutoff follows envelope and velocity.
          const fltEnv = v.flt.next(dt);
          const oct = (p.envOctaves ?? 0) * fltEnv + (p.velOctaves ?? 0) * v.velocity;
          const fc = Math.min(nyq, (p.cutoff ?? 20000) * Math.pow(2, oct));
          const g = Math.tan((Math.PI * fc) / sr);
          const a1 = 1 / (1 + g * (g + k));
          const a2 = g * a1;
          const a3 = g * a2;
          const v3 = s - v.ic2;
          const v1 = a1 * v.ic1 + a2 * v3;
          const v2 = v.ic2 + a2 * v.ic1 + a3 * v3;
          v.ic1 = 2 * v1 - v.ic1;
          v.ic2 = 2 * v2 - v.ic2;
          s = v2;
        }
        out[i] += s * ampEnv * (0.35 + 0.65 * v.velocity) * p.gain;
      }
    }
  }
}
