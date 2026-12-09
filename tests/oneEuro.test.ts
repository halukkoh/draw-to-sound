import { describe, expect, it } from "vitest";
import { OneEuroFilter } from "../src/vision/oneEuro";

const noise = (i: number) => Math.sin(i * 12.9898) * 0.004; // deterministic pseudo-noise

describe("OneEuroFilter", () => {
  it("returns the first sample unchanged", () => {
    expect(new OneEuroFilter().filter(0.42, 0)).toBe(0.42);
  });

  it("removes most jitter from a still hand", () => {
    const f = new OneEuroFilter();
    const out: number[] = [];
    for (let i = 0; i < 120; i++) out.push(f.filter(0.5 + noise(i), i / 30));
    const tail = out.slice(60);
    const rawSpread = 0.008;
    const spread = Math.max(...tail) - Math.min(...tail);
    expect(spread).toBeLessThan(rawSpread * 0.5);
  });

  it("follows a fast movement with little lag", () => {
    const f = new OneEuroFilter();
    let y = 0;
    for (let i = 0; i <= 30; i++) y = f.filter(i / 30, i / 30); // 1 unit/s ramp
    // 1 unit/s ramp: residual lag under 0.04 units ≈ under 40 ms of lag
    expect(1 - y).toBeLessThan(0.04);
  });
});
