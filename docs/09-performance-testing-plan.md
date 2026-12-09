# 09 — Performance & Testing Plan

**Sürüm:** v0.1 taslak

## 1. Hedef metrikler

| Metrik | Hedef | Ölçüm |
|---|---|---|
| Hareket → ses gecikmesi | p50 ≤ 65 ms, p95 ≤ 80 ms (referans laptop, kablolu kulaklık) | §3 düzeneği |
| Çıkarım süresi | ≤ 20 ms/kare (orta laptop, GPU) | Uygulama içi telemetri |
| Görüntü kare hızı | ≥ 30 fps (hedef 60) | Telemetri |
| Takip sürekliliği | ≥ %98 kare (300+ lux, düz arka plan); ≥ %90 (100 lux) | Kayıtlı test videoları |
| Yanlış tetikleme | < 1 / 5 dk boşta; < %2 çalma sırasında | Senaryolu testler |
| Kaçırılan tetik | < %5 (hava davulu, 120 BPM 8'lik) | Metronomlu test |
| Ses dropout | 0 / 10 dk | Worklet blok süresi + kulak |
| RAM | ≤ 1,5 GB (6 enstrüman yüklü) | Chrome Task Manager / `performance.measureUserAgentSpecificMemory` |
| İlk ses | ≤ 5 sn (ilk ziyaret), ≤ 2 sn (önbellekli) | Lighthouse + özel zamanlayıcı |

## 2. Test matrisleri

### 2.1 Donanım

| Sınıf | Örnek cihazlar | Rol |
|---|---|---|
| Referans | MacBook Air M2/M3, 720p FaceTime kamera | Gecikme hedeflerinin ölçüldüğü cihaz |
| Orta Windows | Intel i5 / Ryzen 5, entegre GPU, 720p webcam | Ana kitle |
| Düşük | 4 yıllık i3 / 8 GB RAM | Düşük güç modu doğrulaması |
| Yüksek | Ayrık GPU masaüstü + 1080p60 USB webcam (ör. Logitech C920 sınıfı) | 60 fps yolu |
| Tablet (Faz 4) | iPad (M serisi), Android tablet | Araştırma |

### 2.2 Kameralar
Dahili 720p30 laptop kamerası · 1080p30 USB webcam · 1080p60 / 720p60 webcam · Telefonu webcam olarak kullanma (Continuity Camera vb.) · Düşük kaliteli 480p kamera.

### 2.3 Tarayıcılar
Chrome (son 2 sürüm) ve Edge: P0. Firefox ve Safari: Faz 4. Her sürümde AudioWorklet, SharedArrayBuffer (cross-origin isolation), `MediaStreamTrackProcessor` uygunluğu otomatik özellik testleriyle kontrol edilir.

### 2.4 Işık ve ortam

| Koşul | Ayrıntı |
|---|---|
| Aydınlık ofis | 300–500 lux, önden ışık |
| Loş oda | ~50–100 lux |
| Arka ışık | Kullanıcının arkasında pencere |
| Renkli/sahne ışığı | Mor/kırmızı LED, yanıp sönen ışık |
| Karmaşık arka plan | Kitaplık, hareket eden kişi, posterler (referans videodaki gibi) |
| Ten rengi ve el çeşitliliği | Farklı ten tonları, yüzük/eldiven, küçük/büyük el, çocuk eli |
| Kamera mesafesi | 0,5 m / 1 m / 2 m |
| Oturarak / ayakta | — |

Her koşul için 2 dk'lık standart jest senaryosu kaydedilir (ham video + landmark dökümü). Bu kayıtlar **regresyon test seti** olur: kod değiştiğinde aynı videolar üzerinde filtre/jest motoru otomatik çalıştırılır ve metrikler karşılaştırılır.

### 2.5 Ses çıkışı
Dahili hoparlör · kablolu kulaklık · USB ses kartı · Bluetooth kulaklık (uyarının tetiklendiği doğrulanır) · HDMI monitör hoparlörü.

## 3. Gecikme ölçüm prosedürü

**Yöntem A — Yüksek hızlı kamera (uçtan uca, altın standart):**
1. Telefon 240 fps modda hem kullanıcının elini hem de ekranı çeker; ses telefon mikrofonuyla kaydedilir.
2. Test jesti: keskin pinch (parmak uçlarının değdiği an görsel olarak net).
3. Kayıtta parmak teması karesi (t0) ile ses dalga formundaki atak (t1) arasındaki fark = hareket→ses gecikmesi. Görsel imlecin değişimi (t2) de ölçülür.
4. Her koşulda 30 ölçüm → p50/p95.
5. Telefonun ses-görüntü senkron ofseti bir alkış testiyle önceden kalibre edilir.

**Yöntem B — Bileşen telemetrisi (otomatik, her build'de):**
`kare zaman damgası → çıkarım bitişi → olay kuyruğa yazıldı → worklet okudu → (baseLatency+outputLatency)`. Her aşama loglanır, dashboard'a yazılır (geliştirme modunda).

**Yöntem C — Kullanıcı kalibrasyonu:** Metronoma pinch testi (03 §8) – kayıt telafisi için; ayrıca alan verisi (anonim, onaylı) toplanır.

## 4. Fonksiyonel test türleri

| Tür | Kapsam | Araç |
|---|---|---|
| Birim | Filtreler, feature extractor, durum makinesi, ölçek eşleme, quantize, MIDI yazıcı | Vitest |
| DSP birim | Osilatör aliasing, filtre tepkisi, sampler interpolasyon, envelope tıkları | Rust `cargo test` + referans WAV karşılaştırma (null test) |
| Jest regresyon | Kayıtlı landmark dizileri → beklenen olay dizisi | Özel test koşucusu |
| Entegrasyon | Kamera mock (video dosyası) → uygulama → ses çıkışı render | Playwright + sahte kamera (`--use-file-for-fake-video-capture`) |
| Ses render determinizmi | Aynı proje → aynı WAV (bit-exact) | OfflineAudioContext + hash |
| Export uyumu | WAV/MIDI dosyaları Ableton Live, Logic Pro, FL Studio, Reaper'da açılır; tempo, nota, velocity, süre korunur | Manuel kontrol listesi, her sürümde |
| Uzun süre (soak) | 60 dk sürekli çalma + kayıt; bellek sızıntısı yok | Otomatik |
| Kullanılabilirlik | 5–8 kişi/faz; 01'deki senaryolar; süre ve hata sayısı | Moderatörlü oturum |
| Dinleme | Kör A/B (bizim enstrüman vs referans DAW eklentisi), 5 müzisyen | 04/05 kriterleri |

## 5. Faz bazlı çıkış kriterleri

| Faz | Zorunlu test sonuçları |
|---|---|
| 0 | Gecikme ölçüm düzeneği çalışıyor; bileşen telemetrisi mevcut |
| 1 | p95 ≤ 100 ms; boşta yanlış tetik < 1/5 dk; 3 kamera × 2 ışık koşulunda çalışma |
| 2 | Tüm enstrümanlar 05 kabul kriterleri; dropout 0; RAM bütçesi |
| 3 | p95 ≤ 80 ms; kayıt zamanlama hatası ±15 ms; 10 dk saat kayması 0; iki el kimlik korunması %95 |
| 4 | DAW uyum listesi %100; donanım matrisinin tamamında hedefler veya düşük güç modunda kabul edilebilir |

## 6. Telemetri ve gizlilik

- Toplanan: fps, çıkarım süresi, gecikme bileşenleri, tarayıcı/OS sürümü, takip güveni ortalaması, hata kodları.
- Toplanmayan: kamera görüntüsü, landmark ham verisi, ses.
- Kullanıcı onayı ile ve kapatılabilir.
