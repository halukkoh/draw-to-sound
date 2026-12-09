/**
 * Control event wire format shared by the vision worker (producer) and the
 * AudioWorklet (consumer). Each event is one ring-buffer record of Float64s:
 *
 *  [0] type   [1] voice/hand id   [2] a   [3] b   [4] sentAtMs (performance.timeOrigin + now)
 */
export const RECORD_SIZE = 5;
export const RING_CAPACITY = 256;

export const EV = {
  NOTE_ON: 1, // a = midi note, b = velocity 0..1
  NOTE_OFF: 2,
  PITCH: 3, // a = midi note (glide target)
  EXPRESSION: 4, // a = 0..1
  CLICK: 5, // latency-test click, a = gain
  ALL_OFF: 6,
  GESTURE: 7, // a = GESTURE_FIST | GESTURE_WAVE
} as const;

/** Jam mode: lanes the hand plays (lane numbers on the wire; the engine maps them to chord notes). */
export const JAM_LANES = 7;

export const GESTURE_FIST = 1;
export const GESTURE_WAVE = 2;

/** Absolute wall-clock ms, comparable across window, worker and worklet-owning thread. */
export function nowAbsMs(): number {
  return performance.timeOrigin + performance.now();
}
