/** MediaPipe hand landmark indices. */
export const LM = {
  WRIST: 0,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_TIP: 20,
} as const;

export interface Pt {
  x: number;
  y: number;
  z?: number;
}

export interface HandFeatures {
  /** Wrist → middle-finger MCP distance (normalised image units). All other distances are divided by this. */
  handScale: number;
  /** Thumb-tip ↔ index-tip distance / handScale. ~0.1 touching, ~1 open. */
  pinch: number;
  /** Mean fingertip distance from palm centre / handScale. */
  openness: number;
  /** Mean index..pinky fingertip distance from palm centre / handScale. ~0.5 fist, ~1.4 open hand. */
  curl: number;
  indexTip: Pt;
  palm: Pt;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Computes scale-invariant hand features from 21 normalised landmarks.
 * Uses only x/y: MediaPipe's z is relative and noisy, so it is not used for
 * thresholds in Phase 0.
 */
export function computeHandFeatures(lm: readonly Pt[]): HandFeatures {
  if (lm.length < 21) throw new Error(`expected 21 landmarks, got ${lm.length}`);
  const handScale = Math.max(dist(lm[LM.WRIST], lm[LM.MIDDLE_MCP]), 1e-6);
  const palmIdx: number[] = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];
  const palm = {
    x: palmIdx.reduce((s, i) => s + lm[i].x, 0) / palmIdx.length,
    y: palmIdx.reduce((s, i) => s + lm[i].y, 0) / palmIdx.length,
  };
  const tips: number[] = [LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP];
  const openness = tips.reduce((s, i) => s + dist(lm[i], palm), 0) / tips.length / handScale;
  const fingers: number[] = [LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP];
  const curl = fingers.reduce((s, i) => s + dist(lm[i], palm), 0) / fingers.length / handScale;
  return {
    handScale,
    curl,
    pinch: dist(lm[LM.THUMB_TIP], lm[LM.INDEX_TIP]) / handScale,
    openness,
    indexTip: { x: lm[LM.INDEX_TIP].x, y: lm[LM.INDEX_TIP].y },
    palm,
  };
}
