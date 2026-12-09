import { describe, expect, it } from "vitest";
import { Jam, PROGRESSION, JAM_LANES, laneNote } from "../src/audio/jam";
import { EV, GESTURE_FIST, GESTURE_WAVE } from "../src/audio/controlEvents";
import { instrumentById } from "../src/instruments/registry";
import type { InstrumentSpec, Slot } from "../src/audio/slots";

const SR = 48000;
const BLOCK = 128;

function makeJam() {
  const played: { slot: number; type: number; a: number; beat: number }[] = [];
  let jam: Jam;
  jam = new Jam({
    sampleRate: SR,
    kit: instrumentById("electronic-kit")!.kit!,
    bassPreset: { ...instrumentById("synth-bass")!.preset!, transpose: 0 },
    padPreset: instrumentById("warm-pad")!.preset!,
    makeSlot: (spec: InstrumentSpec, n: number): Slot => ({
      spec,
      event: (type, _id, a) => played.push({ slot: n, type, a, beat: jam.beat }),
      allOff: () => {},
      render: () => {},
    }),
  });
  jam.bpm = 120; // 2 beats per second → one 4-beat bar = 2 s
  const bufs = { m: new Float32Array(BLOCK), L: new Float32Array(BLOCK), R: new Float32Array(BLOCK) };
  let peak = 0;
  const run = (sec: number) => {
    for (let i = 0; i < Math.round((sec * SR) / BLOCK); i++) {
      bufs.m.fill(0);
      jam.render(bufs.m, bufs.L, bufs.R);
      for (const v of bufs.m) peak = Math.max(peak, Math.abs(v));
    }
  };
  return { jam, run, played, peak: () => peak };
}

describe("laneNote", () => {
  it("maps every lane to an ascending note of the chord's pentatonic scale", () => {
    for (const ch of PROGRESSION) {
      const notes = Array.from({ length: JAM_LANES }, (_, l) => laneNote(l, ch));
      for (let i = 1; i < notes.length; i++) expect(notes[i]).toBeGreaterThan(notes[i - 1]);
      const set = ch.minor ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9];
      for (const n of notes) expect(set).toContain((((n - ch.root) % 12) + 12) % 12);
      // register stays put across chords: lowest lane within a few semitones of A3
      expect(notes[0]).toBeGreaterThanOrEqual(57);
      expect(notes[0]).toBeLessThanOrEqual(60);
    }
    expect(Array.from({ length: JAM_LANES }, (_, l) => laneNote(l, PROGRESSION[0]))).toEqual([57, 60, 62, 64, 67, 69, 72]);
  });
});

describe("Jam", () => {
  it("is silent until a hand appears, then the band plays on its own", () => {
    const j = makeJam();
    j.run(0.5);
    expect(j.peak()).toBe(0);
    j.jam.setPresence(true);
    j.run(1);
    expect(j.jam.running).toBe(true);
    expect(j.peak()).toBeGreaterThan(0.05);
  });

  it("follows the chord progression one chord per bar", () => {
    const j = makeJam();
    j.jam.setPresence(true);
    j.run(0.1);
    expect(j.jam.chordIndex).toBe(0);
    j.run(2);
    expect(j.jam.chordIndex).toBe(1);
    // a lane maps to the current chord's notes
    const [, , midi] = j.jam.mapLive(EV.NOTE_ON, 0, 3, 0.8);
    expect(midi).toBe(laneNote(3, PROGRESSION[1]));
  });

  it("stops at the end of the bar after the hand leaves", () => {
    const j = makeJam();
    j.jam.setPresence(true);
    j.run(2.5);
    j.jam.setPresence(false);
    expect(j.jam.running).toBe(true);
    j.run(2);
    expect(j.jam.running).toBe(false);
  });

  it("raises the drum level with the hand's energy, one step per bar", () => {
    const j = makeJam();
    j.jam.setPresence(true);
    j.run(0.1);
    expect(j.jam.level).toBe(1);
    j.jam.energy = 1;
    j.run(2);
    expect(j.jam.level).toBe(2);
    j.run(4);
    expect(j.jam.level).toBe(4);
  });

  it("fist captures the last 4 bars as a loop layer that replays on the same beats", () => {
    const j = makeJam();
    j.jam.setPresence(true);
    j.run(0.01);
    // play one note in each bar: beat 1 of bars 0..3
    const playedAt: number[] = [];
    for (let bar = 0; bar < 4; bar++) {
      j.run(bar === 0 ? 0.49 : 1.5); // → beat bar*4 + 1
      playedAt.push(j.jam.beat);
      j.jam.mapLive(EV.NOTE_ON, 0, bar, 0.8);
      j.run(0.5);
      j.jam.mapLive(EV.NOTE_OFF, 0, 0, 0);
    }
    // now at beat 14: the nearest bar line (16) is ahead → capture waits for it
    j.jam.gesture(GESTURE_FIST);
    expect(j.jam.notice).toBe("waiting");
    j.run(1.2);
    expect(j.jam.layers).toHaveLength(1);
    expect(j.jam.notice).toBe("captured");
    j.run(7);
    const ons = j.played.filter((p) => p.type === EV.NOTE_ON);
    expect(ons).toHaveLength(4);
    // replayed 16 beats after the original, within one audio block
    ons.forEach((p, i) => expect(Math.abs(p.beat - (playedAt[i] + 16))).toBeLessThan(0.006));
    // and with the pitch of the chord it was played on
    expect(ons.map((p) => p.a)).toEqual([0, 1, 2, 3].map((b) => laneNote(b, PROGRESSION[b])));
  });

  it("a fist mid-bar waits for the bar line, and nothing played means no layer", () => {
    const j = makeJam();
    j.jam.setPresence(true);
    j.run(9); // beat 18 → nearest bar line 20 is ahead
    j.jam.gesture(GESTURE_FIST);
    expect(j.jam.notice).toBe("waiting");
    expect(j.jam.pendingCapture).toBe(20);
    j.run(1.2);
    expect(j.jam.pendingCapture).toBeNull();
    expect(j.jam.notice).toBe("empty");
    expect(j.jam.layers).toHaveLength(0);
  });

  it("wave removes the last layer", () => {
    const j = makeJam();
    j.jam.setPresence(true);
    j.run(0.5);
    j.jam.mapLive(EV.NOTE_ON, 0, 2, 0.8);
    j.run(7.5);
    j.jam.gesture(GESTURE_FIST);
    j.run(0.1);
    expect(j.jam.layers).toHaveLength(1);
    j.jam.gesture(GESTURE_WAVE);
    expect(j.jam.layers).toHaveLength(0);
    expect(j.jam.notice).toBe("undo");
    j.jam.gesture(GESTURE_WAVE);
    expect(j.jam.notice).toBe("nothing");
  });
});
