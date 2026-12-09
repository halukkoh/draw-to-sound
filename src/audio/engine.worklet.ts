/// <reference lib="es2022" />
/**
 * Audio engine worklet. Drains the control ring every render quantum and feeds
 * the live instrument slot and the looper. The shared piano sampler is rendered
 * once; synth and drum slots render per instance (live + one per loop track).
 * The production core will move to WASM (spec 06).
 */
import { SpscRing } from "./ringBuffer";
import { EV, RECORD_SIZE, RING_CAPACITY } from "./controlEvents";
import { Sampler } from "./sampler";
import { makeSlot, type InstrumentSpec, type Slot, type SlotContext } from "./slots";
import { Looper, type LoopTick } from "./looper";
import { Jam } from "./jam";
import { instrumentById } from "../instruments/registry";

declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const PIANO: InstrumentSpec = { kind: "sampler", name: "Grand Piano" };

class EngineProcessor extends AudioWorkletProcessor {
  private ring: SpscRing | null = null;
  private rec = new Float64Array(RECORD_SIZE);
  private clickRemaining = 0;
  private clickGain = 0;
  private expression = 1;
  private latencies: number[] = [];
  private sampler = new Sampler({ maxVoices: 64, releaseSec: 0.45, stealFadeSec: 0.005, outputRate: sampleRate });
  private allLayers: number[] = [];
  private bpm = 100;
  private ctx: SlotContext;
  private live: Slot;
  private looper: Looper;
  /** Zero-click jam mode (the app page); the lab page leaves it off. */
  private jamOn = false;
  private jam: Jam;
  private lastJamPost = 0;
  private lastNoticeSeq = 0;
  private ticks: { at: number; t: number; accent: boolean }[] = [];
  private lastPost = 0;
  private tracksDirty = true;
  private R = new Float32Array(128);
  private mono = new Float32Array(128);

  constructor() {
    super();
    this.ctx = {
      sampleRate,
      sampler: () => this.sampler,
      layers: () => this.allLayers,
      barPos: () => this.looper.barPos(),
      bpm: () => this.bpm,
    };
    // Only the live drum slot reports steps (for the on-screen bar).
    this.live = makeSlot(PIANO, { ...this.ctx, onStep: this.postStep });
    this.looper = new Looper(sampleRate, (spec, id) => makeSlot(spec, this.ctx, id * 100000));
    this.jam = new Jam({
      sampleRate,
      kit: instrumentById("electronic-kit")!.kit!,
      bassPreset: { ...instrumentById("synth-bass")!.preset!, transpose: 0 },
      padPreset: { ...instrumentById("warm-pad")!.preset!, gain: 0.06 },
      makeSlot: (spec, n) => makeSlot(spec, this.ctx, n * 1000 + 500000),
    });
    this.jam.onStep = this.postStep;

    this.port.onmessage = (e: MessageEvent) => {
      const d = e.data;
      switch (d?.type) {
        case "ring":
          this.ring = new SpscRing(d.sab, RING_CAPACITY, RECORD_SIZE);
          break;
        case "instrument":
          this.allLayers = d.layers;
          this.sampler = new Sampler({ maxVoices: 64, releaseSec: d.release ?? 0.45, stealFadeSec: 0.005, outputRate: sampleRate });
          break;
        case "zone":
          this.sampler.addZone({ root: d.root, layer: d.layer, sampleRate: d.sampleRate, left: d.left, right: d.right });
          break;
        case "select":
          this.live.allOff();
          this.live = makeSlot(d.spec as InstrumentSpec, { ...this.ctx, onStep: this.postStep });
          this.jam.liveSpec = d.spec;
          this.jam.bassMuted = !!d.bass;
          break;
        case "bpm":
          this.bpm = d.bpm;
          this.looper.bpm = d.bpm;
          this.jam.bpm = d.bpm;
          break;
        case "loop":
          this.loopCommand(d);
          break;
        case "jam":
          this.jamCommand(d);
          break;
      }
    };
  }

  private postStep = (step: number, level: number) => this.port.postMessage({ type: "step", step, level });

  private loopCommand(d: { action: string; id?: number; muted?: boolean; bars?: number; on?: boolean; spec?: InstrumentSpec; events?: number[] }) {
    const L = this.looper;
    switch (d.action) {
      case "record":
        if (L.state === "countIn" || L.state === "recording") L.cancel();
        else L.requestRecord(this.live.spec);
        break;
      case "clear":
        L.clear();
        break;
      case "transport":
        L.startTransport();
        break;
      case "draw":
        L.addDrawEvents(d.spec!, d.events!);
        break;
      case "mute":
        L.setMuted(d.id!, !!d.muted);
        break;
      case "remove":
        L.remove(d.id!);
        break;
      case "bars":
        if (L.tracks.length === 0 && d.bars) L.bars = d.bars;
        break;
      case "metronome":
        L.metronome = !!d.on;
        break;
    }
    this.tracksDirty = true;
    this.postLoop(true);
  }

  private jamCommand(d: { action: string; on?: boolean; present?: boolean; energy?: number }) {
    switch (d.action) {
      case "enable":
        this.jamOn = !!d.on;
        if (!this.jamOn) this.jam.setPresence(false);
        break;
      case "presence":
        if (this.jamOn) this.jam.setPresence(!!d.present);
        break;
      case "energy":
        this.jam.energy = Math.max(0, Math.min(1, d.energy ?? 0));
        break;
      case "capture":
        this.jam.requestCapture();
        break;
      case "undo":
        this.jam.undo();
        break;
      case "clear":
        this.jam.clearLayers();
        break;
    }
    this.postJam(true);
  }

  private postJam(force = false) {
    if (!this.jamOn) return;
    if (!force && currentFrame - this.lastJamPost < sampleRate / 20) return;
    this.lastJamPost = currentFrame;
    const j = this.jam;
    const msg: Record<string, unknown> = {
      type: "jam",
      running: j.running,
      beat: j.beat,
      chord: j.chordIndex,
      level: j.level,
      layers: j.layers.map((l) => l.name),
      pending: j.pendingCapture,
    };
    if (j.noticeSeq !== this.lastNoticeSeq) {
      this.lastNoticeSeq = j.noticeSeq;
      msg.notice = j.notice;
    }
    this.port.postMessage(msg);
  }

  private drain(arrivalAbsMs: number) {
    if (!this.ring) return;
    const r = this.rec;
    while (this.ring.pop(r)) {
      const type = r[0], id = r[1], a = r[2], b = r[3], sentAt = r[4];
      if (sentAt > 0) this.latencies.push(arrivalAbsMs - sentAt);
      switch (type) {
        case EV.NOTE_ON:
        case EV.NOTE_OFF:
        case EV.PITCH: {
          if (this.jamOn) {
            const m = this.jam.mapLive(type, id, a, b);
            this.live.event(m[0], m[1], m[2], m[3]);
            break;
          }
          const wasRecording = this.looper.recording;
          this.live.event(type, id, a, b);
          this.looper.record(type, id, a, b);
          if (wasRecording && type === EV.NOTE_ON) this.tracksDirty = true;
          break;
        }
        case EV.EXPRESSION:
          this.expression = Math.max(0, Math.min(1, a));
          break;
        case EV.CLICK:
          this.clickRemaining = Math.round(sampleRate * 0.012);
          this.clickGain = a || 0.8;
          break;
        case EV.ALL_OFF:
          this.live.allOff();
          break;
        case EV.GESTURE:
          if (this.jamOn) {
            this.jam.gesture(a);
            this.postJam(true);
          }
          break;
      }
    }
  }

  private postLoop(force = false) {
    const L = this.looper;
    if (!force && currentFrame - this.lastPost < sampleRate / 30) return;
    this.lastPost = currentFrame;
    const msg: Record<string, unknown> = {
      type: "loop",
      state: L.state,
      pos: L.pos,
      beats: L.loopBeats,
      bars: L.bars,
      countIn: L.countIn,
      recId: L.recording?.id ?? null,
      freeRun: L.freeRun,
    };
    if (this.tracksDirty) {
      msg.tracks = L.tracks.map((t) => ({ id: t.id, name: t.name, muted: t.muted, draw: t.draw, events: t.events.length / 5 }));
      this.tracksDirty = false;
    }
    this.port.postMessage(msg);
  }

  private renderTicks(mono: Float32Array, newTicks: LoopTick[]) {
    for (const t of newTicks) this.ticks.push({ at: t.offset, t: 0, accent: t.accent });
    const dur = 0.035 * sampleRate;
    for (const k of this.ticks) {
      const f = k.accent ? 1500 : 1000;
      for (let i = k.at; i < mono.length && k.t < dur; i++, k.t++) {
        mono[i] += Math.sin((2 * Math.PI * f * k.t) / sampleRate) * Math.exp(-k.t / (0.008 * sampleRate)) * (k.accent ? 0.35 : 0.22);
      }
      k.at = 0;
    }
    this.ticks = this.ticks.filter((k) => k.t < dur);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const L = out[0];
    const n = L.length;
    if (this.mono.length !== n) {
      this.mono = new Float32Array(n);
      this.R = new Float32Array(n);
    }
    const R = out[1] ?? this.R; // mono output → render the right channel into scratch
    // Wall clock is not exposed in AudioWorkletGlobalScope in every browser; Date.now() is.
    this.drain(Date.now());
    const prevState = this.looper.state;
    const ticks = this.looper.advance(n);
    if (this.looper.state !== prevState) this.tracksDirty = true;

    L.fill(0);
    R.fill(0);
    const mono = this.mono;
    mono.fill(0);

    this.sampler.render(L, R);
    this.live.render(mono, L, R);
    for (const t of this.looper.tracks) t.slot.render(mono, L, R);
    if (this.jamOn || this.jam.running) this.jam.render(mono, L, R);
    this.renderTicks(mono, ticks);

    if (this.clickRemaining > 0) {
      const c = Math.min(this.clickRemaining, n);
      for (let i = 0; i < c; i++) mono[i] += (Math.random() * 2 - 1) * this.clickGain;
      this.clickRemaining -= c;
    }

    // Mix, expression, soft safety limiter.
    const g = this.expression;
    for (let i = 0; i < n; i++) {
      L[i] = Math.tanh((L[i] + mono[i]) * g);
      R[i] = Math.tanh((R[i] + mono[i]) * g);
    }

    this.postLoop(this.tracksDirty);
    this.postJam(this.jam.noticeSeq !== this.lastNoticeSeq);
    if (this.latencies.length >= 16 || (this.latencies.length > 0 && currentFrame % (sampleRate / 2) < n)) {
      this.port.postMessage({ type: "latency", samples: this.latencies });
      this.latencies = [];
    }
    return true;
  }
}

registerProcessor("dts-engine", EngineProcessor);
