# 00 — Video Analizi, Teknik Fizibilite ve Önerilen Mimari

**Proje:** Draw to Sound · **Durum:** v0.2 — 9 Aralık 2026 kararlarıyla güncellendi · **Tarih:** 9 Aralık 2026

Bu doküman ilk görevin cevabıdır: referans videonun analizi, fizibilite kararı ve önerilen mimari. 01–09 dokümanları bunun üzerine kuruludur.

---

## 1. Referans video analizi

Kaynak: `ScreenRecording_12-08-2026 21-56-19_1.MP4` (50 sn, dikey ekran kaydı; Instagram'da *stereo.drift* hesabının "made an instrument that turns hand drawn scribbles into …" başlıklı videosu). Video 2 saniyede bir kare çıkarılarak ve yakın kırpımlarla incelendi. Örnek kareler: `referans-kareler.png`.

### 1.1 Gözlenenler (kesin)

| # | Gözlem | Not |
|---|---|---|
| 1 | Sistem **zaten kamera tabanlı el takibi** kullanıyor; kullanıcı webcam önünde havada çiziyor. | Parmak ucunda küçük kare imleçler (landmark göstergesi) var. |
| 2 | Çizilen her çizgi kalıcı bir **3D "krom/neon tüp"** olarak ekranda kalıyor. Her enstrüman ayrı renkte (mavi, pembe, altın, kırmızı). | Görsel dil: parlak, hacimli, malzemeli çizgiler. |
| 3 | Ekranda soldan sağa sürekli tarayan **dikey beyaz bir oynatma çizgisi (playhead)** var. Playhead bir çizgiyi kestiği anda kesişim noktası parlıyor ve nota çalıyor. | Ses kaydındaki enerji tepeleri ≈4,7 sn aralıkla tekrarlıyor → sabit uzunlukta bir döngü (loop). |
| 4 | Sol kenarda dikey bir **nota cetveli** var (C4…A5 gibi etiketler, ince yatay ızgara). | **Y ekseni = perde (pitch)**, **X ekseni = zaman (döngü içi konum)**. |
| 5 | **Radyal (pasta) enstrüman menüsü**: PIANO, SAW, BELL, MARIMBA, BASS, STRINGS. Alt yazı: "MOVE HAND TO CHOOSE · PINCH TO SELECT". | Seçim = elin yönü, onay = başparmak-işaret **pinch**. |
| 6 | Parmak ucunda dolan **halka (dwell/progress ring)** görülüyor; iki parmak (işaret+orta) uzatılmışken beliriyor. | Muhtemelen "çizim moduna gir/çıkışı onayla" için bekleme göstergesi. |
| 7 | Çizgiler katmanlanıyor: önce mavi döngü, sonra pembe, sonra altın, sonra alt bölgede kırmızı "bass" dalgaları. | Basit bir **çok katmanlı loop** mantığı. |

### 1.2 Belirsiz gözlemler

- Sağ üst kenarda açık avuçla yapılan harekette turuncu küçük objeler beliriyor. Perküsyon "damlaları", silme veya efekt nesnesi olabilir; videodan kesin anlaşılmıyor.
- Pinch mi yoksa iki parmak mı "kalem indirme" hareketi, tam net değil. İki hareket de görünüyor.

### 1.3 Referansın ürün açısından değerlendirmesi

Referans bir **"çiz → sonra çal" grafik sekanser**. Kullanıcının hareketi ses üretmiyor; çizilen şekil, playhead gelince çalıyor. Bu çok etkileyici ve öğrenmesi kolay bir model, ancak brief'teki ana hedefle çelişiyor:

> "Ses, hareketle eş zamanlı olarak üretilmeli. Kullanıcı hareketini tamamladıktan sonra sesin başlamasını beklememeli."

**Önerim:** Referanstaki modeli atmıyoruz, **iki modlu** bir enstrüman kuruyoruz:

1. **PLAY modu (canlı enstrüman):** El hareketi anında ses üretir (theremin / hava enstrümanı mantığı). Brief'in çekirdeği budur.
2. **DRAW modu (referanstaki grafik partisyon):** Çizerken parmağın altındaki nota **anında duyulur** (canlı önizleme), çizgi bittiğinde döngüye partisyon olarak yerleşir ve playhead ile tekrar çalar.

İki mod da aynı **loop/multitrack** sistemine yazar. Böylece referanstaki "görsel olarak çizilmiş müzik" büyüsü korunur, ama asıl deneyim gerçek zamanlı bir enstrüman olur.

Brief'teki bir öneriyi burada düzeltiyorum: **"Elin yatay konumu = zaman"** eşlemesi yalnızca DRAW modunda anlamlı. PLAY modunda zaman zaten gerçek zamandır; yatay eksen orada tını, stereo konum veya artikülasyon gibi başka bir parametreye bağlanmalı (bkz. 03).

---

## 2. Teknik fizibilite

### 2.1 Karar

**Yapılabilir.** Normal bir laptop kamerası ve güncel bir masaüstü tarayıcıyla (önce Chrome/Edge) gerçek zamanlı, iki elli, müzikal olarak kullanılabilir bir enstrüman mümkün. Sınır, makine öğrenmesi değil **uçtan uca gecikme ve takip kararlılığı**; tasarım bunun etrafında kurulmalı.

### 2.2 Gecikme bütçesi (hareket → ses)

| Aşama | Tipik değer | Kaynak / not |
|---|---|---|
| Kamera pozlama + yakalama + tarayıcıya teslim | 33–70 ms (30 fps'de 1–2 kare) | Tahmin; cihaza göre ölçülecek (09) |
| El landmark çıkarımı (MediaPipe Hand Landmarker Full) | ≈12 ms GPU / ≈17 ms CPU (Pixel 6) | [Google benchmark](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker/index) |
| Filtre + gesture motoru | <2 ms | Kendi kodumuz |
| Ses motoruna iletim (SharedArrayBuffer) | <3 ms (bir render quantum = 128 örnek ≈ 2,7 ms) | Web Audio spesifikasyonu |
| Ses çıkışı (AudioContext `latencyHint: "interactive"`) | ≈10–30 ms (işletim sistemine göre) | Tahmin; `baseLatency` + `outputLatency` ile ölçülecek ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/baseLatency), [web.dev](https://web.dev/articles/audio-output-latency)) |
| **Toplam** | **≈60–110 ms** | Hedef: p95 ≤ 80 ms (referans laptop, kablolu kulaklık) |

Bir piyano klavyesinde bu değer ~5–10 ms'dir. Bu yüzden:

- **Hareket tahmini (prediction):** Filtrelenmiş hız ile ~1 kare ileriye ekstrapolasyon, algılanan gecikmeyi 20–30 ms düşürür.
- **Vurmalı tetikleme** (davul) hareketin "dönüş noktası"nda değil, **ivme tepesinde** (vuruş yaklaşırken) tetiklenir.
- **Sürekli parametreler** (pitch kayması, filtre, ifade) gecikmeye çok daha toleranslıdır; enstrüman tasarımı bunları öne çıkarır.
- **Quantize** açıkken (07) loop'a kayıtta gecikme tamamen maskelenir; ayrıca kalibrasyonla ölçülen ofset kayıtta otomatik telafi edilir.
- 60 fps destekleyen kameralarda yakalama gecikmesi yarıya iner; uygulama bunu otomatik ister.
- **Bluetooth kulaklık** 150 ms+ ekler; uygulama algılar ve uyarır.

### 2.3 Riskler ve önlemler

| Risk | Etki | Önlem |
|---|---|---|
| Düşük ışık / arka ışık | Takip kopar, jitter artar | Açılışta ışık ve kontrast testi, canlı "takip kalitesi" göstergesi |
| El kadrajdan çıkar / kapanma | Takılı kalan nota, rastgele nota patlaması | 150–300 ms tolerans, ardından doğal release; geri gelince "yeniden kurma" hareketi |
| İstemsiz nota (Midas touch) | Müzikal olarak kullanılamaz | Açık "kalem indir" hareketi (pinch), histerezis, minimum nota süresi |
| Örnek dosyası boyutu / RAM | Yavaş açılış, mobilde çökme | Kademeli yükleme, Opus sıkıştırma, Int16 bellek, enstrüman başına RAM bütçesi |
| Lisans | Ticari dağıtım engeli | Faz 1–2'de yalnızca CC0 / CC-BY / kısıtsız kaynaklar; ticari kütüphaneler sadece referans (04) |
| Safari / mobil | AudioWorklet ve SharedArrayBuffer kısıtları | Önce Chrome/Edge masaüstü; Safari ve tablet Faz 4 |

---

## 3. Önerilen mimari (özet)

Ayrıntı: **02 — Technical Architecture**.

```
┌──────────────── Ana iş parçacığı (UI) ────────────────┐
│ React + TypeScript · WebGL2 sahne (Three.js)          │
│ kamera dokusu · el iskeleti · iz/çizgi · loop paneli  │
└──────▲───────────────────────────────▲───────────────┘
       │ çizim için durum (rAF)        │ komutlar
┌──────┴──────── Vision Worker ─────────┴───────────────┐
│ getUserMedia → VideoFrame → MediaPipe Hand Landmarker │
│ (GPU delegate) → One Euro filtre → özellik çıkarımı   │
│ → Gesture State Machine → kontrol olayları            │
└──────────────────────┬────────────────────────────────┘
                       │ SharedArrayBuffer halka tamponu (kilitsiz)
┌──────────────────────▼──── AudioWorklet (ses iş parçacığı) ─┐
│ WASM DSP çekirdeği (Rust veya C++):                         │
│ sampler · synth (analog/FM/noise) · efektler · mikser        │
│ örnek-hassasiyetli transport/saat · loop oynatıcı            │
└─────────────────────────────────────────────────────────────┘
```

Temel kararlar:

1. **Platform: Web (PWA), Chrome/Edge masaüstü öncelikli.** Kurulum gerektirmez, kamera ve ses API'leri yeterli. İleride Tauri/Electron masaüstü sürümü aynı kodla mümkün.
2. **El takibi: MediaPipe Hand Landmarker** (`@mediapipe/tasks-vision`, Apache-2.0). 21 landmark, 2 el, sağ/sol el bilgisi, metre cinsinden 3D "world landmarks", video modunda kareler arası takip. TensorFlow.js `hand-pose-detection` aynı MediaPipe Hands modelinin eski sarmalayıcısıdır; ek fayda getirmez.
3. **Gesture tanıma: kendi kural tabanlı durum makinemiz** (pinch, açıklık, dönüş, hız, ivme). MediaPipe Gesture Recognizer'ın 7 hazır jesti (Closed_Fist, Open_Palm, Pointing_Up, Thumb_Up/Down, Victory, ILoveYou) yalnızca **mod değiştirme** gibi ayrık komutlar için yardımcı olarak kullanılır; müzikal tetikleme için çok yavaş ve kaba. Gelecekte kullanıcıya özel jest öğrenme (k-NN, landmark özellikleri) eklenebilir.
4. **Ses motoru: AudioWorklet + WebAssembly DSP çekirdeği.** Tone.js (MIT) Faz 1 prototipinde hız için kullanılır, ancak ana iş parçacığında zamanlama yaptığı için nihai motor değildir (06).
5. **Kontrol verisi akışı: SharedArrayBuffer halka tamponu** (sayfa cross-origin isolated olmalı: COOP/COEP başlıkları). postMessage yedek yol.
6. **Loop'lar ses değil olay verisi olarak kaydedilir** (nota + sürekli kontrol eğrileri). Sonradan quantize, enstrüman değiştirme, MIDI dışa aktarma ve düşük bellek kullanımı bu sayede mümkün. Ses dosyası dışa aktarma deterministik render ile yapılır.
7. **Ses kaynakları hibrit (kayıt bütçesi yok):** piyano ve davul için ücretsiz lisanslı çok katmanlı örnekler, yaylı/nefesli için ücretsiz örnek + dinamik crossfade, gitarlar ve Electric Piano için fiziksel modelleme (+ NAM amfi), elektronik kategori için gerçek zamanlı sentez, deneysel perküsyon için AI (Stable Audio 3.0) (04, 05).

---

## 4. Brief'e eklediğim ve düzelttiğim noktalar

| Konu | Brief | Öneri ve gerekçe |
|---|---|---|
| Etkileşim modu | Tek deneyim | **PLAY + DRAW** iki mod; referansın gücü korunur, gerçek zamanlılık sağlanır |
| Nota tetikleme | İşaret parmağıyla çizim | **Pinch = kalem indir/nota başlat**. Yalnızca işaret parmağı kullanılırsa sistem ne zaman çalmak istediğini bilemez |
| Yatay konum | Zaman | Yalnızca DRAW modunda zaman; PLAY modunda tını/pan |
| Piyanoda dikey hareket | Pitch | Piyano glide yapamaz → dikey konum **ölçek basamaklarına kilitli** "nota şeritleri"; şerit sınırında histerezis |
| Yaylılar | Hız = bow karakteri | Ses **yalnızca el hareket ederken** sürer ("hava yayı"); hız = yay basıncı/dinamik. Doğal ve ifadeli |
| Davul | İvme + yön | Yön → bileşen (aşağı vuruş snare, yana hi-hat...), ivme tepesi → velocity; tahminli tetikleme |
| Gesture Recognizer | Ana tanıyıcı | Yalnızca mod komutları; müzikal kontrol kendi düşük gecikmeli motorumuzda |
| AI ses | Suno ile üretim | Suno enstrüman örneği üretemez ve koşulları uygulama içi dağıtıma risk taşır (04 §7.1). AI, deneysel perküsyon/doku için **Stable Audio 3.0** ile çevrimdışı üretilir; Suno pazarlama içeriğinde |
| Kayıt | Loop kaydı | Olay tabanlı kayıt + kalibrasyonla ölçülen gecikmenin otomatik telafisi |
| Eksik | — | Kamera/ışık sağlık kontrolü, solak modu, takip kalitesi göstergesi, oturum geri alma (undo), erişilebilirlik (oturarak kullanım) |

---

## 5. Alınan kararlar (9 Aralık 2026)

1. **DRAW modu referanstaki gibi** çizimden partisyon çıkarır (X = döngü içi zaman, Y = perde, playhead ile çalma). **PLAY modu** (hareket anında ses) da onaylandı: ürün DRAW + PLAY iki modlu.
2. **Önce web** (Chrome/Edge masaüstü), mobil/tablet son fazda.
3. **Kayıt bütçesi yok.** Ses planı ücretsiz lisanslı örnekler + sentez/fiziksel modelleme + AI (Stable Audio 3.0; Suno sınırlı) olarak yeniden kuruldu (04). Sonuç: piyano, davul ve elektronik sesler profesyonel seviyede kalır; yaylı, nefesli ve akustik gitarda kalite tavanı ticari kütüphanelerin altındadır.

Sonraki adım: 2 haftalık teknik spike'lar (08 Faz 0), ardından Faz 1.

## Kaynaklar

- MediaPipe Hand Landmarker (Web): https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker/web_js
- MediaPipe Hand Landmarker genel bakış ve benchmark: https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker/index
- MediaPipe Gesture Recognizer: https://developers.google.com/edge/mediapipe/solutions/vision/gesture_recognizer
- AudioContext.baseLatency: https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/baseLatency
- outputLatency (web.dev): https://web.dev/articles/audio-output-latency
- One Euro Filter (Casiez vd., CHI 2012): https://gery.casiez.net/1euro/
- Tone.js: https://github.com/Tonejs/Tone.js
