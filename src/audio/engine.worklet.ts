/// <reference lib="es2022" />
/**
 * Phase 0 audio engine (spike S2). Drains the control ring every render
 * quantum and plays a small polyphonic additive "e-piano-ish" voice so we can
 * measure the control → sound path. The real sampler/synth core will be WASM (spec 06).
 */
import { SpscRing } from "./ringBuffer";
import { EV, RECORD_SIZE, RING_CAPACITY } from "./controlEvents";

declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

interface Voice {
  id: number;
  freq: number;
  targetFreq: number;
  phase: number;
  gain: number;
  velocity: number;
  releasing: boolean;
  active: boolean;
  age: number;
}

const MAX_VOICES = 16;
const PARTIALS = [1, 0.5, 0.25, 0.12, 0.06];
const ATTACK = 0.004;
const DECAY_PER_SEC = 0.35; // gentle sustain decay so held notes feel like a struck tone
const RELEASE_SEC = 0.35;
const GLIDE_SEC = 0.03;

const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

class EngineProcessor extends AudioWorkletProcessor {
  private ring: SpscRing | null = null;
  private rec = new Float64Array(RECORD_SIZE);
  private voices: Voice[] = Array.from({ length: MAX_VOICES }, (_, i) => ({
    id: -1, freq: 440, targetFreq: 440, phase: 0, gain: 0, velocity: 0,
    releasing: false, active: false, age: i,
  }));
  private clickRemaining = 0;
  private clickGain = 0;
  private expression = 1;
  private latencies: number[] = [];

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent) => {
      if (e.data?.type === "ring") this.ring = new SpscRing(e.data.sab, RING_CAPACITY, RECORD_SIZE);
    };
  }

  private noteOn(id: number, midi: number, vel: number) {
    let v = this.voices.find((x) => x.active && x.id === id && !x.releasing);
    if (!v) v = this.voices.find((x) => !x.active);
    if (!v) v = this.voices.reduce((a, b) => (a.gain < b.gain ? a : b)); // steal quietest
    v.id = id;
    v.freq = v.targetFreq = midiToHz(midi);
    v.velocity = Math.max(0.05, Math.min(1, vel));
    v.releasing = false;
    v.active = true;
    v.phase = 0;
    v.gain = 0;
  }

  private drain(arrivalAbsMs: number) {
    if (!this.ring) return;
    const r = this.rec;
    while (this.ring.pop(r)) {
      const type = r[0], id = r[1], a = r[2], b = r[3], sentAt = r[4];
      if (sentAt > 0) this.latencies.push(arrivalAbsMs - sentAt);
      switch (type) {
        case EV.NOTE_ON: this.noteOn(id, a, b); break;
        case EV.NOTE_OFF:
          for (const v of this.voices) if (v.active && v.id === id) v.releasing = true;
          break;
        case EV.PITCH:
          for (const v of this.voices) if (v.active && v.id === id && !v.releasing) v.targetFreq = midiToHz(a);
          break;
        case EV.EXPRESSION: this.expression = Math.max(0, Math.min(1, a)); break;
        case EV.CLICK: this.clickRemaining = Math.round(sampleRate * 0.012); this.clickGain = a || 0.8; break;
        case EV.ALL_OFF: for (const v of this.voices) v.releasing = true; break;
      }
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const L = out[0];
    const R = out[1] ?? out[0];
    const n = L.length;
    // Wall clock is not exposed in AudioWorkletGlobalScope in every browser; Date.now() is.
    this.drain(Date.now());

    const dt = 1 / sampleRate;
    const atk = dt / ATTACK;
    const rel = dt / RELEASE_SEC;
    const decay = 1 - DECAY_PER_SEC * dt;
    const glide = 1 - Math.exp(-dt / GLIDE_SEC);
    L.fill(0);
    for (const v of this.voices) {
      if (!v.active) continue;
      for (let i = 0; i < n; i++) {
        if (v.releasing) {
          v.gain -= rel;
          if (v.gain <= 0) { v.gain = 0; v.active = false; break; }
        } else if (v.gain < 1 && v.age >= 0) {
          v.gain = Math.min(1, v.gain + atk);
        }
        v.gain *= v.releasing ? 1 : decay;
        v.freq += (v.targetFreq - v.freq) * glide;
        v.phase += (2 * Math.PI * v.freq) / sampleRate;
        if (v.phase > 2 * Math.PI) v.phase -= 2 * Math.PI;
        let s = 0;
        for (let p = 0; p < PARTIALS.length; p++) s += PARTIALS[p] * Math.sin(v.phase * (p + 1));
        L[i] += s * v.gain * v.velocity * 0.18 * this.expression;
      }
    }
    if (this.clickRemaining > 0) {
      const c = Math.min(this.clickRemaining, n);
      for (let i = 0; i < c; i++) L[i] += (Math.random() * 2 - 1) * this.clickGain;
      this.clickRemaining -= c;
    }
    for (let i = 0; i < n; i++) L[i] = Math.tanh(L[i]); // soft safety limiter
    if (R !== L) R.set(L);

    if (this.latencies.length >= 16 || (this.latencies.length > 0 && currentFrame % (sampleRate / 2) < n)) {
      this.port.postMessage({ type: "latency", samples: this.latencies });
      this.latencies = [];
    }
    return true;
  }
}

registerProcessor("dts-engine", EngineProcessor);
