/**
 * Calibration v1 (spec 03 §8): derives the personal play area and pinch thresholds
 * from samples recorded while the user follows on-screen prompts. Pure functions → unit-tested.
 */
export interface Calibration {
  version: 1;
  /** Play area in normalised image y (0 = top). */
  top: number;
  bottom: number;
  pinchOn: number;
  pinchOff: number;
  createdAt: string;
}

const STORAGE_KEY = "dts.calibration.v1";

function percentile(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
}

/**
 * @param highYs fingertip y while the hand is held at its comfortable highest point
 * @param lowYs  fingertip y while held at its comfortable lowest point
 * Uses robust percentiles and pulls the edges in by 8% so the extreme notes stay reachable.
 */
export function computeReach(highYs: number[], lowYs: number[]): { top: number; bottom: number } | null {
  if (highYs.length < 5 || lowYs.length < 5) return null;
  const hi = percentile(highYs, 50);
  const lo = percentile(lowYs, 50);
  const span = lo - hi;
  if (span < 0.2) return null; // not enough vertical travel to be useful
  const margin = span * 0.08;
  return { top: Math.max(0.02, hi + margin), bottom: Math.min(0.98, lo - margin) };
}

/**
 * @param closed normalised pinch distances while pinching
 * @param open   normalised pinch distances with the hand relaxed/open
 * The engage threshold sits 30% of the way from closed to open, release at 50% (hysteresis).
 */
export function computePinchThresholds(closed: number[], open: number[]): { pinchOn: number; pinchOff: number } | null {
  if (closed.length < 5 || open.length < 5) return null;
  const c = percentile(closed, 75);
  const o = percentile(open, 25);
  const gap = o - c;
  if (gap < 0.15) return null; // pinch not distinguishable from open hand
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const pinchOn = clamp(c + 0.3 * gap, 0.12, 0.45);
  const pinchOff = clamp(c + 0.5 * gap, pinchOn + 0.08, 0.7);
  return { pinchOn, pinchOff };
}

export function loadCalibration(): Calibration | null {
  try {
    const c = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    return c?.version === 1 ? (c as Calibration) : null;
  } catch {
    return null;
  }
}

export function saveCalibration(c: Calibration): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(c));
}

/** Mean luma (0..1) and spread of a small RGBA frame — camera health check. */
export function frameLuma(rgba: Uint8ClampedArray): { mean: number; contrast: number } {
  let sum = 0, sumSq = 0;
  const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const y = (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) / 255;
    sum += y;
    sumSq += y * y;
  }
  const mean = sum / n;
  return { mean, contrast: Math.sqrt(Math.max(0, sumSq / n - mean * mean)) };
}

export function lightingAdvice(mean: number, contrast: number): string | null {
  if (mean < 0.18) return "Işık yetersiz: yüzünüze ve ellerinize önden ışık gelmesini sağlayın.";
  if (mean > 0.85) return "Görüntü çok parlak: kameraya doğrudan ışık gelmesin.";
  if (contrast < 0.06) return "Görüntü çok düz: arkanızdaki pencere veya güçlü ışık kamerayı yanıltıyor olabilir.";
  return null;
}
