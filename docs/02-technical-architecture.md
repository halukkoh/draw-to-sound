# 02 — Technical Architecture Document

**Sürüm:** v0.1 taslak

## 1. Teknoloji karşılaştırması ve seçim

### 1.1 El takibi

| Teknoloji | Ne sağlar | Artı | Eksi | Karar |
|---|---|---|---|---|
| **MediaPipe Hand Landmarker** (`@mediapipe/tasks-vision`) | 21 landmark/el, 2+ el, sol/sağ el, normalize 2D+göreli z, metre cinsinden world landmarks | Hızlı (≈12–17 ms, Pixel 6), video modunda takip ile palm detection her karede çalışmaz, GPU delegate, Apache-2.0 | Derinlik (z) göreli ve gürültülü; düşük ışıkta zayıf | **Ana çözüm** |
| MediaPipe Gesture Recognizer | Landmarker + 7 hazır jest sınıfı | Ayrık komutlar için hazır | Pipeline ≈17–21 ms ek; sınıflar müzik için kaba | **Yardımcı** (mod komutları), ayrı çalıştırmak yerine kendi sınıflandırıcımız tercih |
| TensorFlow.js `hand-pose-detection` | Aynı MediaPipe Hands modelinin TF.js sarmalayıcısı | Esnek | Daha eski, Tasks API'den yavaş/eşit, ek bağımlılık | Kullanılmayacak |
| WebRTC (`getUserMedia`) | Kamera akışı | Standart | — | **Zorunlu altyapı** (yalnızca yerel kamera; ağ yok) |
| WebGL2 / WebGPU | GPU çıkarımı ve görsel render | MediaPipe GPU delegate WebGL kullanır | WebGPU desteği tarayıcıya göre değişir | Render WebGL2; WebGPU ileride |

Kaynaklar: [Hand Landmarker Web](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker/web_js), [Hand Landmarker genel](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker/index), [Gesture Recognizer](https://developers.google.com/edge/mediapipe/solutions/vision/gesture_recognizer).

Model: `hand_landmarker.task` (float16, giriş 192×192 palm / 224×224 landmark). Uygulama ile birlikte kendi CDN'imizden sunulur.

### 1.2 Ses

| Teknoloji | Rol | Karar |
|---|---|---|
| Web Audio API | Temel grafik, çıkış, `OfflineAudioContext` render | Zorunlu |
| **AudioWorklet** | Ses iş parçacığında özel DSP | **Çekirdek** |
| **WebAssembly** (Rust veya C++/Emscripten) | Sampler, synth, efekt DSP'si; deterministik, GC'siz | **Çekirdek** |
| Tone.js (MIT) | Hazır sampler/synth/transport | **Yalnızca Faz 1 prototip**; ana iş parçacığında lookAhead tabanlı zamanlama gecikme ekler |
| smplr (MIT) | Hafif sampler, SFZ/SoundFont yükleme | Faz 1 piyano için alternatif |
| Faust (DSP dili → WASM) | Efekt ve synth prototipleme | Opsiyonel: reverb/filtre algoritmaları için |
| Web MIDI API | Harici MIDI çıkışı/girişi (DAW'ı kontrol etme) | Faz 4 |
| neural-amp-modeler-wasm (MIT, TONE3000) | Gitar amfi modelleme | Faz 2 (gitarlar) |

### 1.3 Frontend

- **TypeScript + React** (UI panelleri), **Zustand** (durum), **Vite** (build).
- **Three.js** (WebGL2) tam ekran sahne: kamera dokusu, el iskeleti, iz çizgileri (GPU ribbon + bloom).
- **PWA**: Service Worker ile uygulama ve enstrüman paketlerinin önbelleği.
- Sunucu tarafı yalnızca statik dosya + CDN (+ ileride hesap/proje senkronu).

## 2. Süreç ve iş parçacığı mimarisi

```
[Kamera] --getUserMedia--> MediaStreamTrack
     │  (Chrome: MediaStreamTrackProcessor → VideoFrame, transfer)
     ▼
┌─────────── Vision Worker ───────────┐
│ HandLandmarker.detectForVideo()     │
│ OneEuro filtre (landmark başına)    │
│ FeatureExtractor (hız, ivme, açıklık│
│   pinch, dönüş, eğrilik, iki el)    │
│ GestureStateMachine (el başına)     │
│ Mapper (aktif enstrüman profili)    │
└──────┬───────────────────┬──────────┘
       │ SAB ring buffer    │ postMessage (görsel durum, 30–60 Hz)
       ▼                    ▼
┌ AudioWorklet (WASM) ┐  ┌ Ana thread ───────────────┐
│ ControlQueue okuma  │  │ Three.js render (rAF)      │
│ VoiceManager        │  │ UI / Store / Kayıt paneli  │
│ Instruments, FX     │  │ Proje kaydetme (IndexedDB) │
│ Transport, Looper   │  └────────────────────────────┘
└─────────────────────┘
```

**Neden worker?** Ana thread'de React render'ı veya GC duraklaması çıkarımı geciktirmemeli. MediaPipe'in worker içinde GPU delegate ile OffscreenCanvas kullanımı **Faz 1 teknik spike'ında doğrulanacak**; çalışmazsa çıkarım ana thread'de, UI işi minimumda tutularak yapılır.

**Kontrol akışı (kilitsiz):** Vision Worker → AudioWorklet arasında `SharedArrayBuffer` üzerinde tek-üretici/tek-tüketici halka tamponu. Her mesaj 32 bayt: `{type, handId, voiceId, param, value, timestampFrame}`. AudioWorklet her 128 örneklik blokta kuyruğu boşaltır, parametreleri blok içinde doğrusal rampa ile uygular (zipper noise yok). SAB için sayfa **cross-origin isolated** olmalı (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`).

**Saat senkronu:** Ses saati (`AudioContext.currentTime`, örnek sayacı) tek doğruluk kaynağıdır. Vision olayları kamera kare zaman damgası ile gelir; kayıt sırasında olay zamanı = ses saatine çevrilmiş kare zamanı − kalibre edilmiş gecikme.

## 3. Bilgisayarlı görü katmanı

1. **Yakalama:** 1280×720 tercih, 60 fps varsa iste (`frameRate: {ideal: 60}`). Çıkarım için 640 px genişliğe ölçek yeterli; görsel için tam çözünürlük.
2. **Çıkarım:** `runningMode: "VIDEO"`, `numHands: 2`, güven eşikleri 0.5 → kalibrasyonla 0.4–0.7 arası ayarlanabilir.
3. **Ayna:** Görüntü kullanıcıya aynalanmış gösterilir; handedness etiketi buna göre düzeltilir (MediaPipe aynalanmamış girişi varsayar).
4. **Filtre:** Her landmark ekseni için One Euro filtre (normalize koordinatlarda min_cutoff ≈ 1.0 Hz, beta ≈ 3 başlangıç; kalibrasyonda ince ayar. Makaledeki beta ≈ 0.007 piksel birimleri içindir). Yavaş harekette jitter yok, hızlı harekette gecikme düşük.
5. **Özellikler (FeatureExtractor):** el ölçeği (bilek→orta parmak MCP mesafesi; tüm mesafeler buna normalize edilir, kameraya uzaklıktan bağımsız), işaret ucu konumu, hız/ivme (filtrelenmiş türev), pinch mesafesi, el açıklığı (parmak uçlarının avuç merkezine ortalama uzaklığı), el dönüşü (avuç normali ve bilek→orta MCP açısı, world landmarks'tan), eğrilik/dairesellik (son 500 ms yol üzerinde), iki el mesafesi ve açısı.
6. **Kalite:** el başına güven, kare süresi, parlaklık histogramı; eşik altında "takip zayıf" durumu.
7. **Tahmin:** Sabit hız modeliyle `t + gecikme_tahmini` anına ekstrapolasyon (maks. 40 ms, hızla sınırlı).

Ayrıntılı jest mantığı: **03**.

## 4. Ses motoru katmanı (özet)

Ayrıntı: **06**. WASM çekirdeği şu modülleri içerir: `VoiceManager`, `SamplerVoice` (çok katmanlı, crossfade, RR, release örnekleri), `SynthVoice` (analog VA, 4-op FM, noise), `FXChain` (enstrüman başına + 2 send + master), `Transport` (BPM, ölçü, swing), `Looper` (olay oynatıcı).

## 5. Veri mimarisi

### 5.1 Proje modeli (JSON, sürümlü şema)

```ts
Project {
  id, schemaVersion, name, createdAt,
  bpm, timeSignature: [4,4], swing: 0..1,
  key: "C", scale: "minorPentatonic", loopBars: 4,
  tracks: Track[], masterFx: FxSlot[]
}
Track {
  id, name, instrumentId, mappingProfileId,
  volume, pan, mute, solo, armed,
  fx: FxSlot[], clips: Clip[]
}
Clip {
  id, startBar, lengthBars, loop: true,
  notes: NoteEvent[], controls: ControlCurve[], strokes?: Stroke[]
}
NoteEvent { tBeats, durBeats, pitch (MIDI), velocity 0..127,
            articulation, rawTimeMs }            // ham zaman: quantize geri alınabilir
ControlCurve { param: "expression"|"pitchBend"|"cutoff"|..., points: [tBeats, value][] }
Stroke { points: [x,y,tMs][], color, instrumentId }  // DRAW modu görsel partisyon
```

Olay tabanlı kayıt: 4 ölçülük bir loop tipik olarak < 50 KB.

### 5.2 Depolama

- **IndexedDB**: projeler, ayarlar, kalibrasyon profilleri.
- **Cache API / Service Worker**: enstrüman paketleri (sürüm hash'li dosya adları).
- **OPFS** (Origin Private File System): kullanıcı örnekleri ve render edilmiş stem'ler.

### 5.3 Enstrüman paketleri

Her enstrüman bir `instrument.json` manifest (05 şeması) + Opus/WAV örnek dosyaları. Yükleme önceliği: (1) orta velocity katmanı tüm aralıkta → çalınabilir, (2) diğer katmanlar arka planda, (3) RR ve release örnekleri.

## 6. Dağıtım ve güvenlik

- Statik site + CDN; COOP/COEP başlıkları zorunlu.
- Kamera görüntüsü hiçbir zaman sunucuya gönderilmez (gizlilik bildirimi).
- Telemetri yalnızca anonim performans metrikleri (fps, gecikme ölçümü), kullanıcı onayıyla.

## 7. Teknik riskler ve spike'lar (Faz 1 başı)

| Spike | Soru | Süre |
|---|---|---|
| S1 | MediaPipe GPU delegate worker içinde çalışıyor mu, kaç ms? | 2 gün |
| S2 | SAB halka tamponu + AudioWorklet uçtan uca gecikme ölçümü | 2 gün |
| S3 | Hareket→ses toplam gecikme ölçüm düzeneği (240 fps telefon kamerası) | 1 gün |
| S4 | Salamander piyano: Opus kalite/boyut, bellek ölçümü | 2 gün |
| S5 | Rust→WASM sampler prototipi vs Tone.Sampler CPU karşılaştırması | 3 gün |
