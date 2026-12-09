# 01 — Product Requirements Document (PRD)

**Ürün:** Draw to Sound · **Sürüm:** v0.1 taslak · **Sahip:** Ürün

## 1. Ürün tanımı

Draw to Sound, kullanıcının kameranın karşısında ellerini havada hareket ettirerek **gerçek zamanlı müzik çaldığı** bir dijital enstrümandır. El hareketleri anında sese dönüşür, ekranda estetik ışık izleri bırakır ve kullanıcı bu performansları senkronize loop katmanları olarak üst üste kaydedebilir.

**Konumlandırma:** Bir DAW değil, bir **enstrüman**. Öğrenmesi 1 dakika, ustalaşması aylar süren; sahnede, sosyal medya içeriğinde ve stüdyoda fikir üretiminde kullanılan bir performans aracı.

## 2. Hedefler ve başarı ölçütleri

| Hedef | Ölçüt |
|---|---|
| Gerçek zamanlı his | Hareket→ses gecikmesi p95 ≤ 80 ms (referans laptop, kablolu kulaklık) |
| Güvenilir takip | Normal oda ışığında takip sürekliliği ≥ %98 kare |
| İstemsiz nota yok | Boşta dururken yanlış tetikleme < 1 / 5 dk |
| Profesyonel ses | Kör dinleme testinde piyano/davul için "DAW eklentisine yakın" puanı ≥ 4/5 |
| Müzikal sonuç | Yeni kullanıcı 5 dk içinde 3 katmanlı 8 ölçülük bir loop üretir (kullanılabilirlik testi) |
| Dışa aktarma | WAV/MIDI çıktısı Ableton, Logic, FL Studio'da sorunsuz açılır |

## 3. Hedef kullanıcılar (persona)

1. **İçerik üreticisi (Deniz, 24):** Reels/TikTok için görsel ve müzikal olarak çarpıcı kısa performanslar arar. Müzik teorisi bilgisi az. Scale kilidi ve hazır groove'lar kritik.
2. **Elektronik müzisyen / prodüktör (Emre, 31):** Fikir taslağı ve canlı set için ifade gücü yüksek kontrol arar. MIDI export, BPM senkronu, özel mapping önemli.
3. **Deneysel sanatçı / performansçı (Selin, 38):** Enstalasyon ve sahne için ses tasarımı odaklı. Elektronik kategori, efektler, generative görseller önemli.
4. **Eğitimci (Murat, 45):** Çocuklara ritim/perde kavramını beden hareketiyle öğretmek ister. Basit mod ve güvenilirlik önemli.

## 4. Kullanıcı senaryoları

**S1 — İlk açılış (≤ 60 sn):** Kamera izni → ışık/kadraj kontrolü → 20 saniyelik kalibrasyon (ulaşım alanı, pinch eşiği) → Grand Piano ile C majör pentatonikte ilk sesler.

**S2 — Canlı çalma (PLAY):** Kullanıcı sağ eliyle pinch yapıp elini yukarı-aşağı gezdirerek melodi çalar; sol elinin yüksekliğiyle reverb miktarını, açıklığıyla filtreyi kontrol eder.

**S3 — Çizerek beste (DRAW):** Kullanıcı Marimba seçer, havada bir dalga çizer. Çizerken sesler duyulur; çizgi bittiğinde 2 ölçülük döngüye yerleşir ve playhead her geçişte çalar.

**S4 — Katmanlama:** 1) Piyano melodisi kaydı → 2) Akustik davulda "hava davulu" ile ritim → 3) Analog Synth ile pad → 4) Cello ile ikinci ses. Her biri ayrı track; solo/mute/volume/pan.

**S5 — Dışa aktarma:** 8 ölçülük performans WAV (mix + stem'ler) ve MIDI olarak Ableton'a aktarılır.

**S6 — Takip kesintisi:** Kullanıcının eli kadrajdan çıkar; çalan nota doğal şekilde söner, sistem "el kayboldu" ipucu gösterir, el dönünce kullanıcı pinch ile devam eder.

## 5. Fonksiyonel gereksinimler

Öncelik: **P0** = Faz 1–2 zorunlu, **P1** = Faz 3, **P2** = Faz 4.

### 5.1 Kamera ve takip
- FR-1 (P0) Kamera seçimi, izin akışı, izin reddedildiğinde açıklayıcı ekran.
- FR-2 (P0) 1–2 el takibi, sağ/sol el ayrımı, 21 landmark.
- FR-3 (P0) Takip kalitesi göstergesi (güven, fps, ışık).
- FR-4 (P0) El kaybı/geri gelme yönetimi (bkz. 03 §6).
- FR-5 (P0) Kalibrasyon: ulaşım alanı, pinch eşiği, baskın el (solak modu).
- FR-6 (P1) Gecikme kalibrasyonu (metronoma pinch ile vuruş testi).

### 5.2 Etkileşim
- FR-10 (P0) PLAY modu: tek el ile pitch + dinamik.
- FR-11 (P1) DRAW modu: çizgiyi partisyona dönüştürme, canlı önizleme.
- FR-12 (P1) İki el rolleri (melodi + modülasyon, iki enstrüman, ritim + tonalite).
- FR-13 (P0) Radyal menü ile enstrüman seçimi (el yönü + pinch), klavye/fare yedek kontrolü.
- FR-14 (P2) Kullanıcı tanımlı mapping editörü ve preset paylaşımı.

### 5.3 Ses
- FR-20 (P0) Grand Piano (çok katmanlı örnek).
- FR-21 (P1) 19 enstrümanın tamamı (05).
- FR-22 (P0) Polifoni ≥ 32 ses (piyano), voice stealing.
- FR-23 (P1) Enstrüman başına efekt zinciri ve master bus.
- FR-24 (P2) Kullanıcı örneği yükleme (WAV/AIFF/SFZ).

### 5.4 Müzikal sistem
- FR-30 (P0) Key/Scale kilidi (Major, Minor, Pentatonic maj/min, Dorian, Blues, Chromatic=serbest).
- FR-31 (P1) BPM, zaman ölçüsü (4/4, 3/4, 6/8), metronom, swing, quantize (giriş ve sonradan).
- FR-32 (P1) Akor/armoni modu, arpeggiator, oktav/transpoze, nota yoğunluğu.

### 5.5 Loop ve multitrack
- FR-40 (P1) En az 8 track; her track: Record, Solo, Mute, Volume, Pan, Loop, Delete, Duplicate.
- FR-41 (P1) Loop uzunluğu 1/2/4/8/16 ölçü; overdub; undo/redo.
- FR-42 (P1) Tüm track'ler ortak transport ve BPM üzerinde örnek-hassasiyetinde senkron.

### 5.6 Dışa aktarma
- FR-50 (P2) WAV 24-bit/48 kHz mix ve stem'ler; MP3; MIDI (SMF Type 1); proje dosyası; tek loop export.

### 5.7 Görsel
- FR-60 (P0) Kamera arka planı: normal / sadeleştirilmiş (silüet, kenar, karartılmış) / kapalı.
- FR-61 (P0) Parmak izi ışık çizgisi; enstrümana göre renk ve malzeme.
- FR-62 (P2) Audio-reactive / generative görsel katmanı (eklenti mimarisi).

## 6. Fonksiyonel olmayan gereksinimler

- **Performans:** Görüntü ≥ 30 fps (hedef 60), ses dropout = 0 (10 dk test), RAM ≤ 1,5 GB (6 enstrüman yüklü).
- **Açılış:** İlk ses ≤ 5 sn (ilk ziyaret, 50 Mbps), sonraki ziyaretlerde ≤ 2 sn (önbellek).
- **Gizlilik:** Kamera görüntüsü **cihazdan çıkmaz**; tüm çıkarım yerel. Bu açıkça kullanıcıya söylenir.
- **Erişilebilirlik:** Oturarak kullanım, tek el modu, yüksek kontrast, fare/klavye yedeği, fotosensitivite için efekt yoğunluğu ayarı.
- **Tarayıcı:** Chrome/Edge (son 2 sürüm) masaüstü P0; Safari ve Firefox P2.
- **Lisans:** Uygulamadaki her örnek ve kod bağımlılığı lisans envanterinde kayıtlı (04).

## 7. Kapsam dışı (şimdilik)

- Vokal/ses kaydı, mikrofon girişi.
- Tam bir DAW zaman çizelgesi (aranjman görünümü).
- Çok kullanıcılı (online jam) mod.
- AI ile gerçek zamanlı müzik üretimi (yalnızca çevrimdışı ses tasarımı için, 04).

## 8. Açık sorular

1. Gelir modeli (ücretsiz + premium enstrüman paketleri mi, abonelik mi?) lisans stratejisini etkiler.
2. ~~Mobil/tablet~~ → Karar: önce web, mobil son fazda.
3. ~~Kayıt bütçesi~~ → Karar: bütçe yok; ses planı 04 v0.2. Suno için uygulama içi kullanım hukuki görüşü bekliyor.
4. Marka ve görsel kimlik (UI dili 07'de önerildi).
