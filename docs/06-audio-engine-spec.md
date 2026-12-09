# 06 — Audio Engine Specification

**Sürüm:** v0.1 taslak

## 1. Hedefler

| Metrik | Hedef |
|---|---|
| Kontrol olayından ses çıkışına (motor içi) | ≤ 1 render quantum (128 örnek ≈ 2,7 ms @48 kHz) + çıkış gecikmesi |
| Çıkış gecikmesi (`baseLatency + outputLatency`) | macOS ≤ 15 ms, Windows ≤ 30 ms (ölçülecek) |
| Dropout | 0 (10 dk, 6 track, orta seviye laptop) |
| CPU (ses thread'i) | ≤ %40 render bütçesi (6 track + efektler) |
| Polifoni | toplam ≥ 96 ses, enstrüman başına 05'teki değerler |

## 2. Teknoloji yığını ve gerekçe

- **AudioWorklet:** Tüm DSP ses iş parçacığında çalışır; ana thread'deki UI/GC duraklamaları sesi etkilemez.
- **WebAssembly DSP çekirdeği (öneri: Rust; alternatif C++/Emscripten):** GC yok, deterministik, SIMD. Aynı çekirdek `OfflineAudioContext` içinde export render'ı için de kullanılır → canlı ve export birebir aynı ses.
- **Tone.js yalnızca Faz 1'de:** Hızlı prototip için `Tone.Sampler` + efektler. Tone.js zamanlamayı ana thread'de `lookAhead` ile yapar; canlı jest tetiklemede bu ek gecikme yaratır. Faz 2'de WASM çekirdeğe geçiş.
- **Faust** (opsiyonel): Reverb ve filtre algoritmalarını hızlı prototipleyip WASM'a derlemek için.

Kaynak: [Tone.js](https://github.com/Tonejs/Tone.js), [MDN baseLatency](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/baseLatency), [web.dev outputLatency](https://web.dev/articles/audio-output-latency), [Emscripten Wasm Audio Worklets](https://emscripten.org/docs/api_reference/wasm_audio_worklets.html).

## 3. AudioContext yapılandırması

```ts
new AudioContext({ latencyHint: "interactive", sampleRate: 48000 })
```
- Açılışta `baseLatency` ve `outputLatency` okunur, gecikme göstergesinde gösterilir; Bluetooth çıkışı (yüksek `outputLatency`) algılanırsa uyarı.
- Ses başlatma kullanıcı jestine bağlı (tarayıcı autoplay politikası) → kamera izni ekranındaki "Başla" düğmesi.

## 4. Motor içi mimari

```
ControlQueue (SAB) ─▶ EventRouter ─▶ Track[n]
                                       ├─ Instrument (VoiceManager → Voice[])
                                       ├─ Insert FX chain (maks. 4)
                                       ├─ Volume / Pan / Mute / Solo
                                       └─ Sends (A: Reverb, B: Delay)
Transport (saat, BPM, ölçü, swing) ─▶ Looper (Clip olaylarını zamanlar) ─▶ Track[n]
Master bus: EQ → Glue compressor → Limiter (true-peak −1 dBTP) → çıkış + kayıt tap'i
```

### 4.1 Voice yönetimi
- Ses havuzu önceden ayrılır (çalışma anında bellek tahsisi yok).
- **Voice stealing:** önce release aşamasındaki en sessiz ses, sonra en eski ses; çalınan ses 5 ms fade ile kapanır (tık yok).
- Monofonik enstrümanlarda legato: yeni nota önceki sürerken gelirse legato geçişi (örnek varsa) veya 30–80 ms crossfade + pitch glide.
- Aynı notanın yeniden tetiklenmesinde (piyano) önceki ses kısa release ile devam eder (gerçek piyano davranışı).

### 4.2 SamplerVoice
- Zone seçimi: nota + velocity (veya dinamik CC) + RR sayacı (aynı nota tekrarında tekrar etmeyen rastgele).
- **Dinamik crossfade** (yaylı/nefesli): 3 katman eş zamanlı çalar, sürekli `expression` değeriyle eşit-güç crossfade.
- Interpolasyon: kübik Hermite (std), 4–8 nokta sinc (HQ / export).
- Pitch shift: ±kaç yarım ton gerekiyorsa oynatma hızı; bend ve vibrato için sürekli oran modülasyonu.
- Döngü (loop) noktaları arası kesintisiz oynatma; release'te döngüden çıkış + release envelope.
- Release örnekleri (piyano damper, yay kalkışı) note-off'ta tetiklenir; seviyesi tutulan süreye göre azaltılır.
- Örnek verisi Int16 olarak WASM belleğinde; Opus decode ana thread dışında (Worker / `decodeAudioData`).

### 4.3 Synth sesleri
- Band-limited osilatörler (PolyBLEP / wavetable mipmap), aliasing yok.
- Ladder filtre: sıfır gecikmeli geri besleme (ZDF/TPT) topolojisi, modülasyonda kararlı.
- FM: 4 operatör, faz modülasyonu, 2× oversampling (yüksek index'te aliasing azaltma).
- Noise: white (xorshift), pink (Voss-McCartney veya Paul Kellet filtresi), brown (entegre), velvet.
- Tüm sürekli parametreler blok içi **doğrusal/üstel rampa** ile yumuşatılır (zipper noise yok).

### 4.4 Gitar zinciri (fiziksel model + amfi)

Kayıt bütçesi olmadığı için gitarlar örneksiz, tamamen modelleme ile üretilir. Akustik gitarda NAM yerine gövde IR konvolüsyonu kullanılır.

### 4.5 Electric Piano tine modeli

Çekiç darbesi (velocity ile sertleşen) → tine ve tonebar için 3–5 modlu modal rezonatör → elektromanyetik pikap doğrusalsızlığı (velocity arttıkça "bark") → amfi saturasyonu → stereo tremolo.
`Karplus-Strong tel modeli ×6 tel` (pick konumu, sönüm, bend) → pikap/gövde filtresi → **NAM amp modeli (WASM)** → kabin IR (konvolüsyon, partitioned FFT) → efektler. NAM modelleri CPU'ya göre seçilir (hafif "nano/feather" mimarileri tercih).

## 5. Efektler

| Efekt | Uygulama | Not |
|---|---|---|
| Reverb | Algoritmik (FDN 8 hat) + opsiyonel konvolüsyon (kısa IR) | Send A; "hall/plate/room/shimmer" |
| Delay | Tempo sync, ping-pong, filtreli geri besleme, tape modülasyonu | Send B |
| Chorus / Flanger / Phaser | Modülasyonlu gecikme hattı / all-pass zinciri | Insert |
| Distortion / Saturation | Waveshaper (tanh, asimetrik), 2–4× oversampling | Insert |
| Filter | SVF / ladder, jestle sürekli kontrol | Insert |
| EQ | 4 bant parametrik (RBJ biquad) | Insert + master |
| Compression | RMS/peak, sidechain opsiyonu (Faz 4) | Insert + master glue |
| Bitcrusher | Bit derinliği + örnek oranı azaltma | Insert |
| Pitch Shifter | Granüler (gerçek zamanlı, düşük gecikmeli), ±24 yarım ton | Insert |
| Granular Processing | 1–4 sn halka tampon, yoğunluk/boyut/dağılım jestle | Insert (deneysel) |
| Tape | Wow/flutter, saturasyon, yüksek frekans kaybı, hiss | Insert/master |

Her enstrümanın **varsayılan zinciri** 05'te; jestle kontrol edilebilir parametreler her efektte `gestureTargets` olarak işaretlenir.

## 6. Transport, loop ve senkronizasyon

- **Tek saat:** AudioWorklet içindeki örnek sayacı. BPM, ölçü (4/4, 3/4, 6/8), swing (8'lik/16'lık, %50–75).
- **Looper:** Her Clip olay listesi (05/02 veri modeli). Olaylar bir sonraki render bloğu için örnek-hassasiyetinde zamanlanır.
- **Kayıt:** Canlı olaylar (note on/off, kontrol eğrileri) ses saatine göre zaman damgalanır; kalibrasyondaki gecikme ofseti çıkarılır. Overdub: aynı clip'e katman ekleme. Loop sınırında uzun notalar bir sonraki tura taşınır.
- **Quantize:** (a) **Giriş quantize** (canlı, nota tetiklemesini bir sonraki ızgaraya erteleme – yalnızca isteğe bağlı, gecikme ekler), (b) **Kayıt sonrası quantize** (varsayılan; ızgara 1/4–1/32, triplet, güç %0–100, ham zaman saklandığı için geri alınabilir).
- **Metronom:** Ayrı çıkış, kayda dahil edilmez; count-in 1 ölçü.
- **Enstrümanlar arası senkron:** Tüm track'ler aynı saat ve aynı loop uzunluğu katlarında; farklı uzunluktaki clip'ler (ör. 2 ve 4 ölçü) poliritmik olarak hizalı döner.

## 7. Müzikal motor

- **Ölçek kilidi:** Pitch şeridi → ölçek derecesi → MIDI nota. Desteklenen: Major, Natural/Harmonic Minor, Major/Minor Pentatonic, Dorian, Mixolydian, Blues, Chromatic (Free).
- **Free note mode:** Kromatik + sürekli pitch (synth/trombon/yaylı için mikrotonal glide).
- **Akor/armoni:** Ölçek içi triad/7'li; "harmony" modunda çalınan notaya ölçekte 3'lü/6'lı ekleme.
- **Arpeggiator:** up/down/up-down/random/as-played, oran 1/4–1/32, tempo sync, gate; arp hızı jestle (`speed`).
- **Note density:** Arpeggiator ve davul "fill" yoğunluğu jestle (hız → yoğunluk).
- **Octave / Transpose:** Global ve track başına.

## 8. CPU ve RAM optimizasyonu

- Sessiz sesler anında kapatılır (envelope eşik altı → voice serbest).
- Track başına "freeze" (Faz 4): loop'u bir kez render edip ses olarak çalma.
- Kullanılmayan enstrümanlar 60 sn sonra bellekten atılır (proje kaydında tutulur).
- Düşük güç modu: interpolasyon kalitesi, reverb hat sayısı, polifoni sınırları düşürülür; kamera 30 fps'e iner.
- Performans izleme: worklet içinde blok render süresi ölçülür; bütçenin %70'i aşılırsa otomatik kalite düşürme.

## 9. Kayıt ve export render'ı

- **Canlı kayıt** olay tabanlıdır; ses dosyası export'u `OfflineAudioContext` + aynı WASM çekirdek ile deterministik render (gerçek zamandan hızlı).
- Stem export: her track ayrı render (efektler dahil/hariç seçeneği).
- Ayrıntı: 07 (UI) ve 01 FR-50; format detayları 08 roadmap Faz 4 iş paketinde.

| Çıktı | Yöntem |
|---|---|
| WAV 24-bit/48 kHz | Kendi WAV yazıcımız (RIFF, BWF tempo metadata) |
| MP3 | WASM LAME kodlayıcı (lisans: LGPL → dinamik yükleme ile ayrı modül) |
| MIDI (SMF Type 1) | Nota, velocity, süre, CC1/CC11/pitch bend, tempo ve ölçü olayları; track başına kanal (davul kanal 10, GM nota haritası) — `@tonejs/midi` (MIT) |
| Proje dosyası | `.dts` = ZIP(project.json + kullanıcı örnekleri) |
| Loop export | Seçili clip'i tam döngü uzunluğunda, sıfır geçişli uç noktalarla WAV |
