import { describe, expect, it } from "vitest";
import { computePinchThresholds, computeReach, frameLuma, lightingAdvice } from "../src/vision/calibration";

const around = (c: number, n = 20, spread = 0.01) => Array.from({ length: n }, (_, i) => c + Math.sin(i) * spread);

describe("calibration", () => {
  it("derives a play area inside the reached range", () => {
    const r = computeReach(around(0.2), around(0.8))!;
    expect(r.top).toBeGreaterThan(0.2);
    expect(r.bottom).toBeLessThan(0.8);
    expect(r.bottom - r.top).toBeGreaterThan(0.45);
  });

  it("rejects a play area with too little vertical travel", () => {
    expect(computeReach(around(0.45), around(0.55))).toBeNull();
  });

  it("places pinch thresholds between closed and open with hysteresis", () => {
    const t = computePinchThresholds(around(0.1, 20, 0.02), around(0.9, 20, 0.05))!;
    expect(t.pinchOn).toBeGreaterThan(0.1);
    expect(t.pinchOff).toBeGreaterThan(t.pinchOn);
    expect(t.pinchOff).toBeLessThan(0.9);
  });

  it("rejects indistinguishable pinch samples", () => {
    expect(computePinchThresholds(around(0.3), around(0.35))).toBeNull();
  });

  it("measures luma and flags dark frames", () => {
    const dark = new Uint8ClampedArray(4 * 100).fill(20);
    const { mean, contrast } = frameLuma(dark);
    expect(mean).toBeLessThan(0.1);
    expect(lightingAdvice(mean, contrast)).toMatch(/Işık yetersiz/);
  });
});
