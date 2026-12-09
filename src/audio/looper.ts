/**
 * Event-based looper / multitrack (roadmap 3.2–3.3, first slice).
 *
 * Positions are stored in beats, so a tempo change stretches every track instead
 * of breaking it. Events are recorded when they reach the audio thread, i.e. at the
 * moment the player heard them: playback reproduces exactly what was heard.
 *
 * Flow: the first take sets the loop length. Record → 1-bar count-in → play as
 * long as you like → record again to stop: the length is rounded to whole bars
 * and the take starts looping. Every later take waits for the loop start and
 * records exactly one loop on a new track.
 */
import { EV } from "./controlEvents";
import type { InstrumentSpec, Slot } from "./slots";

export type LoopState = "idle" | "countIn" | "armed" | "recording" | "playing";
export const MAX_TRACKS = 8;
/** The first (free-length) take stops by itself after this many bars. */
export const MAX_BARS = 16;
const BEATS_PER_BAR = 4;

export interface LoopTrack {
  id: number;
  name: string;
  slot: Slot;
  muted: boolean;
  /** [beat, type, id, a, b] × count */
  events: number[];
}

export interface LoopTick {
  /** Sample offset inside the current block. */
  offset: number;
  accent: boolean;
}

export class Looper {
  bpm = 100;
  bars = 2;
  state: LoopState = "idle";
  /** Position inside the loop, beats. */
  pos = 0;
  /** Count-in beats left. */
  countIn = 0;
  metronome = true;
  tracks: LoopTrack[] = [];
  private rec: LoopTrack | null = null;
  private pending: InstrumentSpec | null = null;
  private nextId = 1;
  /** True while the first take is recording and the loop length is still open. */
  freeRun = false;
  private heldDuringRec = new Map<number, number>(); // voice id → last pitch event

  constructor(
    private sampleRate: number,
    private makeSlot: (spec: InstrumentSpec, trackId: number) => Slot,
  ) {}

  get loopBeats(): number {
    return this.bars * BEATS_PER_BAR;
  }
  get samplesPerBeat(): number {
    return (60 / this.bpm) * this.sampleRate;
  }
  get running(): boolean {
    return this.state === "recording" || this.state === "playing" || this.state === "armed";
  }
  get recording(): LoopTrack | null {
    return this.rec;
  }
  /** Samples since the current bar began, or null when stopped. */
  barPos(): number | null {
    if (!this.running) return null;
    return (this.pos % BEATS_PER_BAR) * this.samplesPerBeat;
  }

  /** Starts a recording of `spec`. Returns false when there is no free track. */
  requestRecord(spec: InstrumentSpec): boolean {
    if (this.tracks.length >= MAX_TRACKS || this.state === "countIn" || this.state === "recording" || this.state === "armed") return false;
    this.pending = spec;
    if (this.state === "idle") {
      this.state = "countIn";
      this.countIn = BEATS_PER_BAR;
      this.pos = 0;
    } else {
      this.state = "armed"; // wait for the loop start
    }
    return true;
  }

  /**
   * Record pressed again: cancels a count-in / armed take; on the first take it sets
   * the loop length (rounded to whole bars); on later takes it ends the take early.
   */
  cancel(): void {
    if (this.state === "countIn") this.state = "idle";
    else if (this.state === "armed") this.state = "playing";
    else if (this.state === "recording" && this.freeRun) this.closeFreeRun();
    else if (this.state === "recording") this.finishRecording();
    this.pending = null;
  }

  /** Fixes the loop length from the first take. A late stop wraps the extra beats to the loop start. */
  private closeFreeRun(): void {
    this.freeRun = false;
    this.bars = Math.max(1, Math.min(MAX_BARS, Math.round(this.pos / BEATS_PER_BAR)));
    const len = this.loopBeats;
    if (this.pos < len) return; // keep recording until the bar ends, then loop
    const e = this.rec!.events;
    for (let i = 0; i < e.length; i += 5) if (e[i] >= len) e[i] -= len;
    this.pos -= len;
    this.finishRecording();
  }

  clear(): void {
    for (const t of this.tracks) t.slot.allOff();
    this.tracks = [];
    this.rec = null;
    this.freeRun = false;
    this.pending = null;
    this.state = "idle";
    this.pos = 0;
  }

  setMuted(id: number, muted: boolean): void {
    const t = this.tracks.find((x) => x.id === id);
    if (!t) return;
    t.muted = muted;
    if (muted) t.slot.allOff();
  }

  remove(id: number): void {
    const t = this.tracks.find((x) => x.id === id);
    if (!t) return;
    t.slot.allOff();
    this.tracks = this.tracks.filter((x) => x !== t);
    if (this.rec === t) this.rec = null;
    if (this.tracks.length === 0 && this.state === "playing") {
      this.state = "idle";
      this.pos = 0;
    }
  }

  /** A live event reached the audio thread: store it on the recording track. */
  record(type: number, id: number, a: number, b: number): void {
    if (this.state !== "recording" || !this.rec) return;
    if (type !== EV.NOTE_ON && type !== EV.NOTE_OFF && type !== EV.PITCH) return;
    this.rec.events.push(this.pos, type, id, a, b);
    if (type === EV.NOTE_ON) this.heldDuringRec.set(id, a);
    else if (type === EV.NOTE_OFF) this.heldDuringRec.delete(id);
  }

  /**
   * Advances the transport by one render block: plays due track events and
   * returns metronome ticks inside the block.
   */
  advance(frames: number): LoopTick[] {
    const ticks: LoopTick[] = [];
    const spb = this.samplesPerBeat;
    const dBeats = frames / spb;

    if (this.state === "countIn") {
      const before = this.countIn;
      const after = before - dBeats;
      for (let k = Math.floor(before); k > after && k > 0; k--) {
        ticks.push({ offset: Math.round((before - k) * spb), accent: k === BEATS_PER_BAR });
      }
      this.countIn = after;
      if (after <= 0) {
        const offset = Math.round(before * spb);
        if (this.metronome && offset < frames) ticks.push({ offset, accent: true }); // loop downbeat
        this.pos = -after;
        this.startRecording();
      }
      return ticks;
    }
    if (!this.running) return ticks;

    if (this.freeRun) {
      const from = this.pos;
      this.pos += dBeats;
      if (this.metronome) this.collectTicks(from, this.pos, 0, spb, ticks);
      if (this.pos >= MAX_BARS * BEATS_PER_BAR) this.closeFreeRun();
      return ticks;
    }

    const start = this.pos;
    let end = start + dBeats;
    const wraps = end >= this.loopBeats;
    if (wraps) end -= this.loopBeats;

    this.playRange(start, wraps ? this.loopBeats : end);
    if (this.state === "recording" && this.metronome) this.collectTicks(start, wraps ? this.loopBeats : end, 0, spb, ticks);

    if (wraps) {
      if (this.state === "recording") this.finishRecording();
      if (this.state === "armed" && this.pending) this.startRecording();
      const offset = Math.round((this.loopBeats - start) * spb);
      this.playRange(0, end);
      if (this.state === "recording" && this.metronome) this.collectTicks(0, end, offset, spb, ticks);
    }
    this.pos = end;
    return ticks;
  }

  private collectTicks(from: number, to: number, baseOffset: number, spb: number, out: LoopTick[]) {
    for (let b = Math.ceil(from); b < to; b++) {
      out.push({ offset: baseOffset + Math.round((b - from) * spb), accent: b % BEATS_PER_BAR === 0 });
    }
  }

  private playRange(from: number, to: number) {
    for (const t of this.tracks) {
      if (t.muted || t === this.rec) continue;
      const e = t.events;
      for (let i = 0; i < e.length; i += 5) {
        if (e[i] >= from && e[i] < to) t.slot.event(e[i + 1], e[i + 2], e[i + 3], e[i + 4]);
      }
    }
  }

  private startRecording() {
    const spec = this.pending!;
    this.pending = null;
    const id = this.nextId++;
    const track: LoopTrack = { id, name: spec.name, slot: this.makeSlot(spec, id), muted: false, events: [] };
    this.tracks.push(track);
    this.rec = track;
    this.freeRun = this.tracks.length === 1;
    this.heldDuringRec.clear();
    this.state = "recording";
  }

  /** Closes notes still held at the loop end so the track never hangs. */
  private finishRecording() {
    const t = this.rec;
    this.rec = null;
    this.state = this.tracks.length ? "playing" : "idle";
    if (!t) return;
    const endBeat = this.loopBeats - 1e-6;
    for (const id of this.heldDuringRec.keys()) t.events.push(endBeat, EV.NOTE_OFF, id, 0, 0);
    this.heldDuringRec.clear();
    if (t.events.length === 0) this.remove(t.id);
  }
}
