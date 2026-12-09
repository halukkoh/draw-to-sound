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
