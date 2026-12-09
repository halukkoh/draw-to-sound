import { describe, expect, it } from "vitest";
import { GesturePipeline, DEFAULT_PIPELINE } from "../src/vision/pipeline";
import { EV } from "../src/audio/controlEvents";
import type { Pt } from "../src/vision/handFeatures";

/** Synthetic hand: wrist at (cx, cy+0.15), middle MCP 0.1 above it; thumb tip at given distance from index tip. */
function hand(cx: number, tipY: number, pinchDist: number): Pt[] {
  const lm: Pt[] = Array.from({ length: 21 }, () => ({ x: cx, y: tipY + 0.1 }));
  lm[0] = { x: cx, y: tipY + 0.25 }; // wrist
  lm[9] = { x: cx, y: tipY + 0.15 }; // middle MCP → handScale 0.1
  lm[5] = { x: cx - 0.02, y: tipY + 0.15 };
  lm[13] = { x: cx + 0.02, y: tipY + 0.15 };
  lm[17] = { x: cx + 0.04, y: tipY + 0.16 };
  lm[8] = { x: cx, y: tipY }; // index tip
  lm[4] = { x: cx + pinchDist, y: tipY }; // thumb tip
  return lm;
}

describe("GesturePipeline", () => {
  it("emits NOTE_ON when pinching and NOTE_OFF when opening", () => {
    const p = new GesturePipeline({ ...DEFAULT_PIPELINE, predictMs: 0 });
    const all: number[] = [];
    let t = 0;
    const step = (pinch: number) => {
      const { events } = p.process([{ landmarks: hand(0.5, 0.5, pinch), handedness: "Right", score: 1 }], (t += 33));
      all.push(...events.map((e) => e[0]));
    };
    for (let i = 0; i < 5; i++) step(0.08); // open hand (0.8 scale)
    for (let i = 0; i < 20; i++) step(0.005); // pinched
    for (let i = 0; i < 20; i++) step(0.08); // open
    expect(all.filter((e) => e === EV.NOTE_ON)).toHaveLength(1);
    expect(all.filter((e) => e === EV.NOTE_OFF)).toHaveLength(1);
    expect(all.indexOf(EV.NOTE_ON)).toBeLessThan(all.indexOf(EV.NOTE_OFF));
  });

  it("produces no notes from an open hand moving around (no Midas touch)", () => {
    const p = new GesturePipeline(DEFAULT_PIPELINE);
    let n = 0;
    for (let i = 0; i < 300; i++) {
      const y = 0.3 + 0.3 * Math.sin(i / 10);
      n += p.process([{ landmarks: hand(0.5, y, 0.08), handedness: "Right", score: 1 }], i * 33).events.length;
    }
    expect(n).toBe(0);
  });

  it("releases a held note after the hand disappears for longer than the grace period", () => {
    const p = new GesturePipeline({ ...DEFAULT_PIPELINE, predictMs: 0 });
    let t = 0;
    for (let i = 0; i < 5; i++) p.process([{ landmarks: hand(0.5, 0.5, 0.08), handedness: "Right", score: 1 }], (t += 33));
    for (let i = 0; i < 10; i++) p.process([{ landmarks: hand(0.5, 0.5, 0.005), handedness: "Right", score: 1 }], (t += 33));
    const offs: number[] = [];
    for (let i = 0; i < 15; i++) offs.push(...p.process([], (t += 33)).events.map((e) => e[0]));
    expect(offs).toEqual([EV.NOTE_OFF]);
  });
});

describe("GesturePipeline menu zone and glide", () => {
  const run = (cfg: Partial<typeof DEFAULT_PIPELINE>, frames: [x: number, y: number, pinch: number][]) => {
    const p = new GesturePipeline({ ...DEFAULT_PIPELINE, predictMs: 0, ...cfg });
    const ev: number[][] = [];
    let t = 0;
    let last;
    for (const [x, y, d] of frames) {
      last = p.process([{ landmarks: hand(x, y, d), handedness: "Right", score: 1 }], (t += 33));
      ev.push(...last.events);
    }
    return { ev, last: last! };
  };

  it("a pinch that starts at the right edge plays nothing, even when it moves into the play area", () => {
    const frames: [number, number, number][] = [];
    for (let i = 0; i < 5; i++) frames.push([0.95, 0.5, 0.08]);
    for (let i = 0; i < 10; i++) frames.push([0.95, 0.5, 0.005]);
    for (let i = 0; i < 20; i++) frames.push([0.95 - i * 0.03, 0.3 + i * 0.02, 0.005]);
    const { ev, last } = run({}, frames);
    expect(ev).toHaveLength(0);
    expect(last.views[0].silent).toBe(true);
  });

  it("glide mode sends PITCH instead of re-striking", () => {
    const frames: [number, number, number][] = [];
    for (let i = 0; i < 5; i++) frames.push([0.5, 0.7, 0.08]);
    for (let i = 0; i < 5; i++) frames.push([0.5, 0.7, 0.005]);
    for (let i = 0; i < 30; i++) frames.push([0.5, 0.7 - i * 0.015, 0.005]);
    const { ev } = run({ pitchMode: "glide" }, frames);
    expect(ev.filter((e) => e[0] === EV.NOTE_ON)).toHaveLength(1);
    expect(ev.filter((e) => e[0] === EV.PITCH).length).toBeGreaterThan(2);
    expect(ev.filter((e) => e[0] === EV.NOTE_OFF)).toHaveLength(0);
  });
});

describe("GesturePipeline drum mode", () => {
  it("an open hand striking down hits a pad once, without pinching", () => {
    const p = new GesturePipeline({ ...DEFAULT_PIPELINE, predictMs: 0, mode: "drums" });
    const ev: number[][] = [];
    let t = 0;
    const ys = [0.3, 0.3, 0.3, 0.33, 0.4, 0.5, 0.6, 0.68, 0.7, 0.7, 0.7, 0.69, 0.66, 0.6, 0.55, 0.5];
    for (const y of ys) ev.push(...p.process([{ landmarks: hand(0.45, y, 0.08), handedness: "Right", score: 1 }], (t += 33)).events);
    const ons = ev.filter((e) => e[0] === EV.NOTE_ON);
    expect(ons).toHaveLength(1);
    expect([36, 38, 42, 45, 48, 49]).toContain(ons[0][2]);
    expect(ev.filter((e) => e[0] === EV.NOTE_OFF)).toHaveLength(0);
  });

  it("pinching in drum mode plays nothing", () => {
    const p = new GesturePipeline({ ...DEFAULT_PIPELINE, predictMs: 0, mode: "drums" });
    let n = 0;
    for (let i = 0; i < 40; i++) n += p.process([{ landmarks: hand(0.5, 0.5, i < 10 ? 0.08 : 0.005), handedness: "Right", score: 1 }], i * 33).events.length;
    expect(n).toBe(0);
  });
});
