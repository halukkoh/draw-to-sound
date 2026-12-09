/**
 * Gesture radial menu (spec 03 §"Pinch + dwell", spec 07 §Radyal menü):
 * pinch at the right screen edge and hold 500 ms → the menu opens; move the
 * pinched hand toward a slice; open the pinch to confirm. Releasing near the
 * centre cancels. Pure logic so it can be unit-tested; drawing lives in main.ts.
 */
import type { HandView } from "../vision/pipeline";

export interface MenuItem {
  id: string;
  label: string;
  hue: number;
}

export interface RadialMenuConfig {
  dwellMs: number;
  /** Dead radius around the centre, as a fraction of screen height. */
  innerR: number;
  /** Where the menu opens (normalised screen coords). y follows the hand. */
  centerX: number;
}

export const DEFAULT_RADIAL: RadialMenuConfig = { dwellMs: 500, innerR: 0.08, centerX: 0.72 };

export type MenuState = "closed" | "arming" | "open";

export class RadialMenu {
  state: MenuState = "closed";
  hovered = -1;
  center = { x: 0.72, y: 0.5 };
  private handId = -1;
  private armedAt = 0;
  private now = 0;

  constructor(public items: MenuItem[], private cfg: RadialMenuConfig = DEFAULT_RADIAL) {}

  /** 0..1 while arming, for the dwell ring. */
  get armProgress(): number {
    return this.state === "arming" ? Math.min(1, (this.now - this.armedAt) / this.cfg.dwellMs) : 0;
  }

  get innerR(): number {
    return this.cfg.innerR;
  }

  /** Slice under a point; `aspect` = width / height so distances are measured in screen-height units. */
  sliceAt(x: number, y: number, aspect: number): number {
    const dx = (x - this.center.x) * aspect;
    const dy = y - this.center.y;
    if (Math.hypot(dx, dy) < this.cfg.innerR) return -1;
    const n = this.items.length;
    // 0 rad = straight up, clockwise (screen y points down).
    const a = (Math.atan2(dy, dx) + Math.PI / 2 + Math.PI * 4 + Math.PI / n) % (Math.PI * 2);
    return Math.floor(a / ((Math.PI * 2) / n)) % n;
  }

  /** Feed every frame's hand views. Returns the chosen item id when a selection is confirmed. */
  update(views: HandView[], tMs: number, aspect: number): string | null {
    this.now = tMs;
    if (this.state === "closed") {
      const v = views.find((h) => h.silent && h.phase === "ENGAGED");
      if (v) {
        this.state = "arming";
        this.handId = v.id;
        this.armedAt = tMs;
      }
      return null;
    }
    const v = views.find((h) => h.id === this.handId);
    const held = !!v && v.silent && (v.phase === "ENGAGED" || v.phase === "GRACE");
    if (this.state === "arming") {
      if (!held) this.close();
      else if (tMs - this.armedAt >= this.cfg.dwellMs) {
        this.state = "open";
        this.center = { x: this.cfg.centerX, y: Math.min(0.72, Math.max(0.28, v!.tip.y)) };
        this.hovered = -1;
      }
      return null;
    }
    // open
    if (v && held) {
      if (v.phase === "ENGAGED") this.hovered = this.sliceAt(v.tip.x, v.tip.y, aspect);
      return null;
    }
    const chosen = v && v.phase !== "ABSENT" && this.hovered >= 0 ? this.items[this.hovered].id : null;
    this.close();
    return chosen;
  }

  close(): void {
    this.state = "closed";
    this.hovered = -1;
    this.handId = -1;
  }
}
