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
  /** Count-in, then a first take with one note on beat 1, stopped after `stopAt` beats. */
  function firstTake(l: Looper, stopAt: number) {
    l.requestRecord(piano);
    runBeats(l, 4); // count-in
    runBeats(l, 1);
    l.record(EV.NOTE_ON, 0, 64, 0.8);
    runBeats(l, 0.5);
    l.record(EV.NOTE_OFF, 0, 0, 0);
    runBeats(l, stopAt - 1.5);
    l.cancel(); // record pressed again
  }

  it("counts in one bar with 4 clicks, then records", () => {
    const { l } = setup();
    expect(l.requestRecord(piano)).toBe(true);
    expect(l.state).toBe("countIn");
    const ticks = runBeats(l, 3.9);
    expect(ticks).toHaveLength(4);
    runBeats(l, 0.2);
    expect(l.state).toBe("recording");
    expect(l.freeRun).toBe(true);
    expect(l.tracks).toHaveLength(1);
  });

  it("the first take sets the loop length, rounded to whole bars", () => {
    const { l } = setup();
    firstTake(l, 8.3); // stopped just after 2 bars
    expect(l.bars).toBe(2);
    expect(l.state).toBe("playing");
    const { l: l2 } = setup();
    firstTake(l2, 7.2); // stopped a bit early → recording runs to the end of bar 2
    expect(l2.bars).toBe(2);
    expect(l2.state).toBe("recording");
    runBeats(l2, 1);
    expect(l2.state).toBe("playing");
  });

  it("plays recorded notes back at the same loop position on the next pass", () => {
    const { l, slots } = setup();
    firstTake(l, 4);
    runBeats(l, 0.1);
    expect(l.state).toBe("playing");
    expect(l.bars).toBe(1);
    while (l.pos < 1.01) l.advance(BLOCK);
    expect(slots[0].played[0]).toEqual([EV.NOTE_ON, 0, 64, 0.8]);
  });

  it("closes notes still held at the loop end", () => {
    const { l, slots } = setup();
    l.requestRecord(piano);
    runBeats(l, 4.5);
    l.record(EV.NOTE_ON, 1, 60, 1);
    runBeats(l, 3);
    l.cancel(); // 1 bar loop, note still held
    runBeats(l, 4);
    runBeats(l, 4);
    const types = slots[0].played.map((e) => e[0]);
    expect(types).toContain(EV.NOTE_ON);
    expect(types).toContain(EV.NOTE_OFF);
  });

  it("later takes start immediately, record exactly one loop and stack as a new track", () => {
    const { l } = setup();
    firstTake(l, 8);
    runBeats(l, 2.5); // somewhere in the loop
    expect(l.state).toBe("playing");
    const startPos = l.pos;
    expect(l.requestRecord({ kind: "synth", name: "Synth Bass" })).toBe(true);
    expect(l.state).toBe("recording");
    expect(l.freeRun).toBe(false);
    l.record(EV.NOTE_ON, 0, 40, 1);
    runBeats(l, 7.9);
    expect(l.state).toBe("recording");
    runBeats(l, 0.2);
    expect(l.state).toBe("playing");
    expect(Math.abs(l.pos - startPos - 0.1)).toBeLessThan(0.05);
    expect(l.tracks.map((t) => t.name)).toEqual(["Grand Piano", "Synth Bass"]);
    expect(l.bars).toBe(2);
    // third take stacks too
    expect(l.requestRecord({ kind: "synth", name: "Warm Pad" })).toBe(true);
    l.record(EV.NOTE_ON, 0, 60, 1);
    runBeats(l, 8.1);
    expect(l.tracks).toHaveLength(3);
  });

  it("a groove that is already running when recording starts is captured", () => {
    const { l, slots } = setup();
    l.record(EV.NOTE_ON, 0, 2, 0.9); // live groove started before pressing record
    l.requestRecord({ kind: "drums", name: "Elektronik Davul" });
    runBeats(l, 4); // count-in
    runBeats(l, 4.1);
    l.cancel(); // 1-bar loop
    runBeats(l, 3.9);
    runBeats(l, 4);
    const played = slots[0].played;
    expect(played.find((e) => e[0] === EV.NOTE_ON)).toEqual([EV.NOTE_ON, 0, 2, 0.9]);
  });

  it("drops an empty take, and mute / remove / clear work", () => {
    const { l, slots } = setup();
    l.requestRecord(piano);
    runBeats(l, 8.5);
    l.cancel();
    runBeats(l, 4);
    expect(l.tracks).toHaveLength(0);
    expect(l.state).toBe("idle");

    firstTake(l, 4);
    runBeats(l, 0.1);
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
    firstTake(l, 4);
    runBeats(l, 0.1);
    l.bpm = 60;
    let fired = -1;
    for (let i = 0; i < (SR * 4) / BLOCK; i++) {
      const p = l.pos;
      l.advance(BLOCK);
      if (fired < 0 && slots[0].played.length) fired = p;
    }
    expect(fired).toBeGreaterThan(0.9);
    expect(fired).toBeLessThan(1.05);
  });
});

describe("Looper draw tracks", () => {
  it("strokes of one instrument go to one draw track and play on the loop", () => {
    const { l, slots } = setup();
    l.startTransport();
    expect(l.state).toBe("playing");
    expect(l.bars).toBe(2);
    l.addDrawEvents(piano, [0.5, EV.NOTE_ON, 1000, 60, 0.8, 1, EV.NOTE_OFF, 1000, 0, 0]);
    l.addDrawEvents(piano, [2, EV.NOTE_ON, 1064, 62, 0.8, 3, EV.NOTE_OFF, 1064, 0, 0]);
    expect(l.tracks).toHaveLength(1);
    expect(l.tracks[0].draw).toBe(true);
    runBeats(l, 8);
    expect(slots[0].played.filter((e) => e[0] === EV.NOTE_ON).map((e) => e[2])).toEqual([60, 62]);
  });
});
