import { describe, expect, it } from "vitest";
import { RadialMenu } from "../src/lab/radialMenu";
import type { HandView } from "../src/vision/pipeline";

const items = ["a", "b", "c", "d", "e", "f"].map((id, i) => ({ id, label: id, hue: i * 60 }));
const view = (x: number, y: number, phase: HandView["phase"], silent: boolean): HandView => ({
  id: 0, handedness: "Right", phase, tip: { x, y }, pinch: 0, speed: 0, midi: null, silent, fist: false, waved: false, landmarks: [],
});

describe("RadialMenu", () => {
  it("opens after the dwell, follows the hand direction and selects on release", () => {
    const m = new RadialMenu(items);
    let t = 0;
    for (let i = 0; i < 10; i++) expect(m.update([view(0.95, 0.5, "ENGAGED", true)], (t += 60), 1)).toBeNull();
    expect(m.state).toBe("open");
    // move straight down from the centre → slice index 3 of 6 ("d")
    m.update([view(m.center.x, m.center.y + 0.25, "ENGAGED", true)], (t += 30), 1);
    expect(m.hovered).toBe(3);
    expect(m.update([view(m.center.x, m.center.y + 0.25, "TRACKING", false)], (t += 30), 1)).toBe("d");
    expect(m.state).toBe("closed");
  });

  it("does not open if the pinch is released before the dwell", () => {
    const m = new RadialMenu(items);
    m.update([view(0.95, 0.5, "ENGAGED", true)], 0, 1);
    m.update([view(0.95, 0.5, "ENGAGED", true)], 200, 1);
    m.update([view(0.95, 0.5, "TRACKING", false)], 260, 1);
    expect(m.state).toBe("closed");
  });

  it("cancels when released in the centre", () => {
    const m = new RadialMenu(items);
    for (let t = 0; t <= 600; t += 60) m.update([view(0.95, 0.5, "ENGAGED", true)], t, 1);
    m.update([view(m.center.x, m.center.y, "ENGAGED", true)], 700, 1);
    expect(m.update([view(m.center.x, m.center.y, "TRACKING", false)], 760, 1)).toBeNull();
  });

  it("ignores normal playing pinches", () => {
    const m = new RadialMenu(items);
    for (let t = 0; t < 2000; t += 33) m.update([view(0.4, 0.5, "ENGAGED", false)], t, 1);
    expect(m.state).toBe("closed");
  });
});
