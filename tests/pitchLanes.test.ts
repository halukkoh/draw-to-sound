import { describe, expect, it } from "vitest";
import { PitchLanes, laneToMidi, DEFAULT_LANES } from "../src/vision/pitchLanes";

const cfg = { ...DEFAULT_LANES, top: 0, bottom: 1, lanes: 10, magnet: 0.3 };
const yForCoord = (c: number) => 1 - c / cfg.lanes;

describe("pitch lanes", () => {
  it("maps lanes to the major pentatonic scale", () => {
    expect([0, 1, 2, 3, 4, 5].map((l) => laneToMidi(l, cfg))).toEqual([60, 62, 64, 67, 69, 72]);
  });

  it("higher hand = higher note", () => {
    const p = new PitchLanes(cfg);
    const low = p.midi(0.9);
    p.reset();
    expect(p.midi(0.1)).toBeGreaterThan(low);
  });

  it("does not flicker at a lane border (magnet hysteresis)", () => {
    const p = new PitchLanes(cfg);
    expect(p.lane(yForCoord(2.5))).toBe(2);
    expect(p.lane(yForCoord(3.1))).toBe(2); // only 10% into lane 3 → stay
    expect(p.lane(yForCoord(2.95))).toBe(2);
    expect(p.lane(yForCoord(3.35))).toBe(3); // 35% in → switch
    expect(p.lane(yForCoord(2.9))).toBe(3); // back 10% into lane 2 → stay on 3
  });

  it("jumps immediately across more than one lane", () => {
    const p = new PitchLanes(cfg);
    p.lane(yForCoord(1.5));
    expect(p.lane(yForCoord(4.05))).toBe(4);
  });
});
