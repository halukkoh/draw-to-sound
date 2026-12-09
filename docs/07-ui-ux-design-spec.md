# 07 — UI/UX Design Specification

**Sürüm:** v0.1 taslak

## 1. Tasarım ilkeleri

1. **Ekran bir sahnedir, panel değil.** Kullanıcının bedeni ve ışık izleri merkezde; kontroller kenarlarda, gerekmediğinde kaybolur.
2. **Kamera önünde, klavyeden uzakta kullanım:** Bütün temel işlemler jestle yapılabilir; fare/klavye yalnızca yedek ve ince ayar.
3. **Her jest anında görsel geri bildirim alır** (imleç, halka, parlama). Gecikme algısını görsel tepki azaltır.
4. **Az ama derin:** Ana ekranda en fazla 6 sürekli görünür kontrol.
5. **Görsel dil:** Koyu zemin, hacimli ışık çizgileri (referanstaki krom/neon tüpler), enstrüman ailesine göre renk ve malzeme.

## 2. Ekran haritası

```
1. Karşılama  →  2. İzin & Sağlık kontrolü  →  3. Kalibrasyon (20–60 sn)
                                                   │
                                                   ▼
                    4. Sahne (ana ekran) ⇄ 5. Radyal menüler (jestle)
                          │                ⇄ 6. Katman (Mixer) çekmecesi
                          │                ⇄ 7. Enstrüman & Ses paneli
                          ▼
                    8. Export  ·  9. Ayarlar  ·  10. Mapping editörü (Faz 4)
```

## 3. Ana ekran (Sahne)

```
┌──────────────────────────────────────────────────────────────┐
│ ● REC  ▶ ■   120 BPM  4/4  C min pent   [PLAY | DRAW]   ⚙  │  ← üst şerit (otomatik gizlenir)
│                                                              │
│ C5 ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄ │
│ A4 ┄┄┄┄┄┄┄  ╭──────╮   (ışık izi)              │ playhead   │  ← nota şeritleri (ölçek)
│ G4 ┄┄┄┄┄┄┄ (  ✦ imleç )                          │ (DRAW)    │
│ ...                                                          │
│ C4 ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄ │
│                                                              │
│ [Piano ◉] [Drums ○] [Synth ○] [Cello ○] [+]   ▮▮▮ takip ✓  │  ← katman şeridi + kalite göstergesi
└──────────────────────────────────────────────────────────────┘
```

- **Kamera arka planı modları:** Normal · Sade (karartılmış + kenar çizgisi shader'ı) · Silüet (yalnızca beden maskesi, ileride segmentasyon) · Kapalı (yalnızca iskelet).
- **Nota şeritleri:** Yalnızca pinch sırasında belirginleşir; boşta %10 opaklık. Çalınan şerit parlar. Sol kenarda nota adları (referanstaki gibi).
- **İmleç:** İşaret ucunda halka. TRACKING: ince beyaz halka; ENGAGED: enstrüman renginde dolu çekirdek + ışık; GRACE: yanıp sönen kesik halka.
- **İkinci el:** Farklı şekilli imleç (kare) + kontrol ettiği parametrenin küçük göstergesi (ör. "Filter 62%").
- **Takip kalitesi:** Sağ altta 3 çubuk; kötüleşince metin ipucu ("Işık yetersiz").

## 4. Jestle gezinme

- **Radyal menü** (referanstaki gibi): Ekran kenarına pinch + 500 ms bekle → menü açılır; el yönü ile dilim seçilir, pinch bırakınca onay. Menüler: Enstrüman (6 kategori → alt menü), Mod (PLAY/DRAW), Transport (Rec/Play/Stop/Undo), Track.
- **Komut jestleri** (yumruk = kayıt, açık avuç = dur) dwell halkası dolunca çalışır; halka dolarken eli açmak iptal eder.
- **Fare/klavye eşdeğerleri:** Boşluk = Play/Stop, R = Rec, 1–9 = track seçimi, Tab = mod değiştir, Z = undo.

## 5. Hareket görselleştirme

| Durum | Görsel |
|---|---|
| PLAY modunda çalma | Parmaktan çıkan, 1–3 sn'de sönen ışık kuyruğu; kalınlık = dinamik, parlaklık = velocity, renk = enstrüman |
| DRAW modunda çizim | Kalıcı 3D tüp (krom/neon malzeme), çizim sırasında hafif titreşimli; bitince "yerleşme" animasyonu |
| Playhead çizgiyi kesince | Kesişim noktasında parlama + küçük parçacık patlaması |
| Davul vuruşu | Vuruş bölgesinde halka dalgası (shockwave) |
| Vibrato / dalgalı hareket | İz üzerinde sinüs dalgacıkları |
| Sustain/drone kilidi | İmleçte dönen yörünge halkası |
| Filtre/efekt kontrolü | Ekran kenarında yumuşak renk gradyanı (cutoff = parlaklık) |

**Renk/malzeme önerisi:** Keys = inci/beyaz-lila, Strings = sıcak kehribar, Brass = altın, Guitars = bakır-kırmızı, Drums = beyaz-çelik parçacık, Electronic = camgöbeği/magenta neon.

**Genişleme:** Görsel katman eklenti arayüzü: `VisualPlugin { onAudioFrame(spectrum, rms), onGesture(state), onNote(event), render(ctx) }` → ileride generative art ve audio-reactive sahneler.

**Fotosensitivite:** Flaş/parçacık yoğunluğu ayarı; "azaltılmış hareket" sistem tercihi otomatik uygulanır.

## 6. Kullanıcı akışları

**A. İlk kullanım:** Karşılama ("Ellerinle müzik çal", 1 cümle gizlilik notu: "Kamera görüntün cihazından çıkmaz") → Başla (ses de bu tıklamayla açılır) → kamera izni → sağlık kontrolü (ışık/kadraj; sorun varsa somut öneri) → kalibrasyon (03 §8) → mini eğitim → Grand Piano, C majör pentatonik sahnesi.

**B. Kamera izni reddi:** Tarayıcıya özel görsel talimat + "Fareyle dene" demo modu.

**C. Kayıt (loop):** Track seç → yumruk dwell (veya R) → 1 ölçü count-in → kayıt (kırmızı çerçeve, ölçü sayacı) → loop sonunda otomatik overdub'a geçiş veya dur → "Quantize %?" hızlı seçenek.

**D. Katman yönetimi:** Alt şeritten yukarı kaydır/fare → Mixer çekmecesi: her track için Record, Solo, Mute, Volume, Pan, Loop uzunluğu, Duplicate, Delete, enstrüman ve FX.

**E. Export:** Export ekranı: Mix WAV / MP3 · Stem'ler (track başına WAV) · MIDI · Loop · Proje dosyası. Önizleme dalga formu, ilerleme çubuğu (gerçek zamandan hızlı render).

**F. El kaybı:** Kadraj kenarına yaklaşınca kenar parlar (uyarı); el çıkınca imleç son konumda soluklaşır; geri gelince "pinch ile devam" ipucu.

## 7. Panel: Enstrüman & Ses

- Üstte enstrüman adı ve 3 makro düğme (ör. piyano: Brightness, Room, Pedal; Analog: Cutoff, Resonance, Drive).
- "Jestle kontrol edilenler" listesi: her makronun hangi jestle bağlı olduğu (canlı gösterge).
- Gelişmiş bölüm (açılır): tam synth/efekt parametreleri.

## 8. Erişilebilirlik ve ergonomi

- **Oturarak kullanım** varsayılan; oyun alanı kalibrasyonla küçültülebilir (yorgunluk azaltma — "gorilla arm" etkisi).
- Tek el modu (tüm komutlar tek elle).
- Kontrast oranı WCAG AA; tüm metinler ≥ 14 px; ekran okuyucu etiketleri panel kontrollerinde.
- Uzun oturum hatırlatıcısı (20 dk'da bir mola önerisi, kapatılabilir).

## 9. Tasarım teslimleri (sonraki adım)

Figma'da: stil rehberi (renk, tipografi, malzeme), 10 ekranın düşük ve yüksek çözünürlüklü tasarımı, radyal menü ve imleç durumlarının hareket prototipi, ışık izi shader'ı için görsel referans tahtası.
