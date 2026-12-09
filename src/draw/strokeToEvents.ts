/**
 * DRAW mode (spec 00 §1.3, spec 03 §5.2): a drawn stroke becomes a score.
 * x = time inside the loop, y = pitch lane. The stroke is read on a 16th-note
 * grid: every grid cell plays the lanes the stroke passes through there, and a
 * lane that continues into the next cell is held (a horizontal line = a long note,
 * a scribble = several notes / a chord).
 */
import { EV } from "../audio/controlEvents";

export interface StrokePoint {
  x: number; // 0..1 of the time axis
  y: number; // 0..1 screen
}

export interface StrokeToEventsOptions {
  loopBeats: number;
  /** Grid cells per beat (4 = 16th notes). */
  stepsPerBeat: number;
  /** Lane index (0 = bottom) for a screen y. */
  laneAt: (y: number) => number;
  /** Lane → note value sent to the instrument (MIDI note, or groove level for drums). */
  laneValue: (lane: number) => number;
  /** "notes": one note per lane run; "groove": one continuous voice following the median lane. */
  mode: "notes" | "groove";
  velocity: number;
  /** First voice id to use; ids are reused round-robin from here. */
  idBase: number;
}

/** Returns a flat [beat, type, id, a, b] list, sorted by beat. */
export function strokeToEvents(points: StrokePoint[], o: StrokeToEventsOptions): number[] {
  if (points.length === 0) return [];
  const steps = Math.round(o.loopBeats * o.stepsPerBeat);
  const cells: Set<number>[] = Array.from({ length: steps }, () => new Set<number>());
  const touch = (x: number, y: number) => {
    const c = Math.min(steps - 1, Math.max(0, Math.floor(x * steps)));
    cells[c].add(o.laneAt(y));
  };
  // Each segment is read at the centre of every grid cell it spans (direction-independent),
  // plus its two end points (so a vertical scribble inside one cell still sounds).
  for (const p of points) touch(p.x, p.y);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
    if (x1 - x0 < 1e-9) continue;
    for (let c = Math.floor(x0 * steps); c <= Math.min(steps - 1, Math.floor(x1 * steps)); c++) {
      const xc = Math.min(x1, Math.max(x0, (c + 0.5) / steps));
      const t = (xc - a.x) / (b.x - a.x);
      touch(xc, a.y + (b.y - a.y) * t);
    }
  }
  const beat = (c: number) => c / o.stepsPerBeat;
  const ev: [number, number, number, number, number][] = [];

  if (o.mode === "groove") {
    const id = o.idBase;
    let current: number | null = null;
    for (let c = 0; c < steps; c++) {
      const lanes = [...cells[c]].sort((p, q) => p - q);
      if (lanes.length === 0) {
        if (current !== null) ev.push([beat(c), EV.NOTE_OFF, id, 0, 0]);
        current = null;
        continue;
      }
      const lane = lanes[Math.floor(lanes.length / 2)];
      if (current === null) ev.push([beat(c), EV.NOTE_ON, id, o.laneValue(lane), o.velocity]);
      else if (lane !== current) ev.push([beat(c), EV.PITCH, id, o.laneValue(lane), 0]);
      current = lane;
    }
    if (current !== null) ev.push([beat(steps) - 1e-6, EV.NOTE_OFF, id, 0, 0]);
  } else {
    const open = new Map<number, number>(); // lane → voice id
    let nextId = 0;
    for (let c = 0; c <= steps; c++) {
      const lanes = c < steps ? cells[c] : new Set<number>();
      for (const [lane, id] of open) {
        if (!lanes.has(lane)) {
          ev.push([beat(c) - (c === steps ? 1e-6 : 0), EV.NOTE_OFF, id, 0, 0]);
          open.delete(lane);
        }
      }
      for (const lane of lanes) {
        if (open.has(lane)) continue;
        const id = o.idBase + (nextId++ % 64);
        open.set(lane, id);
        ev.push([beat(c), EV.NOTE_ON, id, o.laneValue(lane), o.velocity]);
      }
    }
  }
  // NOTE_OFF before NOTE_ON at the same beat, so a re-used id is released first.
  ev.sort((p, q) => p[0] - q[0] || (p[1] === EV.NOTE_OFF ? -1 : 0) - (q[1] === EV.NOTE_OFF ? -1 : 0));
  return ev.flat();
}
