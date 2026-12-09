import { describe, expect, it } from "vitest";
import { HandStateMachine } from "../src/vision/handState";

const run = (sm: HandStateMachine, seq: (number | null)[], start = 0, dt = 33) =>
  seq.map((p, i) => sm.update(p, start + i * dt));

describe("HandStateMachine", () => {
  it("needs acquire frames before tracking, then a debounced pinch to engage", () => {
    const sm = new HandStateMachine();
    const ev = run(sm, [0.9, 0.9, 0.9, 0.1, 0.1]);
    expect(ev.slice(0, 4).every((e) => e === null)).toBe(true);
    expect(ev[4]).toEqual({ type: "engage" });
    expect(sm.phase).toBe("ENGAGED");
  });

  it("does not engage on a single-frame pinch glitch", () => {
    const sm = new HandStateMachine();
    const ev = run(sm, [0.9, 0.9, 0.9, 0.1, 0.9, 0.1, 0.9]);
    expect(ev.some((e) => e?.type === "engage")).toBe(false);
  });

  it("applies hysteresis: values between on/off thresholds keep the note", () => {
    const sm = new HandStateMachine();
    run(sm, [0.9, 0.9, 0.9, 0.1, 0.1]);
    const ev = run(sm, [0.3, 0.35, 0.3, 0.38], 1000);
    expect(ev.every((e) => e === null)).toBe(true);
    expect(sm.phase).toBe("ENGAGED");
    const rel = run(sm, [0.6, 0.6], 2000);
    expect(rel[1]).toEqual({ type: "release", reason: "open" });
  });

  it("keeps sounding during a short dropout and resumes", () => {
    const sm = new HandStateMachine();
    run(sm, [0.9, 0.9, 0.9, 0.1, 0.1]);
    expect(sm.update(null, 1000)).toBeNull();
    expect(sm.phase).toBe("GRACE");
    expect(sm.update(0.1, 1100)).toBeNull();
    expect(sm.phase).toBe("ENGAGED");
  });

  it("releases after the grace period and requires a new pinch (re-arm)", () => {
    const sm = new HandStateMachine();
    run(sm, [0.9, 0.9, 0.9, 0.1, 0.1]);
    sm.update(null, 1000);
    expect(sm.update(null, 1300)).toEqual({ type: "release", reason: "lost" });
    // Hand comes back already pinched: no note until it is re-acquired and pinches again.
    const ev = run(sm, [0.1, 0.1, 0.1], 2000);
    expect(ev.some((e) => e?.type === "engage")).toBe(false);
    expect(sm.phase).toBe("TRACKING");
  });
});
