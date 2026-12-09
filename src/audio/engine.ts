import workletUrl from "./engine.worklet.ts?worker&url";
import { SpscRing } from "./ringBuffer";
import { EV, RECORD_SIZE, RING_CAPACITY, nowAbsMs } from "./controlEvents";
import { toInt16 } from "./sampler";
import type { InstrumentSpec } from "./slots";
import type { LoopState } from "./looper";

export interface LoopInfo {
  state: LoopState;
  pos: number;
  beats: number;
  bars: number;
  countIn: number;
  recId: number | null;
  /** First take: the loop length is still open (ends when record is pressed again). */
  freeRun: boolean;
  tracks: { id: number; name: string; muted: boolean; draw: boolean; events: number }[];
}

export interface JamInfo {
  running: boolean;
  beat: number;
  chord: number;
  level: number;
  layers: string[];
  pending: number | null;
}

export interface InstrumentManifest {
  id: string;
  name: string;
  velocityLayers: number[];
  release: number;
  zones: { file: string; root: number; layer: number }[];
}

export interface LoadProgress {
  loaded: number;
  total: number;
  /** True once one full velocity layer covers the whole range (instrument is playable). */
  playable: boolean;
}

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
      if (e.data?.type === "step") this.onStep?.(e.data.step, e.data.level);
      else if (e.data?.type === "loop") {
        const { type: _t, tracks, ...rest } = e.data;
        this.loop = { ...this.loop, ...rest, ...(tracks ? { tracks } : {}) };
        this.onLoop?.(this.loop);
      }
      else if (e.data?.type === "jam") {
        const { type: _t, notice, ...rest } = e.data;
        this.jam = rest;
        this.jamAt = performance.now();
        if (notice) this.onJamNotice?.(notice);
      }
      else if (e.data?.type === "latency") {
        this.queueLatency.push(...e.data.samples);
        if (this.queueLatency.length > 500) this.queueLatency.splice(0, this.queueLatency.length - 500);
      }
    };
    this.node.connect(this.ctx.destination);
    await this.ctx.resume();
  }

  /**
   * Loads a multi-sample instrument progressively: the middle velocity layer first
   * (playable after ~1/5 of the download), then the remaining layers.
   */
  async loadInstrument(baseUrl: string, onProgress?: (p: LoadProgress) => void): Promise<InstrumentManifest> {
    if (!this.node) throw new Error("engine not started");
    const manifest: InstrumentManifest = await (await fetch(`${baseUrl}/instrument.json`)).json();
    const layers = manifest.velocityLayers;
    this.node.port.postMessage({ type: "instrument", layers, release: manifest.release });
    const mid = layers[Math.floor(layers.length / 2)];
    const order = [...manifest.zones].sort((a, b) => Number(b.layer === mid) - Number(a.layer === mid));
    const firstLayerCount = manifest.zones.filter((z) => z.layer === mid).length;
    let loaded = 0;
    const loadOne = async (z: InstrumentManifest["zones"][number]) => {
      const buf = await (await fetch(`${baseUrl}/${z.file}`)).arrayBuffer();
      const audio = await this.ctx.decodeAudioData(buf);
      const left = toInt16(audio.getChannelData(0));
      const right = audio.numberOfChannels > 1 ? toInt16(audio.getChannelData(1)) : left.slice();
      this.node!.port.postMessage(
        { type: "zone", root: z.root, layer: z.layer, sampleRate: audio.sampleRate, left, right },
        [left.buffer, right.buffer],
      );
      loaded++;
      onProgress?.({ loaded, total: order.length, playable: loaded >= firstLayerCount });
    };
    // Middle layer first (in parallel), then the rest with limited concurrency.
    await Promise.all(order.slice(0, firstLayerCount).map(loadOne));
    const rest = order.slice(firstLayerCount);
    const workers = Array.from({ length: 6 }, async () => {
      while (rest.length) await loadOne(rest.shift()!);
    });
    await Promise.all(workers);
    return manifest;
  }

  send(type: number, id = 0, a = 0, b = 0): boolean {
    return this.ring.push([type, id, a, b, nowAbsMs()]);
  }

  /** Groove sequencer step callback (drums). */
  onStep: ((step: number, level: number) => void) | null = null;

  setBpm(bpm: number): void {
    this.node?.port.postMessage({ type: "bpm", bpm });
  }

  /** Switches the live instrument. Held notes are released; loop tracks keep their own instruments. */
  selectInstrument(spec: InstrumentSpec, opts: { bass?: boolean } = {}): void {
    this.node?.port.postMessage({ type: "select", spec, bass: !!opts.bass });
  }

  /** Latest jam state (zero-click mode) and when it arrived (performance.now()). */
  jam: JamInfo = { running: false, beat: 0, chord: 0, level: 1, layers: [], pending: null };
  jamAt = 0;
  onJamNotice: ((n: string) => void) | null = null;

  jamCommand(action: "enable" | "presence" | "energy" | "capture" | "undo" | "clear", args: Record<string, unknown> = {}): void {
    this.node?.port.postMessage({ type: "jam", action, ...args });
  }

  /** Latest looper state from the audio thread. */
  loop: LoopInfo = { state: "idle", pos: 0, beats: 8, bars: 2, countIn: 0, recId: null, freeRun: false, tracks: [] };
  onLoop: ((l: LoopInfo) => void) | null = null;

  loopCommand(action: "record" | "clear" | "mute" | "remove" | "bars" | "metronome" | "transport" | "draw", args: Record<string, unknown> = {}): void {
    this.node?.port.postMessage({ type: "loop", action, ...args });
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
