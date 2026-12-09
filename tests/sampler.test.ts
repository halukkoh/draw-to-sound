import { describe, expect, it } from "vitest";
import { Sampler, hermite, toInt16, type SampleZone } from "../src/audio/sampler";

const SR = 48000;
function sine(freq: number, seconds: number): Int16Array {
  const f = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < f.length; i++) f[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / SR);
  return toInt16(f);
}
const zone = (root: number, layer: number): SampleZone => {
  const s = sine(440 * Math.pow(2, (root - 69) / 12), 0.5);
  return { root, layer, sampleRate: SR, left: s, right: s };
};
const make = () => new Sampler({ maxVoices: 4, releaseSec: 0.1, stealFadeSec: 0.005, outputRate: SR });
const LAYERS = [3, 9, 16];

function renderBlocks(s: Sampler, blocks: number) {
  const L = new Float32Array(128), R = new Float32Array(128);
  let peak = 0;
  for (let b = 0; b < blocks; b++) {
    L.fill(0);
    R.fill(0);
    s.render(L, R);
    for (const v of L) peak = Math.max(peak, Math.abs(v));
  }
  return peak;
}

describe("Sampler", () => {
  it("returns false (so the caller can fall back) when nothing is loaded", () => {
    expect(make().noteOn(0, 60, 0.5, LAYERS)).toBe(false);
  });

  it("picks the velocity layer, then the nearest root", () => {
    const s = make();
    for (const l of LAYERS) for (const r of [57, 60, 63]) s.addZone(zone(r, l));
    expect(s.pickZone(61, 0.1, LAYERS)).toMatchObject({ layer: 3, root: 60 });
    expect(s.pickZone(62, 0.95, LAYERS)).toMatchObject({ layer: 16, root: 63 });
    expect(s.pickZone(61.5, 0.5, LAYERS)).toMatchObject({ layer: 9 });
  });

  it("falls back to the nearest loaded layer while others are still loading", () => {
    const s = make();
    s.addZone(zone(60, 9));
    expect(s.pickZone(60, 1, LAYERS)).toMatchObject({ layer: 9 });
  });

  it("plays, releases smoothly and frees the voice", () => {
    const s = make();
    s.addZone(zone(60, 9));
    s.noteOn(1, 60, 0.8, LAYERS);
    expect(renderBlocks(s, 4)).toBeGreaterThan(0.2);
    s.noteOff(1);
    renderBlocks(s, Math.ceil((0.12 * SR) / 128));
    expect(s.activeVoices).toBe(0);
  });

  it("louder velocity gives a louder voice within a layer", () => {
    const soft = make(), loud = make();
    for (const s of [soft, loud]) s.addZone(zone(60, 9));
    soft.noteOn(0, 60, 0.2, [9]);
    loud.noteOn(0, 60, 0.9, [9]);
    expect(renderBlocks(loud, 4)).toBeGreaterThan(renderBlocks(soft, 4));
  });

  it("steals a voice instead of failing when polyphony is exhausted", () => {
    const s = make();
    s.addZone(zone(60, 9));
    for (let i = 0; i < 6; i++) expect(s.noteOn(i, 60, 0.5, [9])).toBe(true);
    expect(s.activeVoices).toBe(4);
  });

  it("hermite interpolation passes through the sample points", () => {
    expect(hermite(0, 1, 2, 3, 0)).toBe(1);
    expect(hermite(0, 1, 2, 3, 1)).toBeCloseTo(2);
    expect(hermite(0, 1, 2, 3, 0.5)).toBeCloseTo(1.5);
  });
});
