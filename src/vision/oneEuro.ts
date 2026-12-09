/**
 * One Euro Filter (Casiez, Roussel, Vogel — CHI 2012).
 * Adaptive low-pass: little lag at high speed, little jitter at low speed.
 * https://gery.casiez.net/1euro/
 */
export interface OneEuroParams {
  /** Minimum cutoff frequency in Hz (lower = smoother when still). */
  minCutoff: number;
  /** Speed coefficient (higher = less lag when moving fast). */
  beta: number;
  /** Cutoff for the derivative filter in Hz. */
  dCutoff: number;
}

/**
 * Tuned for normalised image coordinates (0..1), where a quick hand movement is
 * ~1–3 units/s. (Casiez's beta ≈ 0.007 assumes pixel units; normalised units need a far larger beta.)
 */
export const DEFAULT_ONE_EURO: OneEuroParams = { minCutoff: 1.0, beta: 3, dCutoff: 1.0 };

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class OneEuroFilter {
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev = 0;

  constructor(private params: OneEuroParams = DEFAULT_ONE_EURO) {}

  setParams(params: Partial<OneEuroParams>): void {
    this.params = { ...this.params, ...params };
  }

  reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
  }

  /** Last filtered derivative (units per second). */
  get derivative(): number {
    return this.dxPrev;
  }

  /** @param x raw value  @param tSec timestamp in seconds */
  filter(x: number, tSec: number): number {
    if (this.xPrev === null) {
      this.xPrev = x;
      this.tPrev = tSec;
      this.dxPrev = 0;
      return x;
    }
    const dt = Math.max(tSec - this.tPrev, 1e-4);
    const dx = (x - this.xPrev) / dt;
    const dxHat = this.dxPrev + alpha(this.params.dCutoff, dt) * (dx - this.dxPrev);
    const cutoff = this.params.minCutoff + this.params.beta * Math.abs(dxHat);
    const xHat = this.xPrev + alpha(cutoff, dt) * (x - this.xPrev);
    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = tSec;
    return xHat;
  }
}

/** One filter per axis of a 2D/3D point. */
export class OneEuroPoint {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;
  private fz: OneEuroFilter;
  constructor(params: OneEuroParams = DEFAULT_ONE_EURO) {
    this.fx = new OneEuroFilter(params);
    this.fy = new OneEuroFilter(params);
    this.fz = new OneEuroFilter(params);
  }
  filter(p: { x: number; y: number; z?: number }, tSec: number) {
    return {
      x: this.fx.filter(p.x, tSec),
      y: this.fy.filter(p.y, tSec),
      z: this.fz.filter(p.z ?? 0, tSec),
    };
  }
  /** Filtered velocity (units per second). */
  velocity() {
    return { x: this.fx.derivative, y: this.fy.derivative, z: this.fz.derivative };
  }
  reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }
}
