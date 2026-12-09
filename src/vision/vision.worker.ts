/**
 * Spike S1: hand tracking off the main thread.
 * Receives ImageBitmaps, runs MediaPipe Hand Landmarker (GPU delegate via
 * OffscreenCanvas when available), runs the gesture pipeline and writes
 * control events straight into the audio ring buffer.
 */
import type { HandLandmarker } from "@mediapipe/tasks-vision";
import { createHandLandmarker } from "./handLandmarker";
import { GesturePipeline, DEFAULT_PIPELINE, type HandInput } from "./pipeline";
import { SpscRing } from "../audio/ringBuffer";
import { RECORD_SIZE, RING_CAPACITY, nowAbsMs } from "../audio/controlEvents";
import type { FromWorker, ToWorker } from "./messages";

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

let landmarker: HandLandmarker | null = null;
let ring: SpscRing | null = null;
const pipeline = new GesturePipeline(DEFAULT_PIPELINE);
let lastTs = -1;

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  try {
    if (msg.type === "init") {
      const t0 = performance.now();
      ring = msg.ring ? new SpscRing(msg.ring, RING_CAPACITY, RECORD_SIZE) : null;
      let delegate = msg.delegate;
      try {
        landmarker = await createHandLandmarker({
          wasmBase: msg.wasmBase,
          modelUrl: msg.modelUrl,
          delegate,
          useModule: true,
          canvas: delegate === "GPU" ? new OffscreenCanvas(1, 1) : undefined,
        });
      } catch (err) {
        if (delegate !== "GPU") throw err;
        delegate = "CPU"; // GPU delegate unavailable in this worker → fall back, and report it
        landmarker = await createHandLandmarker({ wasmBase: msg.wasmBase, modelUrl: msg.modelUrl, delegate, useModule: true });
      }
      post({ type: "ready", delegate, initMs: performance.now() - t0 });
    } else if (msg.type === "configure") {
      const hand = { ...DEFAULT_PIPELINE.hand };
      if (msg.pinchOn !== undefined) hand.pinchOn = msg.pinchOn;
      if (msg.pinchOff !== undefined) hand.pinchOff = msg.pinchOff;
      pipeline.configure({ hand, ...(msg.predictMs !== undefined ? { predictMs: msg.predictMs } : {}) });
    } else if (msg.type === "frame") {
      const receivedAbsMs = nowAbsMs();
      if (!landmarker) {
        msg.bitmap.close();
        return;
      }
      const ts = msg.tMs <= lastTs ? lastTs + 1 : msg.tMs; // MediaPipe requires increasing timestamps
      lastTs = ts;
      const t0 = performance.now();
      const res = landmarker.detectForVideo(msg.bitmap, ts);
      const t1 = performance.now();
      msg.bitmap.close();
      const hands: HandInput[] = res.landmarks.map((lm, i) => ({
        // Mirror x so the result matches the mirrored preview; handedness flips accordingly.
        landmarks: lm.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })),
        handedness: res.handedness[i]?.[0]?.categoryName === "Left" ? "Right" : "Left",
        score: res.handedness[i]?.[0]?.score ?? 0,
      }));
      const { events, views } = pipeline.process(hands, ts);
      const sentAt = nowAbsMs();
      for (const ev of events) ring?.push([ev[0], ev[1], ev[2], ev[3], sentAt]);
      const t2 = performance.now();
      post({
        type: "result",
        views,
        eventCount: events.length,
        timings: {
          captureAbsMs: msg.captureAbsMs,
          receivedAbsMs,
          inferenceMs: t1 - t0,
          pipelineMs: t2 - t1,
          doneAbsMs: nowAbsMs(),
        },
      });
    }
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
