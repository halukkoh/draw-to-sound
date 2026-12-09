/**
 * Jam: the zero-click musical mode. A band plays by itself (chord progression,
 * drums, bass, pad) and the hand only plays melody on top. Lanes are chord-aware:
 * every lane is a note of the current chord's pentatonic scale, so nothing can
 * sound wrong. The jam always remembers the last 4 bars of what the hand played;
 * a fist turns them into a loop layer, a wave removes the last layer.
 */
import { EV, GESTURE_FIST, GESTURE_WAVE, JAM_LANES } from "./controlEvents";
import { Synth, type SynthPreset } from "./synth";
import { DrumSynth, GrooveSequencer, type DrumKit } from "./drums";
import type { InstrumentSpec, Slot } from "./slots";

export interface Chord {
  name: string;
  /** Pitch class of the root (0 = C). */
  root: number;
  minor: boolean;
}

/** i – VI – III – VII in A minor: one chord per bar, 4-bar cycle. */
export const PROGRESSION: Chord[] = [
  { name: "Am", root: 9, minor: true },
  { name: "F", root: 5, minor: false },
  { name: "C", root: 0, minor: false },
  { name: "G", root: 7, minor: false },
];

export { JAM_LANES };
export const LOOP_BARS = 4;
const LOOP_BEATS = LOOP_BARS * 4;
/** Lowest melody note (A3). Instrument presets add their own transposition. */
export const MELODY_BASE = 57;
const MAJ_PENT = [0, 2, 4, 7, 9];
const MIN_PENT = [0, 3, 5, 7, 10];
const MAX_LAYERS = 8;

/** Lane → MIDI: the lane-th note at or above `base` of the chord's pentatonic scale. */
export function laneNote(lane: number, chord: Chord, base = MELODY_BASE): number {
  const set = chord.minor ? MIN_PENT : MAJ_PENT;
  const l = Math.max(0, Math.min(JAM_LANES - 1, Math.round(lane)));
  let count = -1;
  for (let m = base; ; m++) {
    if (set.includes((((m - chord.root) % 12) + 12) % 12) && ++count === l) return m;
  }
}

export type JamNotice = "captured" | "empty" | "undo" | "nothing" | "waiting";

export interface JamOptions {
  sampleRate: number;
  kit: DrumKit;
  bassPreset: SynthPreset;
  padPreset: SynthPreset;
  /** Creates a playback slot for a loop layer; `n` is unique per layer (voice id offsets). */
  makeSlot: (spec: InstrumentSpec, n: number) => Slot;
}

interface Layer {
  name: string;
  /** Flat [pos(beats in 0..16), type, id, a, b] records. */
  events: number[];
  slot: Slot;
}

interface Action {
  off: number;
  run: () => void;
}

export class Jam {
  bpm = 96;
  running = false;
  /** 0..1 how lively the hand is (smoothed on the main thread). */
  energy = 0;
  level = 1;
  /** Live instrument is the bass → the band's bass steps back. */
  bassMuted = false;
  liveSpec: InstrumentSpec = { kind: "sampler", name: "Piyano" };
  layers: Layer[] = [];
  pendingCapture: number | null = null;
  /** Last user-visible result of a gesture, with a counter so the UI can show it once. */
  notice: JamNotice | null = null;
  noticeSeq = 0;

  private samples = 0;
  private present = false;
  private stopAtBar = false;
  private nextBar = 0;
  private nextEighth = 0;
  private bassOnFor = -1;
  private padNotes: number[] = [];
  private history: number[] = []; // flat [beat, type, id, a, b]
  private layerSeq = 0;
  private readonly groove: GrooveSequencer;
  private readonly bass: Synth;
  private readonly pad: Synth;

  constructor(private o: JamOptions) {
    this.groove = new GrooveSequencer(o.sampleRate, new DrumSynth(o.sampleRate, o.kit));
    this.bass = new Synth(o.sampleRate, o.bassPreset);
    this.pad = new Synth(o.sampleRate, o.padPreset);
  }

  /** Drum step callback for the UI. */
  set onStep(fn: ((step: number, level: number) => void) | null) {
    this.groove.onStep = fn;
  }

  private get bps(): number {
    return this.bpm / 60 / this.o.sampleRate;
  }

  /** Beats since the band started. */
  get beat(): number {
    return this.samples * this.bps;
  }

  chordAt(beat: number): Chord {
    return PROGRESSION[((Math.floor(beat / 4) % PROGRESSION.length) + PROGRESSION.length) % PROGRESSION.length];
  }

  get chordIndex(): number {
    return Math.floor(this.beat / 4) % PROGRESSION.length;
  }

  /** A hand is in view: the band starts at once; gone: it stops at the end of the bar. */
  setPresence(present: boolean): void {
    this.present = present;
    if (present) {
      this.stopAtBar = false;
      if (!this.running) this.start();
    } else if (this.running) this.stopAtBar = true;
  }

  private start(): void {
    this.running = true;
    this.samples = 0;
    this.nextBar = 0;
    this.nextEighth = 0;
    this.history = [];
    this.pendingCapture = null;
    this.level = this.targetLevel();
  }

  private stopAll(): void {
    this.running = false;
    this.stopAtBar = false;
    this.groove.release();
    this.bass.allOff();
    this.pad.allOff();
    this.padNotes = [];
    for (const l of this.layers) l.slot.allOff();
  }

  /** Maps a live hand event (lane numbers) to MIDI and remembers it for capture. */
  mapLive(type: number, id: number, a: number, b: number): [number, number, number, number] {
    let out = a;
    if (type === EV.NOTE_ON || type === EV.PITCH) out = laneNote(a, this.chordAt(this.beat));
    if (this.running && (type === EV.NOTE_ON || type === EV.NOTE_OFF || type === EV.PITCH)) {
      this.history.push(this.beat, type, id, out, b);
    }
    return [type, id, out, b];
  }

  gesture(kind: number): void {
    if (kind === GESTURE_FIST) this.requestCapture();
    else if (kind === GESTURE_WAVE) this.undo();
  }

  private say(n: JamNotice) {
    this.notice = n;
    this.noticeSeq++;
  }

  /** Captures the 4 bars that end at the nearest bar line (waits for it if it is still ahead). */
  requestCapture(): void {
    if (!this.running || this.pendingCapture !== null) return;
    const end = Math.round(this.beat / 4) * 4;
    if (end > this.beat) {
      this.pendingCapture = end;
      this.say("waiting");
    } else this.capture(end);
  }

  private capture(end: number): void {
    this.pendingCapture = null;
    const start = end - LOOP_BEATS;
    const h = this.history;
    const ev: number[] = [];
    const open = new Set<number>();
    let notes = 0;
    const pos = (beat: number) => ((beat % LOOP_BEATS) + LOOP_BEATS) % LOOP_BEATS;
    for (let i = 0; i < h.length; i += 5) {
      const [beat, type, id, a, b] = [h[i], h[i + 1], h[i + 2], h[i + 3], h[i + 4]];
      if (beat < start || beat >= end) continue;
      if (type === EV.NOTE_ON) {
        if (open.has(id)) ev.push(pos(beat), EV.NOTE_OFF, id, 0, 0);
        ev.push(pos(beat), type, id, a, b);
        open.add(id);
        notes++;
      } else if (open.has(id)) {
        ev.push(pos(beat), type, id, a, b);
        if (type === EV.NOTE_OFF) open.delete(id);
      }
    }
    for (const id of open) ev.push(pos(end - 0.02), EV.NOTE_OFF, id, 0, 0);
    if (notes === 0) {
      this.say("empty");
      return;
    }
    if (this.layers.length >= MAX_LAYERS) this.layers.shift()!.slot.allOff();
    this.layers.push({ name: this.liveSpec.name, events: ev, slot: this.o.makeSlot(this.liveSpec, ++this.layerSeq) });
    this.say("captured");
  }

  undo(): void {
    const l = this.layers.pop();
    if (!l) {
      this.say("nothing");
      return;
    }
    l.slot.allOff();
    this.say("undo");
  }

  clearLayers(): void {
    for (const l of this.layers) l.slot.allOff();
    this.layers = [];
  }

  private targetLevel(): number {
    const e = this.energy;
    let l = e < 0.2 ? 1 : e < 0.45 ? 2 : e < 0.7 ? 3 : 4;
    if (this.layers.length >= 2) l = Math.max(l, 2);
    return l;
  }

  private onBar(bar: number): void {
    if (this.stopAtBar && !this.present) {
      this.stopAll();
      return;
    }
    const chord = PROGRESSION[bar % PROGRESSION.length];
    // pad: soft triad around middle C
    for (let i = 0; i < this.padNotes.length; i++) this.pad.noteOff(i);
    const r = 55 + ((((chord.root - 7) % 12) + 12) % 12);
    this.padNotes = [r, r + (chord.minor ? 3 : 4), r + 7];
    this.padNotes.forEach((m, i) => this.pad.noteOn(i, m, 0.6));
    // drums: follow the hand's energy one step per bar; fill on the last bar of every 8, crash after it
    const t = this.targetLevel();
    this.level += Math.sign(t - this.level);
    const phraseBar = bar % 8;
    this.groove.bpm = this.bpm;
    if (bar === 0) {
      this.groove.stop();
      this.groove.start(this.level, 0.9, 0);
    } else if (phraseBar === 7) this.groove.setLevel(5);
    else {
      this.groove.setLevel(this.level);
      if (phraseBar === 0) this.groove.crash();
    }
  }

  private onEighth(k: number): void {
    const e = k % 8;
    const chord = this.chordAt(k / 2);
    const root = 33 + ((((chord.root - 9) % 12) + 12) % 12); // A1..G#2
    const lvl = this.level;
    const pattern: Record<number, number> =
      lvl <= 1 ? { 0: 0, 4: 0 } : lvl === 2 ? { 0: 0, 3: 0, 4: 7, 6: 0 } : { 0: 0, 2: 12, 3: 0, 4: 7, 5: 0, 6: 12, 7: 7 };
    const hold = lvl <= 1 ? 3 : 1;
    const iv = pattern[e];
    if (iv !== undefined && !this.bassMuted) {
      this.bass.noteOff(0);
      this.bass.noteOn(0, root + iv, e === 0 ? 0.95 : 0.75);
      this.bassOnFor = 0;
    } else if (this.bassOnFor >= 0 && ++this.bassOnFor >= hold) {
      this.bass.noteOff(0);
      this.bassOnFor = -1;
    }
  }

  /** Renders the band and the loop layers. Musical events land sample-accurately inside the block. */
  render(mono: Float32Array, L: Float32Array, R: Float32Array): void {
    const n = mono.length;
    const actions: Action[] = [];
    if (this.running) {
      const bps = this.bps;
      const b0 = this.beat;
      const b1 = b0 + n * bps;
      const at = (beat: number) => Math.max(0, Math.min(n - 1, Math.floor((beat - b0) / bps)));
      if (this.pendingCapture !== null && b0 >= this.pendingCapture) this.capture(this.pendingCapture);
      while (this.nextBar * 4 < b1) {
        const bar = this.nextBar++;
        actions.push({ off: at(bar * 4), run: () => this.onBar(bar) });
      }
      while (this.nextEighth / 2 < b1) {
        const k = this.nextEighth++;
        actions.push({ off: at(k / 2), run: () => this.running && this.onEighth(k) });
      }
      const p0 = ((b0 % LOOP_BEATS) + LOOP_BEATS) % LOOP_BEATS;
      const p1 = p0 + (b1 - b0);
      for (const layer of this.layers) {
        const e = layer.events;
        for (let i = 0; i < e.length; i += 5) {
          let p = e[i];
          if (p < p0) p += LOOP_BEATS;
          if (p >= p1) continue;
          const [type, id, a, b] = [e[i + 1], e[i + 2], e[i + 3], e[i + 4]];
          actions.push({ off: Math.min(n - 1, Math.floor((p - p0) / bps)), run: () => this.running && layer.slot.event(type, id, a, b) });
        }
      }
      this.samples += n;
      if (this.history.length && this.history[0] < b1 - LOOP_BEATS - 8) {
        let cut = 0;
        while (cut < this.history.length && this.history[cut] < b1 - LOOP_BEATS - 4) cut += 5;
        this.history.splice(0, cut);
      }
    }
    actions.sort((x, y) => x.off - y.off);
    let pos = 0;
    let ai = 0;
    while (pos < n) {
      while (ai < actions.length && actions[ai].off <= pos) actions[ai++].run();
      const end = ai < actions.length ? actions[ai].off : n;
      this.renderSpan(mono, L, R, pos, end);
      pos = end;
    }
  }

  private renderSpan(mono: Float32Array, L: Float32Array, R: Float32Array, s: number, e: number) {
    if (e <= s) return;
    const m = mono.subarray(s, e);
    this.groove.render(m);
    this.bass.render(m);
    this.pad.render(m);
    const l = L.subarray(s, e), r = R.subarray(s, e);
    for (const layer of this.layers) layer.slot.render(m, l, r);
  }
}
