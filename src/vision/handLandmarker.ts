import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";

export const DEFAULT_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

export async function createHandLandmarker(opts: {
  wasmBase: string;
  modelUrl: string;
  delegate: "GPU" | "CPU";
  canvas?: OffscreenCanvas | HTMLCanvasElement;
  /** Module workers cannot use importScripts → load the ES-module build of the WASM loader. */
  useModule?: boolean;
}): Promise<HandLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(opts.wasmBase, opts.useModule ?? false);
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: opts.modelUrl, delegate: opts.delegate },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    ...(opts.canvas ? { canvas: opts.canvas } : {}),
  });
}
