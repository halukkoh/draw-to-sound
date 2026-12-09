/**
 * Instrument slots: one playable instrument instance behind a common interface.
 * The live hand plays one slot; every loop track owns its own slot, so tracks
 * keep their instrument while the live instrument changes.
 */
import { EV } from "./controlEvents";
import type { Sampler } from "./sampler";
import { Synth, midiToHz, type SynthPreset } from "./synth";
import { DrumSynth, GrooveSequencer, type DrumKit } from "./drums";

export interface InstrumentSpec {
  kind: "sampler" | "synth" | "drums";
  name: string;
  preset?: SynthPreset;
  kit?: DrumKit;
}

export interface Slot {
  readonly spec: InstrumentSpec;
  event(type: number, id: number, a: number, b: number): void;
  allOff(): void;
  /** Adds output: stereo instruments into L/R, mono ones into `mono`. */
  render(mono: Float32Array, L: Float32Array, R: Float32Array): void;
}

export interface SlotContext {
  sampleRate: number;
  /** Shared piano sampler (its zones are large; tracks share it with distinct voice ids). */
  sampler: () => Sampler;
  layers: () => number[];
  /** Samples since the current bar started, or null when the loop transport is stopped. */
  barPos: () => number | null;
  bpm: () => number;
  onStep?: (step: number, level: number) => void;
}

export function makeSlot(spec: InstrumentSpec, ctx: SlotContext, idOffset = 0): Slot {
  if (spec.kind === "synth") return new SynthSlot(spec, ctx);
  if (spec.kind === "drums") return new DrumSlot(spec, ctx);
  return new SamplerSlot(spec, ctx, idOffset);
}

class SynthSlot implements Slot {
  private synth: Synth;
  constructor(readonly spec: InstrumentSpec, ctx: SlotContext) {
    this.synth = new Synth(ctx.sampleRate, spec.preset!);
  }
  event(type: number, id: number, a: number, b: number) {
    if (type === EV.NOTE_ON) this.synth.noteOn(id, a, b);
    else if (type === EV.NOTE_OFF) this.synth.noteOff(id);
    else if (type === EV.PITCH) this.synth.pitch(id, a);
  }
  allOff() {
    this.synth.allOff();
  }
  render(mono: Float32Array) {
    this.synth.render(mono);
  }
}

class DrumSlot implements Slot {
  private groove: GrooveSequencer;
  constructor(readonly spec: InstrumentSpec, private ctx: SlotContext) {
    this.groove = new GrooveSequencer(ctx.sampleRate, new DrumSynth(ctx.sampleRate, spec.kit!));
    if (ctx.onStep) this.groove.onStep = ctx.onStep;
  }
  event(type: number, _id: number, a: number, b: number) {
    if (type === EV.NOTE_ON) {
      this.groove.bpm = this.ctx.bpm();
      this.groove.start(a, b, this.ctx.barPos() ?? undefined);
    } else if (type === EV.NOTE_OFF) this.groove.release();
    else if (type === EV.PITCH) this.groove.setLevel(a);
  }
  allOff() {
    this.groove.stop();
  }
  render(mono: Float32Array) {
    this.groove.bpm = this.ctx.bpm();
    this.groove.render(mono);
  }
}

/** Piano: shared sampler; until samples load, a small additive voice keeps it playable. */
class SamplerSlot implements Slot {
  private fallback = new AdditiveVoices();
  private held = new Set<number>();
  constructor(readonly spec: InstrumentSpec, private ctx: SlotContext, private idOffset: number) {}
  event(type: number, id: number, a: number, b: number) {
    const vid = id + this.idOffset;
    if (type === EV.NOTE_ON) {
      this.held.add(vid);
      if (!this.ctx.sampler().noteOn(vid, a, b, this.ctx.layers())) this.fallback.noteOn(vid, a, b);
    } else if (type === EV.NOTE_OFF) {
      this.held.delete(vid);
      this.ctx.sampler().noteOff(vid);
      this.fallback.noteOff(vid);
    } else if (type === EV.PITCH) this.fallback.pitch(vid, a);
  }
  allOff() {
    for (const vid of this.held) this.ctx.sampler().noteOff(vid);
    this.held.clear();
    this.fallback.allOff();
  }
  /** The shared sampler is rendered once by the engine, not per slot. */
  render(mono: Float32Array) {
    this.fallback.render(mono, this.ctx.sampleRate);
  }
}

const PARTIALS = [1, 0.5, 0.25, 0.12, 0.06];

class AdditiveVoices {
  private voices = Array.from({ length: 16 }, () => ({ id: -1, freq: 440, target: 440, phase: 0, gain: 0, vel: 0, releasing: false, active: false }));
  noteOn(id: number, midi: number, vel: number) {
    const v = this.voices.find((x) => !x.active) ?? this.voices.reduce((a, b) => (a.gain < b.gain ? a : b));
    Object.assign(v, { id, freq: midiToHz(midi), target: midiToHz(midi), phase: 0, gain: 0, vel: Math.max(0.05, Math.min(1, vel)), releasing: false, active: true });
  }
  noteOff(id: number) {
    for (const v of this.voices) if (v.active && v.id === id) v.releasing = true;
  }
  pitch(id: number, midi: number) {
    for (const v of this.voices) if (v.active && v.id === id && !v.releasing) v.target = midiToHz(midi);
  }
  allOff() {
    for (const v of this.voices) v.releasing = true;
  }
  render(mono: Float32Array, sr: number) {
    const dt = 1 / sr;
    const glide = 1 - Math.exp(-dt / 0.03);
    for (const v of this.voices) {
      if (!v.active) continue;
      for (let i = 0; i < mono.length; i++) {
        if (v.releasing) {
          v.gain -= dt / 0.35;
          if (v.gain <= 0) {
            v.gain = 0;
            v.active = false;
            break;
          }
        } else if (v.gain < 1) v.gain = Math.min(1, v.gain + dt / 0.004);
        if (!v.releasing) v.gain *= 1 - 0.35 * dt;
        v.freq += (v.target - v.freq) * glide;
        v.phase += (2 * Math.PI * v.freq) * dt;
        if (v.phase > 2 * Math.PI) v.phase -= 2 * Math.PI;
        let s = 0;
        for (let p = 0; p < PARTIALS.length; p++) s += PARTIALS[p] * Math.sin(v.phase * (p + 1));
        mono[i] += s * v.gain * v.vel * 0.18;
      }
    }
  }
}
