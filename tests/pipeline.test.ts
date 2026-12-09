import { describe, expect, it } from "vitest";
import { GesturePipeline, DEFAULT_PIPELINE, JAM_LANES } from "../src/vision/pipeline";
import { EV, GESTURE_FIST, GESTURE_WAVE } from "../src/audio/controlEvents";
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

describe("GesturePipeline groove mode", () => {
  it("pinch starts the groove at the band's level and moving changes the level (no re-strike)", () => {
    const p = new GesturePipeline({ ...DEFAULT_PIPELINE, predictMs: 0, mode: "groove" });
    const ev: number[][] = [];
    let t = 0;
    const step = (y: number, d: number) => ev.push(...p.process([{ landmarks: hand(0.5, y, d), handedness: "Right", score: 1 }], (t += 33)).events);
    for (let i = 0; i < 5; i++) step(0.8, 0.08);
    for (let i = 0; i < 5; i++) step(0.8, 0.005);
    for (let i = 0; i < 40; i++) step(0.8 - i * 0.017, 0.005);
    for (let i = 0; i < 5; i++) step(0.12, 0.08);
    const ons = ev.filter((e) => e[0] === EV.NOTE_ON);
    expect(ons).toHaveLength(1);
    expect(ons[0][2]).toBe(0);
    const levels = ev.filter((e) => e[0] === EV.PITCH).map((e) => e[2]);
    expect(levels.length).toBeGreaterThan(2);
    expect(Math.max(...levels)).toBe(5);
    expect(ev.filter((e) => e[0] === EV.NOTE_OFF)).toHaveLength(1);
  });
});

/** Hand with all four fingers extended by `len` above the knuckles (negative → curled into a fist). */
function poseHand(cx: number, cy: number, len: number, pinchDist: number | null): Pt[] {
  const lm: Pt[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy }));
  lm[0] = { x: cx, y: cy + 0.1 }; // wrist; middle MCP at (cx, cy) → handScale 0.1
  const knuckles: [number, number][] = [[5, -0.03], [9, 0], [13, 0.02], [17, 0.04]];
  for (const [i, dx] of knuckles) {
    lm[i] = { x: cx + dx, y: cy };
    lm[i + 3] = { x: cx + dx, y: cy - len }; // tip
  }
  lm[4] = pinchDist === null ? { x: cx - 0.09, y: cy + 0.04 } : { x: lm[8].x + pinchDist, y: lm[8].y };
  return lm;
}

describe("GesturePipeline jam gestures", () => {
  const jamPipe = () => new GesturePipeline({ ...DEFAULT_PIPELINE, predictMs: 0, mode: "jam" });
  const run = (p: GesturePipeline, frames: Pt[][], t0 = 0) => {
    const evs: number[][] = [];
    frames.forEach((lm, i) => evs.push(...p.process([{ landmarks: lm, handedness: "Right", score: 1 }], t0 + i * 33).events));
    return evs;
  };

  it("a held fist sends one GESTURE_FIST and no note", () => {
    const p = jamPipe();
    const frames = [...Array(5).fill(poseHand(0.5, 0.5, 0.1, null)), ...Array(20).fill(poseHand(0.5, 0.5, -0.01, 0.004))];
    const evs = run(p, frames);
    expect(evs.filter((e) => e[0] === EV.GESTURE && e[2] === GESTURE_FIST)).toHaveLength(1);
    expect(evs.filter((e) => e[0] === EV.NOTE_ON)).toHaveLength(0);
  });

  it("an open palm waved left-right sends GESTURE_WAVE once", () => {
    const p = jamPipe();
    const frames: Pt[][] = [];
    for (let i = 0; i < 40; i++) frames.push(poseHand(0.5 + 0.08 * Math.sin(i / 2), 0.5, 0.1, null));
    const evs = run(p, frames);
    expect(evs.filter((e) => e[0] === EV.GESTURE && e[2] === GESTURE_WAVE)).toHaveLength(1);
    expect(evs.filter((e) => e[0] === EV.NOTE_ON)).toHaveLength(0);
  });

  it("pinching plays a lane number (0..6), not a MIDI note", () => {
    const p = jamPipe();
    const frames = [...Array(5).fill(poseHand(0.5, 0.5, 0.1, null)), ...Array(10).fill(poseHand(0.5, 0.5, 0.1, 0.004))];
    const on = run(p, frames).find((e) => e[0] === EV.NOTE_ON)!;
    expect(on[2]).toBeGreaterThanOrEqual(0);
    expect(on[2]).toBeLessThan(JAM_LANES);
  });

  it("slow hand movement is not a wave", () => {
    const p = jamPipe();
    const frames: Pt[][] = [];
    for (let i = 0; i < 120; i++) frames.push(poseHand(0.3 + 0.004 * i, 0.5, 0.1, null));
    expect(run(p, frames).filter((e) => e[0] === EV.GESTURE)).toHaveLength(0);
  });

  it("notes mode sends no gestures", () => {
    const p = new GesturePipeline({ ...DEFAULT_PIPELINE, predictMs: 0 });
    const frames = Array(20).fill(poseHand(0.5, 0.5, -0.01, null));
    expect(run(p, frames).filter((e) => e[0] === EV.GESTURE)).toHaveLength(0);
  });
});
