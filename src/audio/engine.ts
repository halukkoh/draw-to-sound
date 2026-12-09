import workletUrl from "./engine.worklet.ts?worker&url";
import { SpscRing } from "./ringBuffer";
import { EV, RECORD_SIZE, RING_CAPACITY, nowAbsMs } from "./controlEvents";

export interface AudioStats {
  sampleRate: number;
  baseLatencyMs: number;
  outputLatencyMs: number;
  /** Control-queue latency samples (event written → drained by the worklet), ms. */
  queueLatencyMs: number[];
}

/** Owns the AudioContext, the engine worklet and the shared control ring. */
export class AudioEngine {
  readonly ctx: AudioContext;
  readonly ring: SpscRing;
  private node: AudioWorkletNode | null = null;
  private queueLatency: number[] = [];

  constructor() {
    if (!crossOriginIsolated) {
      throw new Error("Page is not cross-origin isolated: SharedArrayBuffer unavailable (check COOP/COEP headers).");
    }
    this.ctx = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
    this.ring = SpscRing.create(RING_CAPACITY, RECORD_SIZE);
  }

  async start(): Promise<void> {
    await this.ctx.audioWorklet.addModule(workletUrl);
    this.node = new AudioWorkletNode(this.ctx, "dts-engine", { outputChannelCount: [2] });
    this.node.port.postMessage({ type: "ring", sab: this.ring.buffer });
    this.node.port.onmessage = (e) => {
      if (e.data?.type === "latency") {
        this.queueLatency.push(...e.data.samples);
        if (this.queueLatency.length > 500) this.queueLatency.splice(0, this.queueLatency.length - 500);
      }
    };
    this.node.connect(this.ctx.destination);
    await this.ctx.resume();
  }

  send(type: number, id = 0, a = 0, b = 0): boolean {
    return this.ring.push([type, id, a, b, nowAbsMs()]);
  }

  click(): void {
    this.send(EV.CLICK, 0, 0.8);
  }

  stats(): AudioStats {
    return {
      sampleRate: this.ctx.sampleRate,
      baseLatencyMs: (this.ctx.baseLatency ?? 0) * 1000,
      outputLatencyMs: ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0) * 1000,
      queueLatencyMs: this.queueLatency.slice(-120),
    };
  }
}
