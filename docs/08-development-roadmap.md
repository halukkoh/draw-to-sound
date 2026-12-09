# 08 — Development Roadmap

**Sürüm:** v0.2 (kararlarla güncellendi: DRAW modu referanstaki gibi, önce web, kayıt bütçesi yok) · Süreler 1 frontend/CV mühendisi + 1 audio/DSP mühendisi + 0,5 tasarımcı + 0,5 ses tasarımcısı varsayımıyla tahmindir.

## Genel zaman çizelgesi

| Faz | Süre (tahmin) | Çıktı |
|---|---|---|
| Faz 0 — Teknik spike'lar | 2 hafta | Gecikme ölçüm düzeneği, mimari kararların doğrulanması |
| Faz 1 — Core Prototype | 5 hafta | Tek el, Grand Piano, gerçek zamanlı ses, iz görseli |
| Faz 2 — Instrument Engine | 10 hafta | WASM motor, 19 enstrüman, mapping profilleri, artikülasyonlar |
| Faz 3 — Music Production | 8 hafta | BPM, loop, multitrack, iki el, quantize, efektler, kayıt, DRAW modu |
| Faz 4 — Professional | 8 hafta | Export, kullanıcı örnekleri, mapping editörü, generative görseller, optimizasyon, Safari |

Toplam ≈ 33 hafta. Kayıt oturumu yok; gitar ve Electric Piano modelleme (2.4, 2.7) ve AI ses üretimi (2.12) Faz 2 içinde.

## Faz 0 — Teknik spike'lar (2 hafta)

| İş paketi | Bağımlılık | Kabul kriteri |
|---|---|---|
| S1 MediaPipe worker + GPU delegate | — | Worker içinde çıkarım çalışıyor; kare başına süre raporlanıyor |
| S2 SAB halka tamponu → AudioWorklet | COOP/COEP sunucu ayarı | Olay→ses motor içi gecikme ≤ 3 ms |
| S3 Uçtan uca gecikme ölçüm düzeneği | S1, S2 | 240 fps telefon kaydı ile ölçüm prosedürü belgelenmiş (09) |
| S4 Salamander Opus boyut/bellek testi | — | std set ≤ 10 MB indirme, ≤ 120 MB RAM |
| S5 Rust WASM sampler vs Tone.Sampler | S2 | 48 ses polifonide CPU karşılaştırması raporu |

**Karar noktası:** Spike sonuçlarıyla mimari onaylanır veya düzeltilir.

## Faz 1 — Core Prototype (5 hafta)

| # | İş paketi | Bağımlılık | Kabul kriteri |
|---|---|---|---|
| 1.1 | Kamera izni, cihaz seçimi, sağlık kontrolü | — | 3 farklı webcam'de çalışır; ışık uyarısı tetiklenir |
| 1.2 | Hand Landmarker entegrasyonu (1 el), One Euro filtre | S1 | Sabit elde jitter < %0,5 ekran yüksekliği |
| 1.3 | Feature extractor (pinch, hız, ivme) | 1.2 | Birim testleri; kayıtlı landmark dizileriyle tekrarlanabilir |
| 1.4 | Durum makinesi (ABSENT/TRACKING/ENGAGED/GRACE) + histerezis | 1.3 | Boşta 5 dk'da < 1 yanlış tetik |
| 1.5 | Grand Piano (Tone.js veya smplr, Salamander std) | S4 | 48 ses polifoni, dropout yok |
| 1.6 | Pitch: dikey konum → ölçek şeridi; dinamik: hız → velocity | 1.4, 1.5 | Kullanıcı testinde 5 kişiden 4'ü basit melodi çalabiliyor |
| 1.7 | Basit ışık izi + nota şeritleri (Three.js) | 1.2 | 60 fps render (orta laptop) |
| 1.8 | Kalibrasyon v1 (ulaşım alanı, pinch eşiği) | 1.4 | Kalibrasyon ≤ 30 sn |
| 1.9 | Gecikme ölçümü ve rapor | S3 | p95 hareket→ses ≤ 100 ms (Faz 1 hedefi), raporlanmış |

**Faz 1 demo:** Kameraya bak, pinch yap, elini yukarı-aşağı oynat → piyano çalar, ışık izi bırakır.

## Faz 2 — Instrument Engine (10 hafta)

| # | İş paketi | Bağımlılık | Kabul kriteri |
|---|---|---|---|
| 2.1 | WASM DSP çekirdeği: VoiceManager, SamplerVoice (crossfade, RR, loop, release) | S5 | Faz 1 piyanosu yeni motorda; CPU ≤ Tone.js'in %60'ı |
| 2.2 | Örnek üretim hattı (SFZ → JSON, Opus, LICENSES.json) | — | Tek komutla tüm Katman A enstrümanları üretilir |
| 2.3 | Synth motorları: Analog VA, FM, Noise | 2.1 | Aliasing testi (10 kHz sweep) geçer; 16 preset/motor |
| 2.4 | Keys: EP (tine fiziksel modeli), Synth Keys | 2.1 | Kör testte Greg Sullivan EP örnekleriyle eşit veya üstün puan |
| 2.5 | Strings: Viola, Cello (legato, hava yayı), Tremolo | 2.1, 2.2 | Legato geçişlerinde tık yok; dinamik crossfade düzgün |
| 2.6 | Brass: Section, Trumpet, Trombone (glide) | 2.1, 2.2 | 05 kabul kriterleri |
| 2.7 | Guitars: Karplus-Strong tel modeli + gövde IR + NAM + kabin IR; strum motoru | 2.1 | 3 amp preset/gitar; strum velocity tutarlı; kör dinleme ≥ 3,5/5 |
| 2.8 | Drums: Acoustic, Electronic (sentez), Jazz, Experimental | 2.1, 2.2 | Hava davulu: 120 BPM 8'lik çalmada kaçırılan vuruş < %5 |
| 2.9 | Enstrümana özel mapping profilleri (Basic/Expressive) | 1.4, 2.4–2.8 | Her enstrüman için 03'teki tablo uygulanmış |
| 2.10 | Kademeli yükleme + Service Worker önbelleği | 2.2 | İlk ses ≤ 5 sn, tekrar ziyarette ≤ 2 sn |
| 2.11 | Radyal enstrüman menüsü | 1.7 | Jestle seçim ≤ 2 sn |
| 2.12 | AI ses üretim hattı (Stable Audio 3.0 yerel kurulum, prompt kütüphanesi, eleme, küratörlük) + Experimental Percussion içeriği | 2.2 | ≥ 64 küratörlü örnek; her dosya lisans envanterinde |
| 2.13 | Suno kullanımı için hukuki görüş (uygulama içi dağıtım mümkün mü?) | — | Yazılı görüş; olumsuzsa Suno yalnızca pazarlama içeriğinde |

## Faz 3 — Music Production (8 hafta)

| # | İş paketi | Bağımlılık | Kabul kriteri |
|---|---|---|---|
| 3.1 | Transport (BPM, ölçü, swing, metronom) | 2.1 | 10 dk'da saat kayması 0 örnek |
| 3.2 | Olay tabanlı kayıt + gecikme telafisi | 3.1, 1.9 | Metronoma çalınan notalar ortalama ±15 ms içinde kaydedilir |
| 3.3 | Looper + multitrack (8 track, tüm kontroller) | 3.2 | FR-40/41/42 |
| 3.4 | Quantize (giriş/sonradan, güç, triplet), undo/redo | 3.2 | Quantize geri alınabilir |
| 3.5 | İki el takibi ve rolleri | 1.4 | İki el çaprazlandığında kimlik korunur (%95) |
| 3.6 | DRAW modu (çizim → partisyon, playhead, canlı önizleme) | 3.3 | Referans videodaki akış tekrarlanabilir |
| 3.7 | Key/Scale, akor/armoni, arpeggiator, note density | 3.1 | 06 §7 |
| 3.8 | Efektler (06 §5) + jest hedefleri | 2.1 | Her efekt CPU bütçesinde; parametre rampa testi |
| 3.9 | Mixer çekmecesi UI | 3.3 | 07 §6.D |
| 3.10 | Gecikme kalibrasyon ekranı | 3.2 | Ofset ölçümü tekrarlanabilir (±5 ms) |

## Faz 4 — Professional Features (8 hafta)

| # | İş paketi | Bağımlılık | Kabul kriteri |
|---|---|---|---|
| 4.1 | Export: WAV mix + stem, MP3, MIDI, loop, proje | 3.3 | Ableton/Logic/FL Studio'da içe aktarma testi geçer (09) |
| 4.2 | Kullanıcı örneği yükleme (WAV/AIFF/SFZ) | 2.1 | 100 MB'a kadar SFZ yüklenir |
| 4.3 | Mapping editörü + Learn + preset paylaşımı | 2.9 | Kullanıcı 2 dk'da yeni eşleme yapabilir |
| 4.4 | Generative / audio-reactive görsel eklenti sistemi | 1.7 | 2 örnek eklenti |
| 4.5 | Performans optimizasyonu, düşük güç modu | tümü | 09 donanım matrisinde hedefler |
| 4.6 | Safari / Firefox desteği, tablet araştırması | tümü | Safari'de temel akış çalışır |
| 4.7 | Web MIDI çıkışı (DAW kontrolü) | 3.1 | Ableton'da harici MIDI olarak çalınır |

## Teknik bağımlılık grafiği (özet)

```
S1 ─▶ 1.2 ─▶ 1.3 ─▶ 1.4 ─▶ 1.6 ─▶ 2.9 ─▶ 3.5
S2 ─▶ S5 ─▶ 2.1 ─▶ (2.3–2.8) ─▶ 3.8
                 └▶ 3.1 ─▶ 3.2 ─▶ 3.3 ─▶ 3.6 / 4.1
S4 ─▶ 1.5 ; 2.2 ─▶ 2.4–2.8, 2.10
2.2 ─▶ 2.12 (AI örnekleri) ─▶ 2.8 Experimental Percussion
```

## Riskler

| Risk | Olasılık | Etki | Önlem |
|---|---|---|---|
| Uçtan uca gecikme hedefin üstünde | Orta | Yüksek | Tahmin, 60 fps kamera, sürekli kontrol ağırlıklı tasarım |
| Ücretsiz örnek ve modellemenin kalite tavanı (yaylı, nefesli, akustik gitar) | Orta | Orta | Erken kör dinleme testleri; gerekirse ileride kayıt veya OEM bütçesi |
| Suno koşullarının uygulama içi kullanıma izin vermemesi | Yüksek | Düşük | Ana AI aracı Stable Audio 3.0; Suno yalnızca pazarlama |
| WASM motor geliştirme süresi | Orta | Orta | Faz 1'de Tone.js, Faz 2'de kademeli geçiş |
| Safari kısıtları | Yüksek | Düşük | Chrome/Edge önceliği |
