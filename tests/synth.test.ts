import { describe, expect, it } from "vitest";
import { Synth, blepSaw } from "../src/audio/synth";
import { INSTRUMENTS } from "../src/instruments/registry";

const SR = 48000;

function render(s: Synth, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < out.length; i += 128) s.render(out.subarray(i, Math.min(out.length, i + 128)));
  return out;
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);

/** Magnitude of one frequency via a single-bin DFT. */
function bin(x: Float32Array, hz: number): number {
  let re = 0, im = 0;
  for (let i = 0; i < x.length; i++) {
    const a = (2 * Math.PI * hz * i) / SR;
    re += x[i] * Math.cos(a);
    im -= x[i] * Math.sin(a);
  }
  return Math.hypot(re, im) / x.length;
}

describe("Synth", () => {
  for (const def of INSTRUMENTS.filter((d) => d.kind === "synth")) {
    it(`${def.name}: sounds, stays bounded and goes silent after release`, () => {
      const s = new Synth(SR, def.preset!);
      s.noteOn(1, 60, 0.8);
      const on = render(s, 0.6);
      expect(rms(on)).toBeGreaterThan(0.01);
      expect(Math.max(...on.map(Math.abs))).toBeLessThan(1.5);
      expect(on.every(Number.isFinite)).toBe(true);
      s.noteOff(1);
      render(s, 3 + def.preset!.amp.r * 3);
      expect(s.activeVoices).toBe(0);
    });
  }

  it("glide moves a held note to the new pitch without retriggering", () => {
    const lead = INSTRUMENTS.find((d) => d.id === "analog-lead")!.preset!;
    const s = new Synth(SR, { ...lead, resonance: 0, cutoff: 20000, envOctaves: 0 });
    s.noteOn(1, 57, 1); // A3 220 Hz
    render(s, 0.3);
    s.pitch(1, 69); // A4 440 Hz
    render(s, 0.5);
    const x = render(s, 0.5);
    expect(bin(x, 440)).toBeGreaterThan(bin(x, 220) * 3);
    expect(s.activeVoices).toBe(1);
  });

  it("PolyBLEP saw aliases far less than a naive saw (10 kHz-range test)", () => {
    const f0 = 4700, n = 9600;
    const blep = new Float32Array(n), naive = new Float32Array(n);
    let t = 0;
    const dt = f0 / SR;
    for (let i = 0; i < n; i++) {
      blep[i] = blepSaw(t, dt);
      naive[i] = 2 * t - 1;
      t += dt;
      if (t >= 1) t -= 1;
    }
    // Harmonic 9 (42.3 kHz) folds to 5.7 kHz; harmonic 6 (28.2 kHz) folds to 19.8 kHz.
    for (const alias of [5700, 19800]) {
      expect(bin(blep, alias)).toBeLessThan(bin(naive, alias) * 0.5);
    }
    expect(bin(blep, f0)).toBeGreaterThan(0.25);
  });
});
