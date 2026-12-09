/**
 * Calibration v1 UI flow (spec 03 §8): camera health → reach (high/low) → pinch open/closed.
 * Shows short coaching prompts in #coach and records samples from the live hand views.
 */
import type { HandView } from "../vision/pipeline";
import {
  computePinchThresholds, computeReach, frameLuma, lightingAdvice, type Calibration,
} from "../vision/calibration";

export interface CalibrationDeps {
  video: HTMLVideoElement;
  coach: HTMLElement;
  getViews: () => HandView[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Skipped extends Error {}

export async function runCalibrationFlow(deps: CalibrationDeps): Promise<Calibration | null> {
  const { coach } = deps;
  let skipped = false;
  coach.hidden = false;
  const say = (title: string, detail = "", progress?: number) => {
    coach.innerHTML = `
      <div class="coach-title">${title}</div>
      ${detail ? `<div class="coach-detail">${detail}</div>` : ""}
      ${progress !== undefined ? `<div class="coach-bar"><span style="width:${Math.round(progress * 100)}%"></span></div>` : ""}
      <button class="coach-skip">Atla</button>`;
    (coach.querySelector(".coach-skip") as HTMLButtonElement).onclick = () => (skipped = true);
  };
  const check = () => {
    if (skipped) throw new Skipped();
  };
  const hand = () => deps.getViews().find((v) => v.landmarks.length > 0) ?? null;

  /** Records `pick(view)` for `ms`, updating a progress bar. */
  const record = async (title: string, detail: string, ms: number, pick: (v: HandView) => number) => {
    const out: number[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      check();
      const v = hand();
      if (v) out.push(pick(v));
      say(title, detail, (performance.now() - t0) / ms);
      await sleep(50);
    }
    return out;
  };
  const waitForHand = async (title: string) => {
    const t0 = performance.now();
    while (!hand()) {
      check();
      say(title, "Elinizi kameraya gösterin.");
      if (performance.now() - t0 > 20000) throw new Skipped();
      await sleep(100);
    }
  };

  try {
    // 1) Camera health
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 36;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    let mean = 0, contrast = 0;
    for (let i = 0; i < 8; i++) {
      check();
      g.drawImage(deps.video, 0, 0, c.width, c.height);
      const l = frameLuma(g.getImageData(0, 0, c.width, c.height).data);
      mean += l.mean / 8;
      contrast += l.contrast / 8;
      say("Kamera kontrol ediliyor…", "", (i + 1) / 8);
      await sleep(80);
    }
    const advice = lightingAdvice(mean, contrast);
    say(advice ? "Işık uyarısı" : "Kamera iyi görünüyor", advice ?? "Kısa bir ayar yapalım (20 saniye).");
    await sleep(advice ? 3500 : 1500);

    // 2) Reach
    await waitForHand("Elinizi kameraya gösterin");
    say("Elinizi rahatça ulaşabildiğiniz en YÜKSEK noktaya götürün", "Hazırlanın…");
    await sleep(1500);
    const high = await record("En yüksek noktada tutun", "İşaret parmağınızın ucu ölçülüyor.", 1500, (v) => v.tip.y);
    say("Şimdi elinizi rahatça ulaşabildiğiniz en ALÇAK noktaya götürün", "Hazırlanın…");
    await sleep(1500);
    const low = await record("En alçak noktada tutun", "", 1500, (v) => v.tip.y);

    // 3) Pinch
    say("Elinizi açık ve rahat tutun", "Hazırlanın…");
    await sleep(1200);
    const open = await record("Elinizi açık tutun", "", 1200, (v) => v.pinch);
    say("Başparmak ve işaret parmağınızı birleştirin (pinch)", "Hazırlanın…");
    await sleep(1200);
    const closed = await record("Pinch'i tutun", "", 1200, (v) => v.pinch);

    const reach = computeReach(high, low);
    const pinch = computePinchThresholds(closed, open);
    const cal: Calibration = {
      version: 1,
      top: reach?.top ?? 0.12,
      bottom: reach?.bottom ?? 0.88,
      pinchOn: pinch?.pinchOn ?? 0.25,
      pinchOff: pinch?.pinchOff ?? 0.4,
      createdAt: new Date().toISOString(),
    };
    const notes: string[] = [];
    if (!reach) notes.push("Yükseklik ölçülemedi, varsayılan alan kullanılıyor.");
    if (!pinch) notes.push("Pinch ölçülemedi, varsayılan eşik kullanılıyor.");
    say("Hazırsınız! Pinch yapıp elinizi yukarı-aşağı gezdirin.", notes.join(" "));
    await sleep(2200);
    return cal;
  } catch (err) {
    if (err instanceof Skipped) return null;
    throw err;
  } finally {
    coach.hidden = true;
    coach.innerHTML = "";
  }
}
