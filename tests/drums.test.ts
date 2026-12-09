import { describe, expect, it } from "vitest";
import { DrumSynth, GM } from "../src/audio/drums";
import { AirDrumDetector, padAt } from "../src/vision/airDrum";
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

describe("AirDrumDetector", () => {
  it("fires once per downward swing and re-arms after the hand slows", () => {
    const d = new AirDrumDetector();
    const speeds = [0, 2, 6, 10, 12, 8, 3, 1, 0, -2, -4, -1, 0, 3, 7, 11, 6, 1];
    const hits = speeds.map((v, i) => d.update(v, i * 33)).filter((v) => v !== null);
    expect(hits).toHaveLength(2);
  });

  it("ignores slow movement and upward swings", () => {
    const d = new AirDrumDetector();
    for (let i = 0; i < 200; i++) expect(d.update(4 * Math.sin(i / 5), i * 33)).toBeNull();
    for (let i = 0; i < 20; i++) expect(d.update(-12, 7000 + i * 33)).toBeNull();
  });

  it("maps faster strikes to higher velocity", () => {
    const a = new AirDrumDetector().update(6, 0)!;
    const b = new AirDrumDetector().update(16, 0)!;
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThanOrEqual(1);
  });

  it("pads: bottom row kick / snare / hi-hat, top row toms + crash", () => {
    expect(padAt(0.1, 0.8).pad.name).toBe("Kick");
    expect(padAt(0.45, 0.8).pad.name).toBe("Snare");
    expect(padAt(0.85, 0.8).pad.name).toBe("Hi-hat");
    expect(padAt(0.85, 0.2).pad.name).toBe("Crash");
  });
});
