/**
 * Event-based looper / multitrack (roadmap 3.2–3.3, first slice).
 *
 * Positions are stored in beats, so a tempo change stretches every track instead
 * of breaking it. Events are recorded when they reach the audio thread, i.e. at the
 * moment the player heard them: playback reproduces exactly what was heard.
 *
 * Flow:
 *  - First take: record → 1-bar count-in → play as long as you like → record again.
 *    The length is rounded to whole bars and the take keeps looping straight away.
 *  - Every later take starts immediately where the loop is, records exactly one
 *    loop length (wrapping around) and is stacked on top as a new track.
 *  - Notes already held when a take starts (e.g. a drum groove that is running)
 *    are written into the take, so nothing that was audible goes missing.
 */
import { EV } from "./controlEvents";
import type { InstrumentSpec, Slot } from "./slots";

export type LoopState = "idle" | "countIn" | "recording" | "playing";
export const MAX_TRACKS = 8;
/** The first (free-length) take stops by itself after this many bars. */
export const MAX_BARS = 16;
const BEATS_PER_BAR = 4;
const EPS = 1e-6;

export interface LoopTrack {
  id: number;
  name: string;
  slot: Slot;
  muted: boolean;
  /** DRAW-mode track: filled from drawn strokes, one per instrument. */
  draw: boolean;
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
  /** Position inside the loop (or inside the first take), beats. */
  pos = 0;
  /** Count-in beats left. */
  countIn = 0;
  metronome = true;
  tracks: LoopTrack[] = [];
  /** True while the first take is recording and the loop length is still open. */
  freeRun = false;
  private rec: LoopTrack | null = null;
  private pending: InstrumentSpec | null = null;
  private nextId = 1;
  /** Beats recorded so far in an overdub take. */
  private recElapsed = 0;
  private recStart = 0;
  /** Live notes currently held: id → [a, b] (pitch/level, velocity). */
  private liveHeld = new Map<number, [number, number]>();
  /** Notes held on the recording take (to close them when the take ends). */
  private recHeld = new Set<number>();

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
    return this.state === "recording" || this.state === "playing";
  }
  get recording(): LoopTrack | null {
    return this.rec;
  }
  /** Samples since the current bar began, or null when stopped. */
  barPos(): number | null {
    if (!this.running) return null;
    return (this.pos % BEATS_PER_BAR) * this.samplesPerBeat;
  }

  /** Record pressed while not recording. Returns false when no take can start. */
  requestRecord(spec: InstrumentSpec): boolean {
    if (this.tracks.length >= MAX_TRACKS || this.state === "countIn" || this.state === "recording") return false;
    this.pending = spec;
    if (this.state === "idle") {
      this.state = "countIn";
      this.countIn = BEATS_PER_BAR;
      this.pos = 0;
    } else {
      this.startRecording(); // overdub starts right here
    }
    return true;
  }

  /**
   * Record pressed again: cancels a count-in; on the first take it sets the loop
   * length (rounded to whole bars); on later takes it ends the take early.
   */
  cancel(): void {
    if (this.state === "countIn") this.state = "idle";
    else if (this.state === "recording" && this.freeRun) this.closeFreeRun();
    else if (this.state === "recording") this.finishRecording();
    this.pending = null;
  }

  clear(): void {
    for (const t of this.tracks) t.slot.allOff();
    this.tracks = [];
    this.rec = null;
    this.pending = null;
    this.freeRun = false;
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
    if (this.rec === t) {
      this.rec = null;
      this.freeRun = false;
      this.state = this.tracks.length ? "playing" : "idle";
    }
    if (this.tracks.length === 0 && this.state === "playing") {
      this.state = "idle";
      this.pos = 0;
    }
  }

  /** DRAW mode: starts the playhead even before anything is drawn (default 2 bars). */
  startTransport(): void {
    if (this.state !== "idle") return;
    if (this.tracks.length === 0) this.bars = 2;
    this.state = "playing";
    this.pos = 0;
  }

  /**
   * DRAW mode: adds a converted stroke ([beat, type, id, a, b] …) to the instrument's
   * draw track, creating it if needed. Returns the track id, or null when all tracks are used.
   */
  addDrawEvents(spec: InstrumentSpec, events: number[]): number | null {
    let t = this.tracks.find((x) => x.draw && x.name === spec.name);
    if (!t) {
      if (this.tracks.length >= MAX_TRACKS) return null;
      const id = this.nextId++;
      t = { id, name: spec.name, slot: this.makeSlot(spec, id), muted: false, draw: true, events: [] };
      this.tracks.push(t);
    }
    for (let i = 0; i < events.length; i += 5) {
      const beat = ((events[i] % this.loopBeats) + this.loopBeats) % this.loopBeats;
      t.events.push(beat, events[i + 1], events[i + 2], events[i + 3], events[i + 4]);
    }
    if (this.state === "idle") this.startTransport();
    return t.id;
  }

  /** Every live event goes through here; it is stored while a take is recording. */
  record(type: number, id: number, a: number, b: number): void {
    if (type === EV.NOTE_ON) this.liveHeld.set(id, [a, b]);
    else if (type === EV.PITCH && this.liveHeld.has(id)) this.liveHeld.get(id)![0] = a;
    else if (type === EV.NOTE_OFF) this.liveHeld.delete(id);
    else return;
    if (this.state !== "recording" || !this.rec) return;
    this.rec.events.push(this.pos, type, id, a, b);
    if (type === EV.NOTE_ON) this.recHeld.add(id);
    else if (type === EV.NOTE_OFF) this.recHeld.delete(id);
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
    const metro = this.state === "recording" && this.metronome;

    this.playRange(start, wraps ? this.loopBeats : end);
    if (metro) this.collectTicks(start, wraps ? this.loopBeats : end, 0, spb, ticks);
    if (wraps) {
      this.playRange(0, end);
      if (metro) this.collectTicks(0, end, Math.round((this.loopBeats - start) * spb), spb, ticks);
    }
    this.pos = end;

    if (this.state === "recording") {
      this.recElapsed += dBeats;
      // The first take keeps recording up to the bar it was stopped in; overdubs record one full loop.
      if (this.recElapsed >= this.loopBeats - EPS) this.finishRecording();
    }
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
    const track: LoopTrack = { id, name: spec.name, slot: this.makeSlot(spec, id), muted: false, draw: false, events: [] };
    this.tracks.push(track);
    this.rec = track;
    this.freeRun = this.tracks.length === 1;
    this.recStart = this.freeRun ? 0 : this.pos;
    this.recElapsed = 0;
    this.recHeld.clear();
    this.state = "recording";
    // Whatever is already sounding (a running groove, a held note) is part of the take.
    for (const [hid, [a, b]] of this.liveHeld) {
      track.events.push(this.pos, EV.NOTE_ON, hid, a, b);
      this.recHeld.add(hid);
    }
  }

  /** Fixes the loop length from the first take. A late stop wraps the extra beats to the loop start. */
  private closeFreeRun(): void {
    this.freeRun = false;
    this.bars = Math.max(1, Math.min(MAX_BARS, Math.round(this.pos / BEATS_PER_BAR)));
    const len = this.loopBeats;
    this.recElapsed = this.pos;
    if (this.pos < len) return; // keep recording until the bar ends, then loop
    const e = this.rec!.events;
    for (let i = 0; i < e.length; i += 5) if (e[i] >= len) e[i] -= len;
    this.pos -= len;
    this.finishRecording();
  }

  /** Closes notes still held when the take ends so the track never hangs. */
  private finishRecording() {
    const t = this.rec;
    this.rec = null;
    this.freeRun = false;
    this.state = this.tracks.length ? "playing" : "idle";
    if (!t) return;
    // the take's end point in loop time (= where it started, one loop later)
    const endBeat = (this.recStart - EPS + this.loopBeats) % this.loopBeats;
    for (const id of this.recHeld) t.events.push(endBeat, EV.NOTE_OFF, id, 0, 0);
    this.recHeld.clear();
    if (t.events.length === 0) this.remove(t.id);
  }
}
