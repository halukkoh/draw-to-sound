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
