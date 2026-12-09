import { describe, expect, it } from "vitest";
import { strokeToEvents } from "../src/draw/strokeToEvents";
import { EV } from "../src/audio/controlEvents";

const opts = (mode: "notes" | "groove" = "notes") => ({
  loopBeats: 4,
  stepsPerBeat: 4, // 16 cells
  laneAt: (y: number) => Math.floor((1 - y) * 10), // 10 lanes, bottom = 0
  laneValue: (lane: number) => 60 + lane,
  mode,
  velocity: 0.8,
  idBase: 100,
});
const rows = (ev: number[]) => Array.from({ length: ev.length / 5 }, (_, i) => ev.slice(i * 5, i * 5 + 5));

describe("strokeToEvents", () => {
  it("a horizontal line is one long note", () => {
    const r = rows(strokeToEvents([{ x: 0.0, y: 0.55 }, { x: 0.5, y: 0.55 }], opts()));
    expect(r.filter((e) => e[1] === EV.NOTE_ON)).toHaveLength(1);
    const on = r.find((e) => e[1] === EV.NOTE_ON)!;
    const off = r.find((e) => e[1] === EV.NOTE_OFF)!;
    expect(on[3]).toBe(64);
    expect(on[0]).toBe(0);
    expect(off[0]).toBeCloseTo(2.25, 5); // the line covers cells 0–8
  });

  it("a rising line plays rising notes in time order", () => {
    const r = rows(strokeToEvents([{ x: 0.1, y: 0.95 }, { x: 0.9, y: 0.05 }], opts()));
    const ons = r.filter((e) => e[1] === EV.NOTE_ON);
    expect(ons.length).toBeGreaterThan(5);
    for (let i = 1; i < ons.length; i++) {
      expect(ons[i][0]).toBeGreaterThanOrEqual(ons[i - 1][0]);
      expect(ons[i][3]).toBeGreaterThanOrEqual(ons[i - 1][3]);
    }
  });

  it("drawing right-to-left gives the same score as left-to-right", () => {
    const a = strokeToEvents([{ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.7 }], opts());
    const b = strokeToEvents([{ x: 0.6, y: 0.7 }, { x: 0.2, y: 0.3 }], opts());
    const norm = (ev: number[]) => rows(ev).map((e) => [e[0], e[1], e[3]]);
    expect(norm(b)).toEqual(norm(a));
  });

  it("every note is closed and ids are not shared by overlapping notes", () => {
    const pts = Array.from({ length: 40 }, (_, i) => ({ x: i / 40, y: 0.5 + 0.3 * Math.sin(i) }));
    const r = rows(strokeToEvents(pts, opts()));
    const open = new Set<number>();
    for (const e of r) {
      if (e[1] === EV.NOTE_ON) {
        expect(open.has(e[2])).toBe(false);
        open.add(e[2]);
      } else if (e[1] === EV.NOTE_OFF) open.delete(e[2]);
    }
    expect(open.size).toBe(0);
  });

  it("groove mode: one voice, level changes as PITCH, closed at the end", () => {
    const r = rows(strokeToEvents([{ x: 0, y: 0.9 }, { x: 0.99, y: 0.1 }], opts("groove")));
    expect(r.filter((e) => e[1] === EV.NOTE_ON)).toHaveLength(1);
    expect(r.filter((e) => e[1] === EV.PITCH).length).toBeGreaterThan(3);
    expect(r[r.length - 1][1]).toBe(EV.NOTE_OFF);
  });
});
