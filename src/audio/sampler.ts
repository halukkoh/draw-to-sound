/**
 * Multi-sample playback core used inside the AudioWorklet (pure TS, no Web Audio types,
 * so it can be unit-tested in Node).
 *
 * Samples are stored as Int16 (half the memory of Float32). Zone choice: velocity layer
 * first, then the nearest root note within it; the pitch difference is bridged by
 * playback rate with cubic Hermite interpolation.
 */
export interface SampleZone {
  root: number; // MIDI note of the recording
  layer: number; // source velocity layer id (ascending = louder)
  sampleRate: number;
  left: Int16Array;
  right: Int16Array;
}

export interface SamplerOptions {
  maxVoices: number;
  releaseSec: number;
  /** Fade used when a voice is stolen or re-struck, seconds. */
  stealFadeSec: number;
  outputRate: number;
}

interface SVoice {
  active: boolean;
  id: number;
  zone: SampleZone | null;
  pos: number;
  rate: number;
  gain: number;
  env: number;
  envStep: number; // per-sample decrement while releasing (0 = holding)
  startedAt: number;
}

const I16 = 1 / 32768;

export class Sampler {
  private zonesByLayer = new Map<number, SampleZone[]>();
  private layers: number[] = [];
  private voices: SVoice[];
  private clock = 0;

  constructor(private opts: SamplerOptions) {
    this.voices = Array.from({ length: opts.maxVoices }, () => ({
      active: false, id: -1, zone: null, pos: 0, rate: 1, gain: 0, env: 0, envStep: 0, startedAt: 0,
    }));
  }

  get zoneCount(): number {
    let n = 0;
    for (const z of this.zonesByLayer.values()) n += z.length;
    return n;
  }

  get activeVoices(): number {
    return this.voices.filter((v) => v.active).length;
  }

  addZone(z: SampleZone): void {
    const list = this.zonesByLayer.get(z.layer) ?? [];
    list.push(z);
    list.sort((a, b) => a.root - b.root);
    this.zonesByLayer.set(z.layer, list);
    this.layers = [...this.zonesByLayer.keys()].sort((a, b) => a - b);
  }

  /** Picks the zone for a note/velocity among the layers loaded so far. */
  pickZone(midi: number, velocity: number, allLayers: number[]): SampleZone | null {
    if (this.layers.length === 0) return null;
    // Desired layer from the full layer list, then the nearest loaded layer to it.
    const want = allLayers.length
      ? allLayers[Math.min(allLayers.length - 1, Math.floor(Math.max(0, Math.min(0.9999, velocity)) * allLayers.length))]
      : this.layers[0];
    let layer = this.layers[0];
    for (const l of this.layers) if (Math.abs(l - want) < Math.abs(layer - want)) layer = l;
    const zones = this.zonesByLayer.get(layer)!;
    let best = zones[0];
    for (const z of zones) {
      const d = Math.abs(z.root - midi), bd = Math.abs(best.root - midi);
      // Prefer pitching up from a lower sample on ties (sounds more natural than down-shifting).
      if (d < bd || (d === bd && z.root < best.root)) best = z;
    }
    return best;
  }

  noteOn(id: number, midi: number, velocity: number, allLayers: number[]): boolean {
    const zone = this.pickZone(midi, velocity, allLayers);
    if (!zone) return false;
    // A re-strike of the same hand voice fades the previous one quickly.
    for (const v of this.voices) if (v.active && v.id === id && v.envStep === 0) this.fade(v, this.opts.stealFadeSec * 4);
    let v = this.voices.find((x) => !x.active);
    if (!v) {
      // Steal: quietest releasing voice first, otherwise the oldest.
      v = this.voices.reduce((a, b) => {
        const sa = (a.envStep > 0 ? 0 : 1) * 10 + a.env * a.gain;
        const sb = (b.envStep > 0 ? 0 : 1) * 10 + b.env * b.gain;
        return sb < sa || (sb === sa && b.startedAt < a.startedAt) ? b : a;
      });
    }
    v.active = true;
    v.id = id;
    v.zone = zone;
    v.pos = 0;
    v.rate = Math.pow(2, (midi - zone.root) / 12) * (zone.sampleRate / this.opts.outputRate);
    // Layers already carry timbre/dynamics; scale within the layer for continuous response.
    v.gain = 0.45 + 0.55 * Math.pow(Math.max(0, Math.min(1, velocity)), 1.3);
    v.env = 1;
    v.envStep = 0;
    v.startedAt = this.clock++;
    return true;
  }

  noteOff(id: number): void {
    for (const v of this.voices) if (v.active && v.id === id && v.envStep === 0) this.fade(v, this.opts.releaseSec);
  }

  allOff(): void {
    for (const v of this.voices) if (v.active) this.fade(v, this.opts.releaseSec);
  }

  private fade(v: SVoice, sec: number): void {
    v.envStep = Math.max(v.env / Math.max(1, sec * this.opts.outputRate), 1e-7);
  }

  /** Adds this block's output into L/R. */
  render(L: Float32Array, R: Float32Array): void {
    const n = L.length;
    for (const v of this.voices) {
      if (!v.active || !v.zone) continue;
      const { left, right } = v.zone;
      const last = left.length - 3;
      for (let i = 0; i < n; i++) {
        const p = v.pos;
        const i1 = p | 0;
        if (i1 >= last || v.env <= 0) {
          v.active = false;
          break;
        }
        const f = p - i1;
        const i0 = i1 > 0 ? i1 - 1 : 0;
        const g = v.gain * v.env * I16;
        L[i] += hermite(left[i0], left[i1], left[i1 + 1], left[i1 + 2], f) * g;
        R[i] += hermite(right[i0], right[i1], right[i1 + 1], right[i1 + 2], f) * g;
        v.pos = p + v.rate;
        if (v.envStep > 0) v.env -= v.envStep;
      }
    }
  }
}

/** 4-point, 3rd-order Hermite interpolation. */
export function hermite(y0: number, y1: number, y2: number, y3: number, t: number): number {
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * t + c2) * t + c1) * t + y1;
}

/** Float32 → Int16 with clipping. */
export function toInt16(src: Float32Array): Int16Array {
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const s = Math.max(-1, Math.min(1, src[i]));
    out[i] = s < 0 ? s * 32768 : s * 32767;
  }
  return out;
}
