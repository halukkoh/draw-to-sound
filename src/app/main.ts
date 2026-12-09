/**
 * The app: one screen, no clicking after "Başla". Showing a hand starts the band
 * (chords, drums, bass, pad). Pinch plays melody on chord-aware lanes; holding a
 * fingertip on a balloon at the top switches instrument; a fist turns the last
 * 4 bars into a loop layer; waving removes the last layer.
 */
import { AudioEngine } from "../audio/engine";
import { JAM_LANES, nowAbsMs } from "../audio/controlEvents";
import { PROGRESSION, laneNote } from "../audio/jam";
import type { FromWorker, PipelineSettings, ToWorker } from "../vision/messages";
import { DEFAULT_MODEL_URL } from "../vision/handLandmarker";
import { DEFAULT_PIPELINE, type HandView } from "../vision/pipeline";
import { loadCalibration } from "../vision/calibration";
import { instrumentById } from "../instruments/registry";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>("video");
const canvas = $<HTMLCanvasElement>("overlay");
const g = canvas.getContext("2d")!;
const WASM_BASE = new URL("/mediapipe/wasm", location.href).toString();

/** Play area: below the balloons, above the chord strip. */
const LANES_TOP = 0.2;
const LANES_BOTTOM = 0.9;

interface Balloon {
  id: string;
  label: string;
  hue: number;
  bass?: boolean;
  x: number;
}
const BALLOONS: Balloon[] = [
  { id: "grand-piano", label: "Piyano", hue: 195, x: 0.2 },
  { id: "analog-lead", label: "Synth", hue: 320, x: 0.4 },
  { id: "warm-pad", label: "Pad", hue: 265, x: 0.6 },
  { id: "synth-bass", label: "Bas", hue: 140, x: 0.8, bass: true },
];
const BALLOON_Y = 0.085;
const DWELL_MS = 600;
const INSTRUMENT_KEY = "dts.app.instrument.v1";

let engine: AudioEngine;
let worker: Worker | null = null;
let views: HandView[] = [];
let current = BALLOONS[0];
let dwell: { id: string; since: number } | null = null;
let inFlight = false;

// ---------- instrument ----------
function select(b: Balloon) {
  const def = instrumentById(b.id)!;
  current = b;
  engine.selectInstrument({ kind: def.kind, name: b.label, preset: def.preset, kit: def.kit }, { bass: !!b.bass });
  configure({ pitchMode: def.pitchMode });
  localStorage.setItem(INSTRUMENT_KEY, b.id);
}

let settings: PipelineSettings = { mode: "jam", lanesTop: LANES_TOP, lanesBottom: LANES_BOTTOM, predictMs: 30 };
function configure(s: PipelineSettings) {
  settings = { ...settings, ...s };
  worker?.postMessage({ type: "configure", settings } satisfies ToWorker);
}

// ---------- presence & energy → band ----------
let present = false;
let lastSeen = 0;
let energy = 0;
let lastEnergySent = 0;
let lastResultAt = 0;

function updateBand(v: HandView[], now: number) {
  const seen = v.some((h) => h.landmarks.length > 0);
  if (seen) lastSeen = now;
  const want = seen || now - lastSeen < 3000;
  if (want !== present) {
    present = want;
    engine.jamCommand("presence", { present });
  }
  const dt = lastResultAt ? Math.min(0.2, (now - lastResultAt) / 1000) : 0;
  lastResultAt = now;
  const speed = Math.max(0, ...v.filter((h) => h.landmarks.length).map((h) => h.speed));
  const target = seen ? Math.min(1, speed / 5) : 0;
  energy += (target - energy) * (1 - Math.exp(-dt / 2.5));
  if (now - lastEnergySent > 250) {
    lastEnergySent = now;
    engine.jamCommand("energy", { energy });
  }
}

// ---------- balloons (dwell to choose) ----------
function updateBalloons(v: HandView[], now: number) {
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  const r = balloonRadius();
  let over: Balloon | null = null;
  for (const h of v) {
    if (!h.landmarks.length || h.phase === "ENGAGED" || h.fist) continue;
    for (const b of BALLOONS) {
      if (Math.hypot((h.tip.x - b.x) * aspect, h.tip.y - BALLOON_Y) < r * 1.15) over = b;
    }
  }
  if (!over || over.id === current.id) {
    dwell = null;
    return;
  }
  if (!dwell || dwell.id !== over.id) dwell = { id: over.id, since: now };
  else if (now - dwell.since >= DWELL_MS) {
    select(over);
    toast(`${over.label}`);
    dwell = null;
  }
}
const balloonRadius = () => 0.062;

// ---------- toasts ----------
const NOTICES: Record<string, string> = {
  captured: "✊ Loop eklendi",
  waiting: "✊ Ölçü bitince eklenecek…",
  empty: "Son 4 ölçüde nota yok",
  undo: "👋 Son katman silindi",
  nothing: "Silinecek katman yok",
};
let toastTimer = 0;
function toast(text: string) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("on"), 1600);
}

// ---------- camera & tracking ----------
const CAMERA_KEY = "dts.camera.v1";
async function openCamera(deviceId?: string) {
  const c = (id?: string): MediaStreamConstraints => ({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 }, ...(id ? { deviceId: { exact: id } } : { facingMode: "user" }) },
    audio: false,
  });
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(c(deviceId));
  } catch (err) {
    if (!deviceId) throw err;
    localStorage.removeItem(CAMERA_KEY);
    stream = await navigator.mediaDevices.getUserMedia(c());
  }
  const old = video.srcObject as MediaStream | null;
  video.srcObject = stream;
  await video.play();
  old?.getTracks().forEach((t) => t.stop());
}

async function fillCameraList() {
  const sel = $<HTMLSelectElement>("camera");
  const cur = (video.srcObject as MediaStream | null)?.getVideoTracks()[0]?.getSettings().deviceId;
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  sel.innerHTML = cams.map((cam, i) => `<option value="${cam.deviceId}">${cam.label || `Kamera ${i + 1}`}</option>`).join("");
  if (cur) sel.value = cur;
  sel.onchange = async () => {
    await openCamera(sel.value);
    localStorage.setItem(CAMERA_KEY, sel.value);
  };
}

async function startWorker() {
  worker = new Worker(new URL("../vision/vision.worker.ts", import.meta.url), { type: "module" });
  await new Promise<void>((resolve, reject) => {
    worker!.onmessage = (e: MessageEvent<FromWorker>) => {
      if (e.data.type === "ready") resolve();
      else if (e.data.type === "error") reject(new Error(e.data.message));
    };
    worker!.postMessage({ type: "init", wasmBase: WASM_BASE, modelUrl: DEFAULT_MODEL_URL, delegate: "GPU", ring: engine.ring.buffer as SharedArrayBuffer } satisfies ToWorker);
  });
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    if (e.data.type === "result") onResult(e.data.views);
    else if (e.data.type === "error") {
      inFlight = false;
      console.error("[vision]", e.data.message);
    }
  };
  const onFrame = async (now: number, meta: VideoFrameCallbackMetadata) => {
    if (!inFlight) {
      inFlight = true;
      const capture = performance.timeOrigin + (meta.captureTime ?? meta.expectedDisplayTime ?? now);
      const bitmap = await createImageBitmap(video, { resizeWidth: 640, resizeHeight: Math.round((640 * video.videoHeight) / video.videoWidth) });
      worker!.postMessage({ type: "frame", bitmap, tMs: meta.mediaTime * 1000, captureAbsMs: capture } satisfies ToWorker, [bitmap]);
    }
    video.requestVideoFrameCallback(onFrame);
  };
  video.requestVideoFrameCallback(onFrame);
}

const trails = new Map<number, { x: number; y: number; t: number; on: boolean }[]>();
function onResult(v: HandView[]) {
  inFlight = false;
  views = v;
  const now = performance.now();
  updateBand(v, now);
  updateBalloons(v, now);
  for (const h of v) {
    const tr = trails.get(h.id) ?? [];
    tr.push({ x: h.tip.x, y: h.tip.y, t: now, on: h.phase === "ENGAGED" && !h.silent });
    while (tr.length && now - tr[0].t > 1200) tr.shift();
    trails.set(h.id, tr);
  }
}

// ---------- start (the one click the browser requires for sound + camera) ----------
$<HTMLButtonElement>("start").onclick = async () => {
  const err = $("start-error");
  err.textContent = "";
  try {
    engine = new AudioEngine();
    await engine.start();
    await openCamera(localStorage.getItem(CAMERA_KEY) ?? undefined);
    await startWorker();
    const cal = loadCalibration();
    configure(cal ? { pinchOn: cal.pinchOn, pinchOff: cal.pinchOff } : {});
    engine.setBpm(96);
    engine.jamCommand("enable", { on: true });
    engine.onJamNotice = (n) => NOTICES[n] && toast(NOTICES[n]);
    select(BALLOONS.find((b) => b.id === localStorage.getItem(INSTRUMENT_KEY)) ?? BALLOONS[0]);
    engine.loadInstrument(new URL("/instruments/grand-piano", location.href).toString().replace(/\/$/, "")).catch((e) => console.error("[piano]", e));
    $("start-screen").remove();
    bindDrawer();
    startedAt = performance.now();
    requestAnimationFrame(draw);
  } catch (e) {
    err.textContent = e instanceof Error ? e.message : String(e);
  }
};

function bindDrawer() {
  const gear = $<HTMLButtonElement>("gear");
  const drawer = $("drawer");
  gear.hidden = false;
  gear.onclick = () => {
    drawer.hidden = !drawer.hidden;
    if (!drawer.hidden) fillCameraList();
  };
  const bpm = $<HTMLInputElement>("bpm");
  bpm.oninput = () => {
    engine.setBpm(Number(bpm.value));
    $("bpm-v").textContent = bpm.value;
  };
  $<HTMLButtonElement>("clear-layers").onclick = () => engine.jamCommand("clear");
}

// ---------- drawing ----------
const MAX_DPR = 1.25;
let startedAt = 0;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const LEVEL_NAMES = ["Sade", "Sakin", "Groove", "Yoğun", "Coşkulu", "Geçiş"];

function draw() {
  const dpr = Math.min(devicePixelRatio, MAX_DPR);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const now = performance.now();
  const jam = engine.jam;
  const bpm = Number($<HTMLInputElement>("bpm").value);
  const beat = jam.running ? jam.beat + ((now - engine.jamAt) / 1000) * (bpm / 60) : 0;
  const chordIdx = jam.running ? Math.floor(beat / 4) % PROGRESSION.length : 0;
  const chord = PROGRESSION[chordIdx];
  const hue = current.hue;

  g.clearRect(0, 0, w, h);
  g.save();
  g.translate(w, 0);
  g.scale(-1, 1);
  g.globalAlpha = 0.55;
  g.drawImage(video, 0, 0, w, h);
  g.restore();
  g.fillStyle = "rgba(5,6,12,0.25)";
  g.fillRect(0, 0, w, h);

  // beat pulse
  const pulse = jam.running ? Math.pow(1 - (beat % 1), 3) : 0;

  // lanes: 7 broad bands, lit where a hand plays
  const laneH = ((LANES_BOTTOM - LANES_TOP) * h) / JAM_LANES;
  const playing = new Set<number>();
  for (const v of views) {
    if (v.phase === "ENGAGED" && !v.silent && v.midi !== null) playing.add(v.midi);
  }
  g.font = `${13 * dpr}px system-ui`;
  for (let i = 0; i < JAM_LANES; i++) {
    const y0 = LANES_BOTTOM * h - (i + 1) * laneH;
    const lit = playing.has(i);
    g.fillStyle = lit ? `hsla(${hue}, 90%, 60%, 0.28)` : `hsla(${hue}, 60%, 50%, ${i % 2 ? 0.05 : 0.09})`;
    g.fillRect(0, y0, w, laneH);
    g.fillStyle = `hsla(${hue}, 80%, 85%, ${lit ? 0.95 : 0.45})`;
    const m = laneNote(i, chord);
    g.fillText(`${NOTE_NAMES[m % 12]}`, 12 * dpr, y0 + laneH / 2 + 5 * dpr);
  }

  // trails
  g.save();
  g.globalCompositeOperation = "lighter";
  g.lineCap = "round";
  for (const tr of trails.values()) {
    for (let i = 1; i < tr.length; i++) {
      const a = tr[i - 1], b = tr[i];
      const life = 1 - (now - b.t) / 1200;
      if (life <= 0 || !b.on) continue;
      g.strokeStyle = `hsla(${hue}, 95%, 70%, ${0.8 * life})`;
      g.lineWidth = (4 + 14 * life) * dpr;
      g.beginPath();
      g.moveTo(a.x * w, a.y * h);
      g.lineTo(b.x * w, b.y * h);
      g.stroke();
    }
  }
  g.restore();

  drawBalloons(w, h, dpr, now);
  drawChordStrip(w, h, dpr, beat, chordIdx, pulse, jam.running, jam.pending);
  drawLayers(w, h, dpr, jam.layers, jam.level, jam.running);

  // cursors
  for (const v of views) {
    if (!v.landmarks.length) continue;
    const x = v.tip.x * w, y = v.tip.y * h;
    if (v.fist) {
      const p = v.landmarks[9];
      g.fillStyle = "rgba(255,80,120,0.35)";
      g.beginPath();
      g.arc(p.x * w, p.y * h, 46 * dpr, 0, Math.PI * 2);
      g.fill();
      continue;
    }
    g.beginPath();
    g.arc(x, y, (v.phase === "ENGAGED" ? 16 : 12) * dpr * (1 + 0.15 * pulse), 0, Math.PI * 2);
    if (v.phase === "ENGAGED" && !v.silent) {
      g.fillStyle = `hsla(${hue}, 95%, 72%, 0.95)`;
      g.fill();
    } else {
      g.strokeStyle = "rgba(255,255,255,0.85)";
      g.lineWidth = 2 * dpr;
      g.stroke();
    }
  }

  // first-run help, fades after 25 s
  const age = (now - startedAt) / 1000;
  if (age < 25 || !views.length) {
    const a = !views.length ? 0.9 : Math.max(0, 1 - (age - 18) / 7);
    g.fillStyle = `rgba(235,240,255,${0.85 * a})`;
    g.textAlign = "center";
    g.font = `600 ${20 * dpr}px system-ui`;
    if (!views.length) g.fillText("Elini kameraya göster, müzik başlasın", w / 2, h * 0.5);
    g.font = `${14 * dpr}px system-ui`;
    g.fillText("Başparmak + işaret parmağı = çal  ·  Yumruk = son 4 ölçüyü loop yap  ·  El salla = son loop'u sil", w / 2, h * 0.5 + 34 * dpr);
    g.fillText("Enstrüman değiştirmek için parmağını üstteki balonda bir an tut", w / 2, h * 0.5 + 58 * dpr);
    g.textAlign = "start";
  }
  requestAnimationFrame(draw);
}

function drawBalloons(w: number, h: number, dpr: number, now: number) {
  const r = balloonRadius() * h;
  for (const b of BALLOONS) {
    const x = b.x * w, y = BALLOON_Y * h;
    const on = b.id === current.id;
    const grad = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    grad.addColorStop(0, `hsla(${b.hue}, 95%, 82%, ${on ? 0.95 : 0.5})`);
    grad.addColorStop(1, `hsla(${b.hue}, 85%, 45%, ${on ? 0.9 : 0.35})`);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    if (on) {
      g.strokeStyle = "rgba(255,255,255,0.9)";
      g.lineWidth = 3 * dpr;
      g.stroke();
    }
    if (dwell?.id === b.id) {
      const p = Math.min(1, (now - dwell.since) / DWELL_MS);
      g.strokeStyle = "#fff";
      g.lineWidth = 5 * dpr;
      g.beginPath();
      g.arc(x, y, r + 7 * dpr, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = "#fff";
    g.font = `600 ${Math.round(r * 0.42)}px system-ui`;
    g.textAlign = "center";
    g.fillText(b.label, x, y + r * 0.15);
    g.textAlign = "start";
  }
}

function drawChordStrip(w: number, h: number, dpr: number, beat: number, idx: number, pulse: number, running: boolean, pending: number | null) {
  const y = (LANES_BOTTOM + 0.015) * h, bh = (1 - LANES_BOTTOM - 0.03) * h;
  const bw = Math.min(140 * dpr, w * 0.16), gap = 8 * dpr;
  const x0 = (w - (bw * 4 + gap * 3)) / 2;
  PROGRESSION.forEach((c, i) => {
    const x = x0 + i * (bw + gap);
    const on = running && i === idx;
    g.fillStyle = on ? `rgba(255,255,255,${0.22 + 0.25 * pulse})` : "rgba(255,255,255,0.08)";
    g.beginPath();
    g.roundRect(x, y, bw, bh, 10 * dpr);
    g.fill();
    if (on) {
      g.fillStyle = "rgba(255,255,255,0.55)";
      g.fillRect(x, y + bh - 4 * dpr, bw * ((beat % 4) / 4), 4 * dpr);
    }
    g.fillStyle = on ? "#fff" : "rgba(255,255,255,0.5)";
    g.font = `600 ${Math.round(bh * 0.45)}px system-ui`;
    g.textAlign = "center";
    g.fillText(c.name, x + bw / 2, y + bh * 0.62);
    g.textAlign = "start";
  });
  if (pending !== null) {
    g.strokeStyle = "rgba(255,80,120,0.9)";
    g.lineWidth = 3 * dpr;
    g.strokeRect(x0 - 6 * dpr, y - 4 * dpr, bw * 4 + gap * 3 + 12 * dpr, bh + 8 * dpr);
  }
}

function drawLayers(w: number, h: number, dpr: number, layers: string[], level: number, running: boolean) {
  const y = (LANES_BOTTOM + 0.05) * h;
  g.font = `${13 * dpr}px system-ui`;
  g.fillStyle = "rgba(255,255,255,0.75)";
  g.fillText(running ? `Davul: ${LEVEL_NAMES[level] ?? ""}` : "", 16 * dpr, y);
  g.textAlign = "right";
  const hueOf = (name: string) => BALLOONS.find((b) => b.label === name)?.hue ?? 0;
  let x = w - 70 * dpr;
  for (let i = layers.length - 1; i >= 0; i--) {
    g.fillStyle = `hsl(${hueOf(layers[i])}, 85%, 62%)`;
    g.beginPath();
    g.arc(x, y - 5 * dpr, 8 * dpr, 0, Math.PI * 2);
    g.fill();
    x -= 22 * dpr;
  }
  if (layers.length) {
    g.fillStyle = "rgba(255,255,255,0.75)";
    g.fillText(`Loop ${layers.length}`, x, y);
  }
  g.textAlign = "start";
}

Object.assign(window, {
  dts: {
    get engine() {
      return engine;
    },
    select: (id: string) => {
      const b = BALLOONS.find((x) => x.id === id);
      if (b) select(b);
    },
    nowAbsMs,
    pipelineDefaults: DEFAULT_PIPELINE,
  },
});
