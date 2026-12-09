import { describe, expect, it } from "vitest";
import { SpscRing } from "../src/audio/ringBuffer";

describe("SpscRing", () => {
  it("round-trips records in order", () => {
    const r = SpscRing.create(8, 3);
    r.push([1, 2, 3]);
    r.push([4, 5, 6]);
    expect(r.available()).toBe(2);
    const out = new Float64Array(3);
    expect(r.pop(out)).toBe(true);
    expect([...out]).toEqual([1, 2, 3]);
    r.pop(out);
    expect([...out]).toEqual([4, 5, 6]);
    expect(r.pop(out)).toBe(false);
  });

  it("drops writes when full instead of overwriting", () => {
    const r = SpscRing.create(4, 1); // usable capacity = 3
    expect([r.push([1]), r.push([2]), r.push([3]), r.push([4])]).toEqual([true, true, true, false]);
    expect(r.available()).toBe(3);
  });

  it("wraps around many times", () => {
    const r = SpscRing.create(5, 2);
    const out = [0, 0];
    for (let i = 0; i < 100; i++) {
      r.push([i, -i]);
      r.pop(out);
      expect(out).toEqual([i, -i]);
    }
  });

  it("can be re-opened on the same buffer (worker / worklet side)", () => {
    const a = SpscRing.create(8, 2);
    const b = new SpscRing(a.buffer, 8, 2);
    a.push([7, 8]);
    const out = [0, 0];
    expect(b.pop(out)).toBe(true);
    expect(out).toEqual([7, 8]);
  });
});
