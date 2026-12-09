import type { HandView } from "./pipeline";

export type ToWorker =
  | { type: "init"; wasmBase: string; modelUrl: string; delegate: "GPU" | "CPU"; ring: SharedArrayBuffer | null }
  | { type: "frame"; bitmap: ImageBitmap; tMs: number; captureAbsMs: number }
  | { type: "configure"; settings: PipelineSettings };

/** Runtime-tunable subset of the pipeline config (lab sliders + calibration). */
export interface PipelineSettings {
  predictMs?: number;
  pinchOn?: number;
  pinchOff?: number;
  lanesTop?: number;
  lanesBottom?: number;
  pitchMode?: "restrike" | "glide";
  mode?: "notes" | "groove" | "jam";
}

export interface FrameTimings {
  /** Absolute ms when the camera captured the frame (rVFC captureTime) or when it was grabbed. */
  captureAbsMs: number;
  /** Absolute ms when the worker received the frame. */
  receivedAbsMs: number;
  inferenceMs: number;
  pipelineMs: number;
  /** Absolute ms when events were written to the audio ring. */
  doneAbsMs: number;
}

export type FromWorker =
  | { type: "ready"; delegate: string; initMs: number }
  | { type: "error"; message: string }
  | { type: "result"; views: HandView[]; timings: FrameTimings; eventCount: number };
