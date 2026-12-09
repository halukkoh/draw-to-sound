import { describe, expect, it } from "vitest";
import { Looper } from "../src/audio/looper";
import { EV } from "../src/audio/controlEvents";
import type { InstrumentSpec, Slot } from "../src/audio/slots";

const SR = 48000;
const BLOCK = 128;

class FakeSlot implements Slot {
  played: number[][] = [];
  offs = 0;
  constructor(readonly spec: InstrumentSpec) {}
  event(type: number, id: number, a: number, b: number) {
    this.played.push([type, id, a, b]);
  }
  allOff() {
    this.offs++;
  }
  render() {}
}

function setup() {
  const slots: FakeSlot[] = [];
  const l = new Looper(SR, (spec) => {
    const s = new FakeSlot(spec);
    slots.push(s);
    return s;
  });
  l.bpm = 120; // 0.5 s per beat
  l.bars = 1; // 4 beats = 2 s loop
  return { l, slots };
}
const runBeats = (l: Looper, beats: number) => {
  const ticks: number[] = [];
  const blocks = Math.round((beats * 0.5 * SR) / BLOCK);
  for (let i = 0; i < blocks; i++) ticks.push(...l.advance(BLOCK).map(() => i));
  return ticks;
};
const piano: InstrumentSpec = { kind: "sampler", name: "Grand Piano" };

describe("Looper", () => {
  it("counts in one bar with 4 clicks, then records", () => {
    const { l } = setup();
    expect(l.requestRecord(piano)).toBe(true);
    expect(l.state).toBe("countIn");
    const ticks = runBeats(l, 3.9);
    expect(ticks).toHaveLength(4);
    runBeats(l, 0.2);
    expect(l.state).toBe("recording");
    expect(l.tracks).toHaveLength(1);
  });

  it("plays recorded notes back at the same loop position on the next pass", () => {
    const { l, slots } = setup();
    l.requestRecord(piano);
    runBeats(l, 4); // count-in
    runBeats(l, 1); // beat 1 of the loop
    const at = l.pos;
    l.record(EV.NOTE_ON, 0, 64, 0.8);
    runBeats(l, 1);
    l.record(EV.NOTE_OFF, 0, 0, 0);
    runBeats(l, 2.1); // loop wraps → recording ends
    expect(l.state).toBe("playing");
    expect(slots[0].played).toHaveLength(0);
    // advance to just past the recorded beat on the second pass
    while (l.pos < at + 0.01) l.advance(BLOCK);
    expect(slots[0].played[0]).toEqual([EV.NOTE_ON, 0, 64, 0.8]);
  });

  it("closes notes still held at the loop end", () => {
    const { l, slots } = setup();
    l.requestRecord(piano);
    runBeats(l, 4.5);
    l.record(EV.NOTE_ON, 1, 60, 1);
    runBeats(l, 4); // through the wrap without releasing
    runBeats(l, 4); // full second pass
    const types = slots[0].played.map((e) => e[0]);
    expect(types).toContain(EV.NOTE_ON);
    expect(types).toContain(EV.NOTE_OFF);
  });

  it("a second recording waits for the loop start and becomes another track", () => {
    const { l } = setup();
    l.requestRecord(piano);
    runBeats(l, 4.5);
    l.record(EV.NOTE_ON, 0, 60, 1);
    runBeats(l, 4);
    expect(l.state).toBe("playing");
    expect(l.requestRecord({ kind: "synth", name: "Analog Lead" })).toBe(true);
    expect(l.state).toBe("armed");
    runBeats(l, 4);
    expect(l.state).toBe("recording");
    expect(l.tracks.map((t) => t.name)).toEqual(["Grand Piano", "Analog Lead"]);
  });

  it("drops an empty take, and mute / remove / clear work", () => {
    const { l, slots } = setup();
    l.requestRecord(piano);
    runBeats(l, 8.5);
    expect(l.tracks).toHaveLength(0);
    expect(l.state).toBe("idle");

    l.requestRecord(piano);
    runBeats(l, 4.5);
    l.record(EV.NOTE_ON, 0, 60, 1);
    runBeats(l, 4);
    const id = l.tracks[0].id;
    l.setMuted(id, true);
    const before = slots[1].played.length;
    runBeats(l, 4);
    expect(slots[1].played.length).toBe(before);
    l.remove(id);
    expect(l.tracks).toHaveLength(0);
    expect(l.state).toBe("idle");
  });

  it("keeps positions in beats: a tempo change keeps events in place musically", () => {
    const { l, slots } = setup();
    l.requestRecord(piano);
    runBeats(l, 4);
    runBeats(l, 2); // beat 2
    l.record(EV.NOTE_ON, 0, 67, 1);
    runBeats(l, 2.1);
    l.bpm = 60;
    // at 60 BPM a beat is 1 s; the note must come back at beat 2 of the loop
    let fired = -1;
    for (let i = 0; i < (SR * 4) / BLOCK; i++) {
      const p = l.pos;
      l.advance(BLOCK);
      if (fired < 0 && slots[0].played.length) fired = p;
    }
    expect(fired).toBeGreaterThan(1.9);
    expect(fired).toBeLessThan(2.05);
  });
});
