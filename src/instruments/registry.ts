/**
 * Instruments available in the radial menu. Phase 2a: the Salamander Grand Piano
 * sampler plus synthesised instruments (spec 05: Keys + Electronic categories).
 */
import type { SynthPreset } from "../audio/synth";

export type PitchMode = "restrike" | "glide";

export interface InstrumentDef {
  id: string;
  name: string;
  category: "Keys" | "Electronic";
  kind: "sampler" | "synth";
  /** sampler: folder under /instruments. */
  sampleDir?: string;
  preset?: SynthPreset;
  /** restrike: each new lane re-strikes the note; glide: the held note slides to the new pitch. */
  pitchMode: PitchMode;
  /** Trail / menu hue. */
  hue: number;
}

export const INSTRUMENTS: InstrumentDef[] = [
  { id: "grand-piano", name: "Grand Piano", category: "Keys", kind: "sampler", sampleDir: "grand-piano", pitchMode: "restrike", hue: 195 },
  {
    id: "fm-keys", name: "FM Keys", category: "Keys", kind: "synth", pitchMode: "restrike", hue: 40,
    preset: { engine: "fm", fmRatio: 1, fmIndex: 2.6, fmDecay: 0.5, amp: { a: 0.002, d: 2.2, s: 0, r: 0.35 }, glideSec: 0, gain: 0.32 },
  },
  {
    id: "analog-lead", name: "Analog Lead", category: "Electronic", kind: "synth", pitchMode: "glide", hue: 320,
    preset: {
      engine: "va", osc: "saw", unison: 2, detuneCents: 7, cutoff: 900, resonance: 0.35, envOctaves: 2, velOctaves: 1,
      filterEnv: { a: 0.002, d: 0.35, s: 0.35, r: 0.3 }, amp: { a: 0.005, d: 0.2, s: 0.85, r: 0.25 }, glideSec: 0.06, gain: 0.22,
    },
  },
  {
    id: "warm-pad", name: "Warm Pad", category: "Electronic", kind: "synth", pitchMode: "glide", hue: 265,
    preset: {
      engine: "va", osc: "saw", unison: 3, detuneCents: 13, cutoff: 700, resonance: 0.15, envOctaves: 1.2, velOctaves: 0.5,
      filterEnv: { a: 0.7, d: 1.2, s: 0.6, r: 1.2 }, amp: { a: 0.45, d: 0.6, s: 0.85, r: 1.3 }, glideSec: 0.12, gain: 0.2,
    },
  },
  {
    id: "synth-bass", name: "Synth Bass", category: "Electronic", kind: "synth", pitchMode: "restrike", hue: 140,
    preset: {
      engine: "va", osc: "square", unison: 1, sub: 0.6, cutoff: 260, resonance: 0.5, envOctaves: 3, velOctaves: 0.8,
      filterEnv: { a: 0.001, d: 0.18, s: 0.12, r: 0.12 }, amp: { a: 0.003, d: 0.3, s: 0.75, r: 0.12 }, glideSec: 0.03, transpose: -24, gain: 0.3,
    },
  },
  {
    id: "fm-bell", name: "FM Bell", category: "Electronic", kind: "synth", pitchMode: "restrike", hue: 175,
    preset: { engine: "fm", fmRatio: 3.5, fmIndex: 4, fmDecay: 1.4, amp: { a: 0.001, d: 3, s: 0, r: 1.4 }, glideSec: 0, transpose: 12, gain: 0.22 },
  },
];

export const instrumentById = (id: string) => INSTRUMENTS.find((i) => i.id === id);
