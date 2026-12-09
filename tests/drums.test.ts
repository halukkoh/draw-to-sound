import { describe, expect, it } from "vitest";
import { DrumSynth, GM, GrooveSequencer, GROOVES } from "../src/audio/drums";
import { INSTRUMENTS } from "../src/instruments/registry";

const SR = 48000;
const render = (d: DrumSynth, sec: number) => {
  const out = new Float32Array(Math.round(SR * sec));
  for (let i = 0; i < out.length; i += 128) d.render(out.subarray(i, Math.min(out.length, i + 128)));
  return out;
};
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe("DrumSynth", () => {
  for (const def of INSTRUMENTS.filter((d) => d.kind === "drums")) {
    for (const [piece, note] of Object.entries(GM)) {
      it(`${def.name} ${piece}: audible, bounded, decays to silence`, () => {
        const d = new DrumSynth(SR, def.kit!);
        expect(d.trigger(note, 0.9)).toBe(true);
        const x = render(d, 0.05);
        expect(peak(x)).toBeGreaterThan(0.05);
        expect(peak(x)).toBeLessThan(1.5);
        render(d, 10);
        expect(d.activeHits).toBe(0);
      });
    }
  }

  it("is louder at high velocity and ignores unknown notes", () => {
    const kit = INSTRUMENTS.find((d) => d.kind === "drums")!.kit!;
    const soft = new DrumSynth(SR, kit), hard = new DrumSynth(SR, kit);
    soft.trigger(38, 0.2);
    hard.trigger(38, 1);
    expect(peak(render(hard, 0.05))).toBeGreaterThan(peak(render(soft, 0.05)) * 2);
    expect(soft.trigger(60, 1)).toBe(false);
  });
});

describe("GrooveSequencer", () => {
  const kit = INSTRUMENTS.find((d) => d.kind === "drums")!.kit!;
  const run = (g: GrooveSequencer, sec: number) => {
    const out = new Float32Array(128);
    for (let i = 0; i < (SR * sec) / 128; i++) g.render(out.fill(0));
  };

  it("first step fires immediately on start and the bar keeps time", () => {
    const g = new GrooveSequencer(SR, new DrumSynth(SR, kit));
    g.bpm = 120;
    g.swing = 0;
    const steps: number[] = [];
    g.onStep = (s) => steps.push(s);
    g.start(2, 1);
    g.render(new Float32Array(128));
    expect(steps).toEqual([0]);
    run(g, 2); // 120 BPM: 16 steps per 2 s bar
    expect(steps.length).toBeGreaterThanOrEqual(16);
    expect(steps.length).toBeLessThanOrEqual(18);
  });

  it("level changes take effect; levels up to Coşkulu get busier (Fill is a fill)", () => {
    const count = (l: number) => Object.values(GROOVES[l]).join("").replace(/\./g, "").length;
    for (let l = 1; l < GROOVES.length - 1; l++) expect(count(l)).toBeGreaterThanOrEqual(count(l - 1));
    const g = new GrooveSequencer(SR, new DrumSynth(SR, kit));
    const levels: number[] = [];
    g.onStep = (_s, l) => levels.push(l);
    g.start(0, 1);
    run(g, 0.3);
    g.setLevel(4);
    run(g, 0.3);
    expect(levels[0]).toBe(0);
    expect(levels[levels.length - 1]).toBe(4);
  });

  it("release finishes the bar, then stops", () => {
    const g = new GrooveSequencer(SR, new DrumSynth(SR, kit));
    g.bpm = 120;
    const steps: number[] = [];
    g.onStep = (s) => steps.push(s);
    g.start(1, 1);
    run(g, 0.5);
    g.release();
    expect(g.playing).toBe(true);
    run(g, 3);
    expect(g.playing).toBe(false);
    expect(steps[steps.length - 1]).toBe(15);
  });
});

describe("GrooveSequencer.alignTo", () => {
  const kit = INSTRUMENTS.find((d) => d.kind === "drums")!.kit!;
  it("locks to the bar grid: on a step fires now, between steps waits for the next one", () => {
    const g = new GrooveSequencer(SR, new DrumSynth(SR, kit));
    g.bpm = 120;
    g.swing = 0;
    const base = (60 / 120 / 4) * SR; // 6000 samples per 16th
    const steps: number[] = [];
    g.onStep = (s) => steps.push(s);
    g.start(1, 1, 4 * base + 10); // just after step 4
    g.render(new Float32Array(128));
    expect(steps).toEqual([4]);
    const h = new GrooveSequencer(SR, new DrumSynth(SR, kit));
    h.bpm = 120;
    h.swing = 0;
    const hs: number[] = [];
    h.onStep = (s) => hs.push(s);
    h.start(1, 1, 4 * base + base / 2); // halfway to step 5
    h.render(new Float32Array(128));
    expect(hs).toEqual([]);
    for (let i = 0; i < 30; i++) h.render(new Float32Array(128));
    expect(hs).toEqual([5]);
  });
});
