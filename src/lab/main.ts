/**
 * Phase 0 lab page: runs spikes S1 (hand tracking), S2 (control queue →
 * AudioWorklet) and S3 (latency measurement aids) together and shows live numbers.
 */
import { AudioEngine, type LoopInfo } from "../audio/engine";
import { EV, nowAbsMs } from "../audio/controlEvents";
import type { FromWorker, FrameTimings, PipelineSettings, ToWorker } from "../vision/messages";
import { loadCalibration, saveCalibration, type Calibration } from "../vision/calibration";
import { runCalibrationFlow } from "./calibrationFlow";
import { DEFAULT_MODEL_URL, createHandLandmarker } from "../vision/handLandmarker";
import { GesturePipeline, DEFAULT_PIPELINE, GROOVE_LEVELS, type HandView, type HandInput } from "../vision/pipeline";
import { PitchLanes, laneToMidi } from "../vision/pitchLanes";
import { strokeToEvents, type StrokePoint } from "../draw/strokeToEvents";
import { GROOVES, GROOVE_NAMES } from "../audio/drums";
import { Rolling, fmt } from "./stats";
import { RadialMenu } from "./radialMenu";
import { INSTRUMENTS, instrumentById, type InstrumentDef } from "../instruments/registry";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>("video");
const canvas = $<HTMLCanvasElement>("overlay");
const ctx2d = canvas.getContext("2d")!;
const flashEl = $<HTMLDivElement>("flash");

const WASM_BASE = new URL("/mediapipe/wasm", location.href).toString();

const stats = {
  cameraFps: new Rolling(120),
  inferenceMs: new Rolling(),
  pipelineMs: new Rolling(),
  captureToEventsMs: new Rolling(),
  captureToWorkerMs: new Rolling(),
  drawMs: new Rolling(),
  queueMs: new Rolling(),
};
let lastFrameAt = 0;
let delegateInUse = "";
let whereInUse = "";
let views: HandView[] = [];
const trails = new Map<number, { x: number; y: number; t: number; on: boolean }[]>();
const lanesForDrawing = new PitchLanes(DEFAULT_PIPELINE.lanes);

let engine: AudioEngine;
let worker: Worker | null = null;
let mainPipeline: GesturePipeline | null = null;
let inFlight = false;
let pianoStatus = "yükleniyor…";
const INSTRUMENT_KEY = "dts.instrument.v1";
let instrument: InstrumentDef = INSTRUMENTS[0];
const RECORD_ITEM = "__record";
const DRAW_ITEM = "__draw";
const menu = new RadialMenu([
  ...INSTRUMENTS.map((i) => ({ id: i.id, label: i.name, hue: i.hue })),
  { id: RECORD_ITEM, label: "● Kayıt", hue: 355 },
  { id: DRAW_ITEM, label: "✎ Çiz / Çal", hue: 285 },
]);

// ---------- DRAW mode (spec 00 §1.3): draw a line, the playhead plays it ----------
let drawMode = false;
interface DrawnStroke {
  points: StrokePoint[];
  hue: number;
  name: string;
}
const strokes: DrawnStroke[] = [];
const liveStrokes = new Map<number, DrawnStroke>();
let strokeCount = 0;

function setDrawMode(on: boolean) {
  drawMode = on;
  $("draw-toggle").classList.toggle("on", on);
  $("draw-toggle").textContent = on ? "✎ Çizim modu: açık" : "✎ Çizim modu";
  if (on) engine.loopCommand("transport");
  liveStrokes.clear();
}

/** Follows the playing hand in DRAW mode; on release the stroke becomes notes in the loop. */
function trackStrokes(v: HandView[]) {
  const right = DEFAULT_PIPELINE.menuZoneX;
  for (const h of v) {
    const drawing = h.phase === "ENGAGED" && !h.silent && h.tip.x <= right;
    let st = liveStrokes.get(h.id);
    if (drawing) {
      if (!st) {
        st = { points: [], hue: instrument.hue, name: instrument.name };
        liveStrokes.set(h.id, st);
      }
      st.points.push({ x: Math.max(0, h.tip.x / right), y: h.tip.y });
    } else if (st && h.phase !== "GRACE") {
      finishStroke(st);
      liveStrokes.delete(h.id);
    }
  }
  for (const [id, st] of liveStrokes) {
    if (!v.some((h) => h.id === id)) {
      finishStroke(st);
      liveStrokes.delete(id);
    }
  }
}

function finishStroke(st: DrawnStroke) {
  if (st.points.length < 2) return;
  const beats = loop?.beats ?? 8;
  const groove = instrument.kind === "drums";
  const cfg = lanesForDrawing.cfg;
  const lanes = new PitchLanes(groove ? { ...cfg, lanes: GROOVE_LEVELS } : cfg);
  const events = strokeToEvents(st.points, {
    loopBeats: beats,
    stepsPerBeat: 4,
    laneAt: (y) => Math.floor(lanes.laneCoord(y)),
    laneValue: (lane) => (groove ? lane : laneToMidi(lane, cfg)),
    mode: groove ? "groove" : "notes",
    velocity: 0.8,
    idBase: 1000 + (strokeCount++ % 1500) * 64,
  });
  if (!events.length) return;
  strokes.push(st);
  engine.loopCommand("draw", {
    spec: { kind: instrument.kind, name: instrument.name, preset: instrument.preset, kit: instrument.kit },
    events,
  });
}

/** Drawn strokes stay on screen; the playhead sweeps over them. */
function drawStrokes(w: number, h: number) {
  const right = DEFAULT_PIPELINE.menuZoneX * w;
  const muted = new Set((loop?.tracks ?? []).filter((t) => t.muted).map((t) => t.name));
  ctx2d.save();
  ctx2d.lineCap = "round";
  ctx2d.lineJoin = "round";
  const all = [...strokes, ...liveStrokes.values()];
  let head = -1;
  if (loop && loop.state !== "idle" && loop.state !== "countIn" && !loop.freeRun) {
    const bpm = Number($<HTMLInputElement>("bpm").value);
    const dt = (performance.now() - loopAt) / 1000;
    head = ((loop.pos + dt * (bpm / 60)) % loop.beats) / loop.beats;
  }
  for (const st of all) {
    const dim = muted.has(st.name) ? 0.3 : 1;
    // Glossy tube (reference look): soft glow, dark rim, body, lighter core, offset specular highlight.
    const path = (dx = 0, dy = 0) => {
      ctx2d.beginPath();
      st.points.forEach((p, i) => (i ? ctx2d.lineTo(p.x * right + dx, p.y * h + dy) : ctx2d.moveTo(p.x * right + dx, p.y * h + dy)));
    };
    const passes: [width: number, color: string, dx: number][] = [
      [30, `hsla(${st.hue}, 95%, 60%, ${0.16 * dim})`, 0],
      [20, `hsla(${st.hue}, 70%, 28%, ${0.95 * dim})`, 0],
      [16, `hsla(${st.hue}, 85%, 55%, ${dim})`, 0],
      [9, `hsla(${st.hue}, 95%, 72%, ${dim})`, -1],
      [3, `rgba(255,255,255,${0.85 * dim})`, -3],
    ];
    for (const [width, color, d] of passes) {
      ctx2d.strokeStyle = color;
      ctx2d.lineWidth = width * dpr;
      path(d * dpr, d * dpr);
      ctx2d.stroke();
    }
    // where the playhead crosses the drawing: a bright spark
    if (head >= 0) {
      for (const p of st.points) {
        if (Math.abs(p.x - head) < 0.008) {
          const x = p.x * right, y = p.y * h;
          const g = ctx2d.createRadialGradient(x, y, 0, x, y, 26 * dpr);
          g.addColorStop(0, `rgba(255,255,255,${0.95 * dim})`);
          g.addColorStop(0.25, `hsla(${st.hue}, 100%, 75%, ${0.7 * dim})`);
          g.addColorStop(1, `hsla(${st.hue}, 100%, 60%, 0)`);
          ctx2d.fillStyle = g;
          ctx2d.beginPath();
          ctx2d.arc(x, y, 26 * dpr, 0, Math.PI * 2);
          ctx2d.fill();
        }
      }
    }
  }
  ctx2d.restore();
  if (!drawMode || !loop) return;
  // beat grid + playhead
  ctx2d.save();
  for (let b = 0; b <= loop.beats; b++) {
    ctx2d.fillStyle = b % 4 === 0 ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.07)";
    ctx2d.fillRect((b / loop.beats) * right, 0, dpr, h);
  }
  if (head >= 0) {
    ctx2d.fillStyle = "rgba(255,255,255,0.85)";
    ctx2d.fillRect(head * right - dpr, 0, 2 * dpr, h);
  }
  ctx2d.fillStyle = "rgba(220,200,255,0.9)";
  ctx2d.font = `600 ${13 * dpr}px system-ui`;
  ctx2d.fillText("✎ ÇİZİM MODU · pinch ile çiz, çizgi döngüde çalar", 12 * dpr, 22 * dpr);
  ctx2d.restore();
}

// ---------- looper UI ----------
let loop: LoopInfo | null = null;
let loopAt = 0;

function toggleRecord() {
  engine?.loopCommand("record");
}

function renderTracks(l: LoopInfo) {
  const rec = $("loop-rec");
  const busy = l.state === "countIn" || l.state === "recording";
  rec.classList.toggle("rec", busy);
  rec.textContent =
    l.state === "countIn" ? "Sayım… (iptal)" : l.state === "recording" ? (l.freeRun ? "■ Bitir (döngü uzunluğu)" : "■ Erken bitir") : "● Kaydet";
  $("loop-tracks").innerHTML = l.tracks
    .map(
      (t, i) => `<div class="trk ${t.muted ? "muted" : ""} ${t.id === l.recId ? "rec" : ""}">
        <span>${i + 1}. ${t.name}${t.id === l.recId ? " · kayıt" : ""}</span>
        <button data-act="mute" data-id="${t.id}" data-muted="${t.muted ? 0 : 1}">${t.muted ? "Aç" : "Sessiz"}</button>
        <button data-act="remove" data-id="${t.id}">Sil</button></div>`,
    )
    .join("");
  $("loop-tracks").querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
    b.onclick = () => engine.loopCommand(b.dataset.act as "mute" | "remove", { id: Number(b.dataset.id), muted: b.dataset.muted === "1" });
  });
}

function bindLoopControls() {
  $<HTMLButtonElement>("loop-rec").onclick = toggleRecord;
  $<HTMLButtonElement>("loop-clear").onclick = () => {
    engine.loopCommand("clear");
    strokes.length = 0;
    if (drawMode) setTimeout(() => engine.loopCommand("transport"), 50);
  };
  $<HTMLButtonElement>("draw-toggle").onclick = () => setDrawMode(!drawMode);
  $<HTMLInputElement>("loop-metro").onchange = (e) => engine.loopCommand("metronome", { on: (e.target as HTMLInputElement).checked });
  let lastTracks = "";
  engine.onLoop = (l) => {
    loop = l;
    loopAt = performance.now();
    const key = JSON.stringify([l.tracks, l.state, l.recId, l.freeRun]);
    if (key !== lastTracks) {
      lastTracks = key;
      // a deleted draw track takes its strokes with it
      const drawNames = new Set(l.tracks.filter((t) => t.draw).map((t) => t.name));
      for (let i = strokes.length - 1; i >= 0; i--) if (!drawNames.has(strokes[i].name)) strokes.splice(i, 1);
      renderTracks(l);
    }
  };
}

/** Groove playhead from the audio thread (drums). */
let grooveStep = -1;
let grooveLevel = 0;
let grooveStepAt = 0;

/** Switches the playing instrument (radial menu, panel buttons or keys 1–8). */
function selectInstrument(id: string) {
  const def = instrumentById(id);
  if (!def || !engine) return;
  instrument = def;
  engine.selectInstrument({ kind: def.kind, name: def.name, preset: def.preset, kit: def.kit });
  applySettings({ pitchMode: def.pitchMode, mode: def.kind === "drums" ? "groove" : "notes" });
  localStorage.setItem(INSTRUMENT_KEY, def.id);
  document.querySelectorAll<HTMLButtonElement>("#instruments button").forEach((b) => b.classList.toggle("on", b.dataset.id === def.id));
}

function buildInstrumentButtons() {
  const box = $("instruments");
  box.innerHTML = INSTRUMENTS.map((d, i) => `<button data-id="${d.id}" title="Kısayol: ${i + 1}">${i + 1}. ${d.name}</button>`).join("");
  box.querySelectorAll<HTMLButtonElement>("button").forEach((b) => (b.onclick = () => selectInstrument(b.dataset.id!)));
}
let currentSettings: PipelineSettings = { predictMs: 30 };

/** Sends settings to wherever the gesture pipeline runs (worker or main thread). */
function applySettings(s: PipelineSettings) {
  currentSettings = { ...currentSettings, ...s };
  if (currentSettings.lanesTop !== undefined) lanesForDrawing.cfg = { ...lanesForDrawing.cfg, top: currentSettings.lanesTop };
  if (currentSettings.lanesBottom !== undefined) lanesForDrawing.cfg = { ...lanesForDrawing.cfg, bottom: currentSettings.lanesBottom };
  worker?.postMessage({ type: "configure", settings: currentSettings } satisfies ToWorker);
  mainPipeline?.applySettings(currentSettings);
}

/**
 * Calibration sets the pinch thresholds. Note lanes keep the full-screen default:
 * a short measured reach squeezed all 15 lanes into a thin band, which made notes
 * hard to hit. The lanes only widen when the measured reach is larger than the default.
 */
function calibrationSettings(c: Calibration): PipelineSettings {
  return {
    pinchOn: c.pinchOn,
    pinchOff: c.pinchOff,
    lanesTop: Math.min(c.top, DEFAULT_PIPELINE.lanes.top),
    lanesBottom: Math.max(c.bottom, DEFAULT_PIPELINE.lanes.bottom),
  };
}

let calibrating = false;
async function runCalibration() {
  if (calibrating) return;
  calibrating = true;
  try {
    const cal = await runCalibrationFlow({ video, coach: $("coach"), getViews: () => views });
    if (cal) {
      saveCalibration(cal);
      applySettings(calibrationSettings(cal));
      syncSliders();
    }
  } finally {
    calibrating = false;
  }
}

// ---------- start ----------
$<HTMLButtonElement>("start").onclick = async () => {
  const errEl = $("start-error");
  errEl.textContent = "";
  try {
    const where = $<HTMLSelectElement>("opt-where").value as "worker" | "main";
    const delegate = $<HTMLSelectElement>("opt-delegate").value as "GPU" | "CPU";
    const fps = Number($<HTMLSelectElement>("opt-fps").value);

    engine = new AudioEngine();
    await engine.start(); // inside the click handler → satisfies autoplay policy

    cameraFps = fps;
    await openCamera(localStorage.getItem(CAMERA_KEY) ?? undefined);

    if (where === "worker") await startWorker(delegate);
    else await startMainThread(delegate);
    whereInUse = where;

    $("start-screen").remove();
    $("panel").hidden = false;
    bindControls();
    buildInstrumentButtons();
    bindLoopControls();
    engine.onStep = (step, level) => {
      grooveStep = step;
      grooveLevel = level;
      grooveStepAt = performance.now();
    };
    selectInstrument(localStorage.getItem(INSTRUMENT_KEY) ?? INSTRUMENTS[0].id);
    await fillCameraList();
    requestAnimationFrame(draw);
    setInterval(renderStats, 250);

    engine
      .loadInstrument(new URL("/instruments/grand-piano", location.href).toString().replace(/\/$/, ""), (p) => {
        pianoStatus = p.loaded === p.total ? "hazır" : `${p.playable ? "çalınabilir, " : ""}${p.loaded}/${p.total}`;
      })
      .catch((err) => (pianoStatus = `yüklenemedi: ${err instanceof Error ? err.message : err}`));

    const saved = loadCalibration();
    if (saved) {
      applySettings(calibrationSettings(saved));
      syncSliders();
    } else {
      runCalibration();
    }
  } catch (err) {
    errEl.textContent = err instanceof Error ? err.message : String(err);
  }
};

// ---------- camera (roadmap 1.1: cihaz seçimi) ----------
const CAMERA_KEY = "dts.camera.v1";
let cameraFps = 60;

async function openCamera(deviceId?: string) {
  const constraints = (id?: string): MediaStreamConstraints => ({
    video: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: cameraFps },
      ...(id ? { deviceId: { exact: id } } : { facingMode: "user" }),
    },
    audio: false,
  });
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints(deviceId));
  } catch (err) {
    if (!deviceId) throw err;
    localStorage.removeItem(CAMERA_KEY); // saved camera unplugged → fall back to default
    stream = await navigator.mediaDevices.getUserMedia(constraints());
  }
  const old = video.srcObject as MediaStream | null;
  video.srcObject = stream;
  await video.play();
  old?.getTracks().forEach((t) => t.stop());
  stats.cameraFps = new Rolling(120);
  lastFrameAt = 0;
}

function cameraLabel(): string {
  const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0];
  return track ? `${track.label} @ ${track.getSettings().frameRate ?? "?"} fps` : "";
}

async function fillCameraList() {
  const select = $<HTMLSelectElement>("camera");
  const current = (video.srcObject as MediaStream | null)?.getVideoTracks()[0]?.getSettings().deviceId;
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  select.innerHTML = cams.map((c, i) => `<option value="${c.deviceId}">${c.label || `Kamera ${i + 1}`}</option>`).join("");
  if (current) select.value = current;
  select.onchange = async () => {
    try {
      await openCamera(select.value);
      localStorage.setItem(CAMERA_KEY, select.value);
    } catch (err) {
      console.error("[camera]", err);
    }
  };
}

// ---------- S1: worker path ----------
async function startWorker(delegate: "GPU" | "CPU") {
  worker = new Worker(new URL("../vision/vision.worker.ts", import.meta.url), { type: "module" });
  await new Promise<void>((resolve, reject) => {
    worker!.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === "ready") {
        delegateInUse = m.delegate;
        resolve();
      } else if (m.type === "error") reject(new Error(m.message));
      else if (m.type === "result") onResult(m.views, m.timings, m.eventCount);
    };
    const init: ToWorker = { type: "init", wasmBase: WASM_BASE, modelUrl: DEFAULT_MODEL_URL, delegate, ring: engine.ring.buffer as SharedArrayBuffer };
    worker!.postMessage(init);
  });
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data;
    if (m.type === "result") onResult(m.views, m.timings, m.eventCount);
    else if (m.type === "error") {
      inFlight = false;
      console.error("[vision worker]", m.message);
    }
  };
  pumpFrames(async (bitmap, tMs, captureAbsMs) => {
    const msg: ToWorker = { type: "frame", bitmap, tMs, captureAbsMs };
    worker!.postMessage(msg, [bitmap]);
  });
}

// ---------- S1: main-thread fallback ----------
async function startMainThread(delegate: "GPU" | "CPU") {
  const landmarker = await createHandLandmarker({ wasmBase: WASM_BASE, modelUrl: DEFAULT_MODEL_URL, delegate });
  delegateInUse = delegate;
  const pipeline = new GesturePipeline(DEFAULT_PIPELINE);
  mainPipeline = pipeline;
  let lastTs = -1;
  pumpFrames(async (bitmap, tMs, captureAbsMs) => {
    const receivedAbsMs = nowAbsMs();
    const ts = tMs <= lastTs ? lastTs + 1 : tMs;
    lastTs = ts;
    const t0 = performance.now();
    const res = landmarker.detectForVideo(bitmap, ts);
    const t1 = performance.now();
    bitmap.close();
    const hands: HandInput[] = res.landmarks.map((lm, i) => ({
      landmarks: lm.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })),
      handedness: res.handedness[i]?.[0]?.categoryName === "Left" ? "Right" : "Left",
      score: res.handedness[i]?.[0]?.score ?? 0,
    }));
    const out = pipeline.process(hands, ts);
    for (const ev of out.events) engine.send(ev[0], ev[1], ev[2], ev[3]);
    const t2 = performance.now();
    onResult(out.views, { captureAbsMs, receivedAbsMs, inferenceMs: t1 - t0, pipelineMs: t2 - t1, doneAbsMs: nowAbsMs() }, out.events.length);
  });
}

/** Grabs camera frames with requestVideoFrameCallback; drops frames while one is in flight (no queue build-up). */
function pumpFrames(send: (bitmap: ImageBitmap, tMs: number, captureAbsMs: number) => Promise<void>) {
  const onFrame = async (now: number, meta: VideoFrameCallbackMetadata) => {
    if (lastFrameAt) stats.cameraFps.push(1000 / (now - lastFrameAt));
    lastFrameAt = now;
    if (!inFlight) {
      inFlight = true;
      const captureRel = meta.captureTime ?? meta.expectedDisplayTime ?? now;
      const bitmap = await createImageBitmap(video, { resizeWidth: 640, resizeHeight: Math.round((640 * video.videoHeight) / video.videoWidth) });
      await send(bitmap, meta.mediaTime * 1000, performance.timeOrigin + captureRel);
    }
    video.requestVideoFrameCallback(onFrame);
  };
  video.requestVideoFrameCallback(onFrame);
}

function onResult(v: HandView[], t: FrameTimings, eventCount: number) {
  inFlight = false;
  views = v;
  stats.inferenceMs.push(t.inferenceMs);
  stats.pipelineMs.push(t.pipelineMs);
  stats.captureToEventsMs.push(t.doneAbsMs - t.captureAbsMs);
  stats.captureToWorkerMs.push(t.receivedAbsMs - t.captureAbsMs);
  const now = performance.now();
  for (const h of v) {
    const tr = trails.get(h.id) ?? [];
    tr.push({ x: h.tip.x, y: h.tip.y, t: now, on: h.phase === "ENGAGED" && !h.silent });
    while (tr.length && now - tr[0].t > TRAIL_MS) tr.shift();
    trails.set(h.id, tr);
  }
  if (drawMode) trackStrokes(v);
  const chosen = menu.update(v, now, canvas.clientWidth / Math.max(1, canvas.clientHeight));
  if (chosen === RECORD_ITEM) toggleRecord();
  else if (chosen === DRAW_ITEM) setDrawMode(!drawMode);
  else if (chosen) selectInstrument(chosen);
  if (eventCount > 0 && flashMode && v.some((h) => h.phase === "ENGAGED")) flash();
}

// ---------- S3: latency aids ----------
let flashMode = false;
function flash() {
  flashEl.classList.add("on");
  setTimeout(() => flashEl.classList.remove("on"), 60);
}
window.addEventListener("keydown", (e) => {
  const digit = /^Digit([1-9])$/.exec(e.code);
  if (digit && engine && !(e.target instanceof HTMLInputElement)) {
    const def = INSTRUMENTS[Number(digit[1]) - 1];
    if (def) selectInstrument(def.id);
    return;
  }
  if (e.code === "KeyD" && engine && !(e.target instanceof HTMLInputElement)) {
    setDrawMode(!drawMode);
    return;
  }
  if (e.code === "KeyR" && engine && !(e.target instanceof HTMLInputElement)) {
    toggleRecord();
    return;
  }
  if (e.code === "Space" && engine) {
    e.preventDefault();
    engine.click();
    flash();
  }
});

// ---------- controls ----------
function syncSliders() {
  const set = (id: string, v: number | undefined, scale: number) => {
    if (v === undefined) return;
    $<HTMLInputElement>(id).value = String(Math.round(v * scale));
    $(`${id}-v`).textContent = scale === 1 ? String(v) : v.toFixed(2);
  };
  set("predict", currentSettings.predictMs, 1);
  set("pinch-on", currentSettings.pinchOn, 100);
  set("pinch-off", currentSettings.pinchOff, 100);
}

function bindControls() {
  const predict = $<HTMLInputElement>("predict");
  const on = $<HTMLInputElement>("pinch-on");
  const off = $<HTMLInputElement>("pinch-off");
  const update = () => {
    applySettings({ predictMs: Number(predict.value), pinchOn: Number(on.value) / 100, pinchOff: Number(off.value) / 100 });
    syncSliders();
  };
  for (const el of [predict, on, off]) el.oninput = update;
  const bpm = $<HTMLInputElement>("bpm");
  bpm.oninput = () => {
    engine.setBpm(Number(bpm.value));
    $("bpm-v").textContent = bpm.value;
  };
  $<HTMLButtonElement>("recalibrate").onclick = () => runCalibration();
  $<HTMLInputElement>("flash-mode").onchange = (e) => (flashMode = (e.target as HTMLInputElement).checked);
  $<HTMLButtonElement>("report").onclick = downloadReport;
}

function audioQueue() {
  const s = engine.stats();
  stats.queueMs.pushAll(s.queueLatencyMs);
  return s;
}

function renderStats() {
  const a = audioQueue();
  const out = a.baseLatencyMs + a.outputLatencyMs;
  const est50 = stats.captureToEventsMs.percentile(50) + stats.queueMs.percentile(50) + out;
  const est95 = stats.captureToEventsMs.percentile(95) + stats.queueMs.percentile(95) + out;
  const rows: [string, string][] = [
    ["Grand Piano", pianoStatus],
    ["Çıkarım yeri / delegate", `${whereInUse} / ${delegateInUse}`],
    ["Kamera fps", fmt(stats.cameraFps.percentile(50), 0)],
    ["Çıkarım ms (p50 / p95)", `${fmt(stats.inferenceMs.percentile(50))} / ${fmt(stats.inferenceMs.percentile(95))}`],
    ["Jest pipeline ms (p50)", fmt(stats.pipelineMs.percentile(50), 2)],
    ["Yakalama → olay ms (p50 / p95)", `${fmt(stats.captureToEventsMs.percentile(50))} / ${fmt(stats.captureToEventsMs.percentile(95))}`],
    ["  ↳ kamera → worker ms (p50 / p95)", `${fmt(stats.captureToWorkerMs.percentile(50))} / ${fmt(stats.captureToWorkerMs.percentile(95))}`],
    ["Çizim ms/kare (p50 / p95)", `${fmt(stats.drawMs.percentile(50))} / ${fmt(stats.drawMs.percentile(95))}`],
    ["Kuyruk → worklet ms (p50 / p95)", `${fmt(stats.queueMs.percentile(50))} / ${fmt(stats.queueMs.percentile(95))}`],
    ["Ses çıkışı ms (base + output)", `${fmt(a.baseLatencyMs)} + ${fmt(a.outputLatencyMs)}`],
    ["Tahmini toplam ms (p50 / p95)", `${fmt(est50, 0)} / ${fmt(est95, 0)}`],
    ["Not", "Kamera sensör gecikmesi bu toplama dahil değil; 240 fps video ile ölçün (docs/09 §3)."],
  ];
  $("stats").innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("");
}

function downloadReport() {
  const a = engine.stats();
  const report = {
    createdAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    where: whereInUse,
    delegate: delegateInUse,
    video: { width: video.videoWidth, height: video.videoHeight, camera: cameraLabel() },
    audio: { sampleRate: a.sampleRate, baseLatencyMs: a.baseLatencyMs, outputLatencyMs: a.outputLatencyMs },
    samples: {
      cameraFps: stats.cameraFps.all(),
      inferenceMs: stats.inferenceMs.all(),
      pipelineMs: stats.pipelineMs.all(),
      captureToEventsMs: stats.captureToEventsMs.all(),
      captureToWorkerMs: stats.captureToWorkerMs.all(),
      drawMs: stats.drawMs.all(),
      queueMs: stats.queueMs.all(),
    },
  };
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `dts-latency-${Date.now()}.json`;
  link.click();
}

// ---------- rendering ----------
const HAND_EDGES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];
const TRAIL_MS = 1600;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const noteName = (m: number) => `${NOTE_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;

/** Canvas pixel ratio is capped: the camera is 720p, and a full Retina-size glow canvas competes with
 *  MediaPipe for the same GPU (Faz 1 ölçümünde ~10 ms ek gecikme). */
const MAX_DPR = 1.25;
let dpr = Math.min(devicePixelRatio, MAX_DPR);

function draw() {
  const t0 = performance.now();
  dpr = Math.min(devicePixelRatio, MAX_DPR);
  const cw = Math.round(canvas.clientWidth * dpr), ch = Math.round(canvas.clientHeight * dpr);
  // Reassigning width/height reallocates the backing store every frame; only do it on resize.
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const w = cw, h = ch;
  ctx2d.clearRect(0, 0, w, h);
  ctx2d.save();
  // mirrored, dimmed camera
  ctx2d.translate(w, 0);
  ctx2d.scale(-1, 1);
  ctx2d.globalAlpha = drawMode ? 0.8 : 0.45; // DRAW: camera stays visible, like the reference
  ctx2d.drawImage(video, 0, 0, w, h);
  ctx2d.restore();

  if (instrument.kind === "drums") drawGroove(w, h);
  else drawLanes(w, h);

  // trails: additive neon ribbon — wide soft glow pass + thin bright core (Faz 1 görsel iz)
  const now = performance.now();
  ctx2d.save();
  ctx2d.globalCompositeOperation = "lighter";
  ctx2d.lineCap = "round";
  ctx2d.lineJoin = "round";
  for (const tr of drawMode ? [] : trails.values()) {
    for (const pass of [0, 1]) {
      for (let i = 1; i < tr.length; i++) {
        const a = tr[i - 1], b = tr[i];
        const life = 1 - (now - b.t) / TRAIL_MS;
        if (life <= 0 || (!b.on && pass === 0)) continue;
        const width = b.on ? (pass === 0 ? 26 : 6) : 2;
        const alpha = b.on ? (pass === 0 ? 0.16 : 0.9) : 0.2;
        ctx2d.strokeStyle = b.on ? `hsla(${instrument.hue - 40 * (1 - life)}, 95%, ${pass === 0 ? 60 : 82}%, ${alpha * life})` : `rgba(255,255,255,${alpha * life})`;
        ctx2d.lineWidth = width * dpr * (0.35 + 0.65 * life);
        ctx2d.beginPath();
        ctx2d.moveTo(a.x * w, a.y * h);
        ctx2d.lineTo(b.x * w, b.y * h);
        ctx2d.stroke();
      }
    }
  }
  ctx2d.restore();

  drawStrokes(w, h);
  drawLoop(w, h);
  drawMenu(w, h);

  // skeletons + cursors
  for (const v of views) {
    if (v.landmarks.length) {
      ctx2d.strokeStyle = "rgba(255,255,255,0.35)";
      ctx2d.lineWidth = 2 * dpr;
      for (const [i, j] of HAND_EDGES) {
        ctx2d.beginPath();
        ctx2d.moveTo(v.landmarks[i].x * w, v.landmarks[i].y * h);
        ctx2d.lineTo(v.landmarks[j].x * w, v.landmarks[j].y * h);
        ctx2d.stroke();
      }
    }
    const x = v.tip.x * w, y = v.tip.y * h, r = 14 * dpr;
    ctx2d.beginPath();
    ctx2d.arc(x, y, r, 0, Math.PI * 2);
    if (v.phase === "ENGAGED") {
      ctx2d.fillStyle = "rgba(120,220,255,0.9)";
      ctx2d.fill();
      if (v.midi !== null) {
        ctx2d.fillStyle = "#fff";
        ctx2d.fillText(noteName(v.midi), x + r + 6, y + 4);
      }
    } else {
      ctx2d.setLineDash(v.phase === "GRACE" ? [4, 4] : []);
      ctx2d.strokeStyle = "rgba(255,255,255,0.8)";
      ctx2d.stroke();
      ctx2d.setLineDash([]);
    }
  }
  stats.drawMs.push(performance.now() - t0);
  requestAnimationFrame(draw);
}

function drawLanes(w: number, h: number) {
  const cfg = lanesForDrawing.cfg;

  const engaged = views.some((v) => v.phase === "ENGAGED");
  ctx2d.font = `${11 * dpr}px system-ui`;
  for (let i = 0; i <= cfg.lanes; i++) {
    const y = (cfg.bottom - (i / cfg.lanes) * (cfg.bottom - cfg.top)) * h;
    ctx2d.strokeStyle = `rgba(143,211,255,${drawMode ? 0.06 : engaged ? 0.25 : 0.08})`;
    ctx2d.beginPath();
    ctx2d.moveTo(0, y);
    ctx2d.lineTo(w, y);
    ctx2d.stroke();
    if (i < cfg.lanes) {
      ctx2d.fillStyle = "rgba(200,220,255,0.6)";
      const mid = (cfg.bottom - ((i + 0.5) / cfg.lanes) * (cfg.bottom - cfg.top)) * h;
      const midi = cfg.rootMidi + Math.floor(i / 5) * 12 + [0, 2, 4, 7, 9][i % 5];
      ctx2d.fillText(noteName(midi), 8 * dpr, mid + 4);
    }
  }
}

/**
 * Groove mode: the same lane/line view as the melodic instruments, but the bands
 * are groove intensity levels. A 16-step strip at the top shows the playing bar.
 */
function drawGroove(w: number, h: number) {
  const cfg = lanesForDrawing.cfg;
  const band = (i: number) => (cfg.bottom - (i / GROOVE_LEVELS) * (cfg.bottom - cfg.top)) * h;
  const playing = performance.now() - grooveStepAt < 1000;
  ctx2d.save();
  ctx2d.font = `${12 * dpr}px system-ui`;
  for (let i = 0; i <= GROOVE_LEVELS; i++) {
    const y = band(i);
    ctx2d.strokeStyle = `rgba(143,211,255,${playing ? 0.25 : 0.1})`;
    ctx2d.beginPath();
    ctx2d.moveTo(0, y);
    ctx2d.lineTo(w, y);
    ctx2d.stroke();
    if (i < GROOVE_LEVELS) {
      const active = playing && i === grooveLevel;
      if (active) {
        ctx2d.fillStyle = `hsla(${instrument.hue}, 90%, 55%, 0.12)`;
        ctx2d.fillRect(0, band(i + 1), w, band(i) - band(i + 1));
      }
      ctx2d.fillStyle = active ? "#fff" : "rgba(200,220,255,0.6)";
      ctx2d.fillText(GROOVE_NAMES[i], 8 * dpr, (band(i) + band(i + 1)) / 2 + 4 * dpr);
    }
  }
  // 16-step bar of the playing level: rows = pieces, columns = steps, playhead highlighted.
  const pat = GROOVES[grooveLevel];
  const rows = Object.entries(pat);
  const x0 = 0.2 * w, x1 = 0.8 * w, cell = (x1 - x0) / 16, top = 0.025 * h;
  rows.forEach(([, steps], r) => {
    for (let k = 0; k < 16; k++) {
      const on = steps[k] !== ".";
      const head = playing && k === grooveStep;
      ctx2d.fillStyle = on
        ? `hsla(${instrument.hue + r * 30}, 90%, ${head ? 75 : 55}%, ${head ? 1 : steps[k] === "x" ? 0.7 : 0.35})`
        : `rgba(255,255,255,${head ? 0.35 : 0.06})`;
      ctx2d.fillRect(x0 + k * cell + 1, top + r * 9 * dpr, cell - 2, 7 * dpr);
    }
  });
  ctx2d.restore();
}

/** Loop bar along the bottom, red frame while recording, big count-in numbers. */
function drawLoop(w: number, h: number) {
  if (!loop || (loop.state === "idle" && loop.tracks.length === 0)) return;
  // interpolate between the ~30 Hz audio-thread updates
  const bpm = Number($<HTMLInputElement>("bpm").value);
  const dt = (performance.now() - loopAt) / 1000;
  const right = DEFAULT_PIPELINE.menuZoneX * w;
  ctx2d.save();
  if (loop.state === "countIn") {
    const n = Math.max(1, Math.ceil(loop.countIn - dt * (bpm / 60)));
    ctx2d.fillStyle = "rgba(255,110,125,0.9)";
    ctx2d.textAlign = "center";
    ctx2d.font = `700 ${120 * dpr}px system-ui`;
    ctx2d.fillText(String(n), right / 2, h / 2 + 40 * dpr);
    ctx2d.font = `${16 * dpr}px system-ui`;
    ctx2d.fillText(`Kayıt başlıyor · ${instrument.name}`, right / 2, h / 2 + 80 * dpr);
    ctx2d.restore();
    return;
  }
  const live = loop.pos + dt * (bpm / 60);
  if (loop.freeRun) {
    // First take: no loop length yet → bar counter instead of a progress bar.
    const bar = Math.floor(live / 4) + 1;
    ctx2d.fillStyle = "rgba(255,110,125,0.95)";
    ctx2d.font = `600 ${14 * dpr}px system-ui`;
    ctx2d.fillText(`● KAYIT · ${instrument.name} · ${bar}. ölçü — bitirmek için R ya da menüde ● Kayıt`, 12 * dpr, h - 16 * dpr);
    ctx2d.strokeStyle = "rgba(255,70,95,0.85)";
    ctx2d.lineWidth = 4 * dpr;
    ctx2d.strokeRect(2 * dpr, 2 * dpr, w - 4 * dpr, h - 4 * dpr);
    ctx2d.restore();
    return;
  }
  const pos = live % loop.beats;
  const y = h - 18 * dpr, x0 = 12 * dpr, x1 = right - 12 * dpr;
  ctx2d.fillStyle = "rgba(255,255,255,0.12)";
  ctx2d.fillRect(x0, y, x1 - x0, 6 * dpr);
  ctx2d.fillStyle = loop.state === "recording" ? "rgba(255,90,110,0.95)" : "rgba(143,211,255,0.9)";
  ctx2d.fillRect(x0, y, ((x1 - x0) * pos) / loop.beats, 6 * dpr);
  for (let b = 0; b <= loop.beats; b++) {
    ctx2d.fillStyle = b % 4 === 0 ? "rgba(255,255,255,0.7)" : "rgba(255,255,255,0.3)";
    ctx2d.fillRect(x0 + ((x1 - x0) * b) / loop.beats - dpr, y - (b % 4 === 0 ? 6 : 3) * dpr, 2 * dpr, (b % 4 === 0 ? 12 : 9) * dpr);
  }
  ctx2d.font = `${12 * dpr}px system-ui`;
  ctx2d.fillStyle = "rgba(230,240,255,0.85)";
  const label =
    loop.state === "recording" ? `● KAYIT · ${instrument.name} · bir tur sonra katman olarak eklenecek` : `Loop · ${loop.bars} ölçü · ${loop.tracks.length} katman`;
  ctx2d.fillText(label, x0, y - 10 * dpr);
  if (loop.state === "recording") {
    ctx2d.strokeStyle = "rgba(255,70,95,0.85)";
    ctx2d.lineWidth = 4 * dpr;
    ctx2d.strokeRect(2 * dpr, 2 * dpr, w - 4 * dpr, h - 4 * dpr);
  }
  ctx2d.restore();
}

/** Right-edge menu handle, dwell ring and the open radial menu. */
function drawMenu(w: number, h: number) {
  const zoneX = DEFAULT_PIPELINE.menuZoneX * w;
  const grad = ctx2d.createLinearGradient(zoneX, 0, w, 0);
  grad.addColorStop(0, "rgba(143,211,255,0)");
  grad.addColorStop(1, `rgba(143,211,255,${menu.state === "closed" ? 0.1 : 0.22})`);
  ctx2d.fillStyle = grad;
  ctx2d.fillRect(zoneX, 0, w - zoneX, h);
  ctx2d.save();
  ctx2d.translate(w - 14 * dpr, h / 2);
  ctx2d.rotate(-Math.PI / 2);
  ctx2d.textAlign = "center";
  ctx2d.fillStyle = "rgba(220,235,255,0.55)";
  ctx2d.font = `${12 * dpr}px system-ui`;
  ctx2d.fillText(`MENÜ · ${instrument.name}`, 0, 0);
  ctx2d.restore();

  if (menu.state === "arming") {
    const v = views.find((x) => x.silent);
    if (v) {
      ctx2d.strokeStyle = "rgba(255,255,255,0.9)";
      ctx2d.lineWidth = 3 * dpr;
      ctx2d.beginPath();
      ctx2d.arc(v.tip.x * w, v.tip.y * h, 24 * dpr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * menu.armProgress);
      ctx2d.stroke();
    }
  }
  if (menu.state !== "open") return;

  const cx = menu.center.x * w, cy = menu.center.y * h;
  const r0 = menu.innerR * h, r1 = 0.3 * h;
  const n = menu.items.length;
  const slice = (Math.PI * 2) / n;
  ctx2d.save();
  ctx2d.fillStyle = "rgba(5,8,16,0.55)";
  ctx2d.beginPath();
  ctx2d.arc(cx, cy, r1 + 6 * dpr, 0, Math.PI * 2);
  ctx2d.fill();
  menu.items.forEach((it, i) => {
    // slice i is centred on angle i*slice measured clockwise from straight up
    const a0 = -Math.PI / 2 + i * slice - slice / 2, a1 = a0 + slice;
    const hot = i === menu.hovered;
    const current = it.id === instrument.id;
    ctx2d.beginPath();
    ctx2d.arc(cx, cy, r1, a0 + 0.02, a1 - 0.02);
    ctx2d.arc(cx, cy, r0, a1 - 0.02, a0 + 0.02, true);
    ctx2d.closePath();
    ctx2d.fillStyle = `hsla(${it.hue}, 90%, ${hot ? 60 : 35}%, ${hot ? 0.85 : 0.45})`;
    ctx2d.fill();
    if (current) {
      ctx2d.strokeStyle = "rgba(255,255,255,0.8)";
      ctx2d.lineWidth = 2 * dpr;
      ctx2d.stroke();
    }
    const am = (a0 + a1) / 2, rm = (r0 + r1) / 2;
    ctx2d.fillStyle = "#fff";
    ctx2d.textAlign = "center";
    ctx2d.font = `${hot ? 600 : 400} ${13 * dpr}px system-ui`;
    ctx2d.fillText(it.label, cx + Math.cos(am) * rm, cy + Math.sin(am) * rm + 4 * dpr);
  });
  ctx2d.fillStyle = "rgba(220,235,255,0.75)";
  ctx2d.font = `${11 * dpr}px system-ui`;
  ctx2d.fillText(menu.hovered >= 0 ? "bırak → seç" : "iptal", cx, cy + 4 * dpr);
  ctx2d.restore();
}

// Exposed for console debugging.
Object.assign(window, {
  dts: {
    get engine() {
      return engine;
    },
    EV,
    menu,
    drawStroke: (points: StrokePoint[]) => finishStroke({ points, hue: instrument.hue, name: instrument.name }),
  },
});
