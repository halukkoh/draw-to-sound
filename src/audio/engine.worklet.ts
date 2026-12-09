/// <reference lib="es2022" />
/**
 * Phase 0 audio engine (spike S2). Drains the control ring every render
 * quantum. Plays the multi-sampled instrument once zones arrive from the main
 * thread; until then (or if loading fails) falls back to a small additive voice.
 * The production core will move to WASM (spec 06).
 */
import { SpscRing } from "./ringBuffer";
import { EV, RECORD_SIZE, RING_CAPACITY } from "./controlEvents";
import { Sampler } from "./sampler";
import { Synth, type SynthPreset } from "./synth";
import { DrumSynth, GrooveSequencer, type DrumKit } from "./drums";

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
  private sampler = new Sampler({ maxVoices: 48, releaseSec: 0.45, stealFadeSec: 0.005, outputRate: sampleRate });
  private allLayers: number[] = [];
  /** Which engine answers NOTE_ON: the multi-sampler (with additive fallback) or the synth. */
  private active: "sampler" | "synth" | "drums" = "sampler";
  private synth: Synth | null = null;
  private drums: DrumSynth | null = null;
  private groove: GrooveSequencer | null = null;
  private R = new Float32Array(128);
  private mono = new Float32Array(128);

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent) => {
      const d = e.data;
      if (d?.type === "ring") this.ring = new SpscRing(d.sab, RING_CAPACITY, RECORD_SIZE);
      else if (d?.type === "instrument") {
        this.allLayers = d.layers;
        this.sampler = new Sampler({ maxVoices: 48, releaseSec: d.release ?? 0.45, stealFadeSec: 0.005, outputRate: sampleRate });
      } else if (d?.type === "select") {
        this.allNotesOff();
        this.active = d.kind;
        if (d.kind === "synth") {
          const preset = d.preset as SynthPreset;
          if (this.synth) this.synth.setPreset(preset);
          else this.synth = new Synth(sampleRate, preset);
        } else if (d.kind === "drums") {
          const kit = d.preset as DrumKit;
          if (this.drums) this.drums.setKit(kit);
          else {
            this.drums = new DrumSynth(sampleRate, kit);
            this.groove = new GrooveSequencer(sampleRate, this.drums);
            this.groove.onStep = (step, level) => this.port.postMessage({ type: "step", step, level });
          }
        }
      } else if (d?.type === "bpm") {
        if (this.groove) this.groove.bpm = d.bpm;
        this.bpm = d.bpm;
      } else if (d?.type === "zone") {
        this.sampler.addZone({ root: d.root, layer: d.layer, sampleRate: d.sampleRate, left: d.left, right: d.right });
      }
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

  private bpm = 100;

  private allNotesOff() {
    this.groove?.stop();
    this.sampler.allOff();
    this.synth?.allOff();
    for (const v of this.voices) v.releasing = true;
  }

  private drain(arrivalAbsMs: number) {
    if (!this.ring) return;
    const r = this.rec;
    while (this.ring.pop(r)) {
      const type = r[0], id = r[1], a = r[2], b = r[3], sentAt = r[4];
      if (sentAt > 0) this.latencies.push(arrivalAbsMs - sentAt);
      switch (type) {
        case EV.NOTE_ON:
          if (this.active === "drums" && this.groove) {
            this.groove.bpm = this.bpm;
            this.groove.start(a, b);
          }
          else if (this.active === "synth" && this.synth) this.synth.noteOn(id, a, b);
          else if (!this.sampler.noteOn(id, a, b, this.allLayers)) this.noteOn(id, a, b);
          break;
        case EV.NOTE_OFF:
          this.sampler.noteOff(id);
          this.synth?.noteOff(id);
          if (this.active === "drums") this.groove?.release();
          for (const v of this.voices) if (v.active && v.id === id) v.releasing = true;
          break;
        case EV.PITCH:
          this.synth?.pitch(id, a);
          if (this.active === "drums") this.groove?.setLevel(a);
          for (const v of this.voices) if (v.active && v.id === id && !v.releasing) v.targetFreq = midiToHz(a);
          break;
        case EV.EXPRESSION: this.expression = Math.max(0, Math.min(1, a)); break;
        case EV.CLICK: this.clickRemaining = Math.round(sampleRate * 0.012); this.clickGain = a || 0.8; break;
        case EV.ALL_OFF:
          this.allNotesOff();
          break;
      }
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const L = out[0];
    const n = L.length;
    if (this.mono.length !== n) {
      this.mono = new Float32Array(n);
      this.R = new Float32Array(n);
    }
    const R = out[1] ?? this.R; // mono output → render the right channel into scratch
    // Wall clock is not exposed in AudioWorkletGlobalScope in every browser; Date.now() is.
    this.drain(Date.now());

    L.fill(0);
    R.fill(0);
    const mono = this.mono;
    mono.fill(0);

    // 1) Multi-sampled instrument (stereo).
    this.sampler.render(L, R);

    // 2) Fallback additive voices (mono) — only used before samples have loaded.
    const dt = 1 / sampleRate;
    const atk = dt / ATTACK;
    const rel = dt / RELEASE_SEC;
    const decay = 1 - DECAY_PER_SEC * dt;
    const glide = 1 - Math.exp(-dt / GLIDE_SEC);
    for (const v of this.voices) {
      if (!v.active) continue;
      for (let i = 0; i < n; i++) {
        if (v.releasing) {
          v.gain -= rel;
          if (v.gain <= 0) { v.gain = 0; v.active = false; break; }
        } else if (v.gain < 1) {
          v.gain = Math.min(1, v.gain + atk);
        }
        if (!v.releasing) v.gain *= decay;
        v.freq += (v.targetFreq - v.freq) * glide;
        v.phase += (2 * Math.PI * v.freq) / sampleRate;
        if (v.phase > 2 * Math.PI) v.phase -= 2 * Math.PI;
        let s = 0;
        for (let p = 0; p < PARTIALS.length; p++) s += PARTIALS[p] * Math.sin(v.phase * (p + 1));
        mono[i] += s * v.gain * v.velocity * 0.18;
      }
    }

    // 3) Synth (mono).
    this.synth?.render(mono);
    if (this.groove) this.groove.render(mono);
    else this.drums?.render(mono);

    // 4) Latency-test click (mono).
    if (this.clickRemaining > 0) {
      const c = Math.min(this.clickRemaining, n);
      for (let i = 0; i < c; i++) mono[i] += (Math.random() * 2 - 1) * this.clickGain;
      this.clickRemaining -= c;
    }

    // Mix, expression, soft safety limiter.
    const g = this.expression;
    for (let i = 0; i < n; i++) {
      L[i] = Math.tanh((L[i] + mono[i]) * g);
      R[i] = Math.tanh((R[i] + mono[i]) * g);
    }

    if (this.latencies.length >= 16 || (this.latencies.length > 0 && currentFrame % (sampleRate / 2) < n)) {
      this.port.postMessage({ type: "latency", samples: this.latencies });
      this.latencies = [];
    }
    return true;
  }
}

registerProcessor("dts-engine", EngineProcessor);
