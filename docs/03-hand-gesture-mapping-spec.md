# 03 — Hand Gesture Mapping Specification

**Sürüm:** v0.1 taslak

## 1. İlkeler

1. **Açık niyet:** Ses ancak kullanıcı açıkça "kalemi indirdiğinde" (pinch) başlar. Elin kamerada görünmesi tek başına ses üretmez. Bu, "Midas touch" (her hareketin nota olması) sorununu çözer.
2. **Sürekli kontrol > ayrık tetik:** Kamera gecikmesi ayrık tetiklerde hissedilir, sürekli parametrelerde hissedilmez. Mapping'ler sürekli kontrolü öne çıkarır.
3. **Ölçek bağımsızlık:** Tüm mesafeler el ölçeğine (bilek→orta parmak MCP) normalize edilir; kullanıcı kameraya yakın/uzak olsa da davranış değişmez.
4. **Her eşikte histerezis:** Açma ve kapama eşikleri farklıdır, sınırda titreşim olmaz.
5. **Enstrüman karakteri:** Her enstrümanın kendi profili vardır; kullanıcı bunu değiştirebilir.

## 2. Ham özellikler (feature set)

Her el için 30–60 Hz'de hesaplanır (bkz. 02 §3).

| Özellik | Tanım | Aralık |
|---|---|---|
| `tip.x, tip.y` | İşaret ucu (landmark 8), kalibre edilmiş oyun alanına normalize | 0..1 |
| `palm.x, palm.y` | Avuç merkezi (0,5,9,13,17 ortalaması) | 0..1 |
| `depth` | El ölçeğinin kalibrasyon ortalamasına oranı (yakın = büyük) | 0.5..2 |
| `speed` | `tip` hızı, el ölçeği/sn | 0..~20 |
| `accel` | Hız türevi | — |
| `dir` | Hareket yönü açısı | −π..π |
| `pinch` | Başparmak ucu (4) – işaret ucu (8) mesafesi / el ölçeği | 0..~1.5 |
| `openness` | Parmak uçlarının avuç merkezine ortalama mesafesi / el ölçeği, kalibre 0..1 | 0..1 |
| `roll` | Avuç normali etrafında dönüş (world landmarks) | −90°..+90° |
| `curvature` | Son 400 ms yolun dönme hızı (dairesel hareket algısı) | — |
| `oscillation` | Dikey eksende 3–8 Hz salınım enerjisi (dalgalı hareket/vibrato) | 0..1 |
| `stillness` | Hız < eşik süresi | ms |
| `fingers[5]` | Her parmağın açık/kapalı durumu (eklem açıları) | bool |
| `twoHand.dist`, `twoHand.angle` | İki avuç merkezi arası mesafe/açı | — |

## 3. Temel jestler ve durum makinesi

### 3.1 Jest sözlüğü (küçük ve öğrenilebilir)

| Jest | Algılama | Varsayılan anlam |
|---|---|---|
| **Pinch (başparmak+işaret)** | `pinch < 0.25` açılır, `> 0.40` kapanır; min. 2 kare | Kalem indir / nota başlat-tut |
| **Orta parmak pinch** (başparmak+orta) | aynı eşikler | İkincil tetik: artikülasyon değiştir (ör. staccato) veya akor |
| **Açık avuç** | 5 parmak açık, 300 ms | Duraklat / menüyü kapat / "dur" |
| **Yumruk** | 5 parmak kapalı, 300 ms | Kaydı başlat/durdur (onay halkası ile) |
| **İki parmak (V)** + 600 ms dwell | işaret+orta açık | Mod değiştir (PLAY↔DRAW) – referanstaki halka |
| **Pinch + bekleme (dwell) 500 ms** ekran kenarında | — | Radyal menüyü aç; el yönü ile seç, pinch bırak ile onayla |

Komut jestleri (yumruk, açık avuç, V) yanlışlıkla tetiklenmesin diye **dwell halkası** ile onaylanır (görsel geri bildirim).

### 3.2 El başına durum makinesi

```
ABSENT ──görüldü (3 kare)──▶ TRACKING (sessiz, imleç görünür)
TRACKING ──pinch açıldı──▶ ENGAGED (ses üretir)
ENGAGED ──pinch kapandı──▶ TRACKING (note-off / release)
ENGAGED ──el kayboldu──▶ GRACE (150–300 ms son değerleri tut, tahmini sürdür)
GRACE ──el geri geldi + pinch hâlâ kapalı──▶ ENGAGED
GRACE ──süre doldu──▶ ABSENT (doğal release; asla sert kesme)
ABSENT ──geri geldi──▶ TRACKING (yeniden pinch gerekli = "re-arm"; nota patlaması yok)
```

## 4. Jitter, yanlış tetikleme ve istemsiz nota önlemleri

| Sorun | Yöntem |
|---|---|
| Landmark titremesi | One Euro filtre (hıza uyarlanan kesim frekansı) |
| Eşik sınırında titreşim | Histerezis (açma/kapama eşikleri ayrı) + minimum durum süresi (2 kare) |
| Pitch sınırında nota zıplaması | Nota şeritleri arasında %30 "mıknatıs" bölgesi: yeni şeride geçmek için şeridin içine %30 girmek gerekir |
| Çok kısa istemsiz notalar | Minimum nota süresi 60 ms; tekrar tetik için 50 ms refrakter süre |
| Hızlı hareket bulanıklığı | Güven düşerse son geçerli değeri tut + tahmin; güven < 0.4 ise yeni tetik yok |
| Yanlış el ataması | Handedness + konum sürekliliği ile el ID'si takibi (iki el çapraz geçtiğinde kimlik korunur) |
| Komut jestinin müzik sırasında tetiklenmesi | Komutlar yalnızca TRACKING durumunda ve dwell ile |
| Davulda çift vuruş | İvme tepesi algısı + yön değişimine kadar kilit |

## 5. Mapping profilleri

Notasyon: **Dominant el (D)** = çalan el, **Diğer el (M)** = modülasyon eli. Solak modu yerleri değiştirir.

### 5.1 Genel varsayılan (PLAY modu)

| Kaynak | Hedef |
|---|---|
| D `tip.y` | Pitch (ölçeğe kilitli şerit; Free modda sürekli) |
| D pinch | Note on/off |
| D `speed` pinch anında | Velocity |
| D `speed` tutarken | Expression (CC11) |
| D `tip.x` | Tını / pan (enstrümana göre) |
| D `oscillation` | Vibrato derinliği |
| D `roll` | Modülasyon (CC1) veya pitch bend (synth) |
| M `palm.y` | Dinamik / filtre / FX send (enstrümana göre) |
| M `openness` | Filter cutoff veya reverb |
| `twoHand.dist` | Stereo genişlik / armoni yayılımı |
| D `stillness` > 800 ms (pinch tutarken) | Sustain/drone kilidi (pinch bırakılsa da ses sürer; açık avuç ile durur) |

### 5.2 DRAW modu

| Kaynak | Hedef |
|---|---|
| D pinch tutarken `tip` yolu | Çizgi (stroke) kaydı |
| `tip.x` | Döngü içindeki zaman (playhead ekseni) |
| `tip.y` | Pitch (ölçek şeritleri) |
| Çizgi kalınlığı (= hız tersi) | Velocity |
| Çizerken | Parmağın altındaki nota **anında** çalar (canlı önizleme) |
| Çizgi bitince | Nota olaylarına dönüştürülür (yatay ilerleyen bölümler sustain, dik bölümler glissando veya arpej – enstrümana göre) |
| M açık avuç + çizgiye dokun | Çizgiyi sil |

### 5.3 Enstrümana özel profiller

**Grand Piano / Electric Piano**
- `tip.y` → ölçek şeridi (glide yok). Pinch = vuruş, velocity = pinch anındaki aşağı doğru hız.
- **"Hava klavyesi" alternatifi:** Pinch tutarken eli yatay kaydırmak, geçilen şeritleri arpej gibi çalar (glissando).
- M `palm.y` → sustain pedalı (el yukarı = pedal basılı). EP'de M `roll` → tremolo/auto-pan hızı.

**Synth Keys**
- Piyano gibi + D `roll` → filter, M `openness` → envelope release, `twoHand.dist` → unison detune.

**Viola / Cello ("hava yayı")**
- Pinch = yayı tele koy. **Ses yalnızca el hareket ederken sürer**: `speed` → yay hızı = dinamik (pp…ff crossfade), duruş → yumuşak sönüm.
- `tip.y` → perde, şeritler arası geçişte **legato** (yeni nota atak olmadan bağlanır).
- `oscillation` → vibrato. Ani yön değişimi → yay değişimi aksanı.
- Orta parmak pinch → pizzicato.

**Tremolo Strings**
- Pinch tutma = tremolo sürer; M `palm.y` → dinamik; `twoHand.dist` → divisi/akor yayılımı.

**Brass Section / Trumpet / Trombone**
- Pinch = nefes başlangıcı; pinch anındaki hız → atak sertliği (yumuşak, normal, sforzando).
- M `palm.y` → nefes basıncı = dinamik crossfade (sürekli).
- Trombone: Free modda `tip.y` sürekli → **gerçek glissando** (trombonun doğası).
- Kısa pinch (< 150 ms) → staccato örneği.

**Acoustic / Clean Electric / Distorted Guitar**
- **Strum modu:** M elin seçtiği akor (ölçek derecesine göre, `palm.y`), D elin dikey hızlı süpürmesi = strum (yön = aşağı/yukarı strum, hız = velocity, strum süresi = hız).
- **Lead modu:** D pinch = tek nota; pinch tutarken `tip.y` küçük hareket → bend (±2 yarım ton); `oscillation` → vibrato.
- Distorted: M `openness` → drive; `roll` → wah.

**Drums (Acoustic / Electronic / Jazz)** – "hava davulu"
- Pinch gerekmez; **vuruş algısı**: aşağı yönlü ivme tepesi + hız eşiği → tetik (tahminli).
- Vuruş bölgesi (`tip` ekran bölgesi): sol alt kick, orta snare, sağ hi-hat, üst sağ ride/crash, yan tom'lar (düzen kalibrasyonda gösterilir).
- Velocity = vuruş hızı; hi-hat açıklığı = M `openness`.
- Jazz kit: yatay süpürme = fırça (brush swirl, sürekli).
- **Groove yardımcısı:** quantize açıkken vuruşlar en yakın 1/16'ya kayar, swing uygulanır.

**Experimental Percussion**
- Her parmak ucu ayrı bir ses tetikleyici; `curvature` → granüler yoğunluk; dairesel hareket → döngüsel ritim üreteci (dönme hızı = tempo bölümü).

**Analog Synth**
- `tip.y` → pitch (portamento ayarlanabilir), `tip.x` → filter cutoff, `roll` → rezonans, `oscillation` → LFO derinliği, M `openness` → envelope/drive, `twoHand.dist` → detune/unison genişliği.

**FM Synth**
- `tip.y` → pitch, `tip.x` → FM index (parlaklık), `roll` → oran (ratio adımları: 1, 2, 3, 3.5…), M `palm.y` → feedback.

**Noise Generator**
- Pinch tut = ses; `tip.y` → band-pass merkez frekansı, `speed` → genlik, `openness` → bant genişliği, `tip.x` → renk (white → pink → brown), `curvature` → filtre LFO hızı.

## 6. İki el senaryoları

| Senaryo | D el | M el |
|---|---|---|
| **Melodi + efekt** (varsayılan) | Melodi | Filter / reverb / dinamik |
| **Melodi + armoni** | Melodi | `palm.y` = akor derecesi (I, IV, V, vi…), pinch = akoru çal; armoni otomatik ölçeğe uyar |
| **İki enstrüman** | Track A enstrümanı (ör. Cello) | Track B enstrümanı (ör. Piano); ekran ikiye bölünür |
| **Ritim + tonalite** | Hava davulu | `palm.y` = transpoze/akor kökü, loop'taki tüm melodik katmanlar takip eder |
| **Mesafe** | — | `twoHand.dist` → stereo genişlik veya armoni yayılımı (dar = unison, geniş = oktav/5'li) |

## 7. Kullanıcı tanımlı mapping (Faz 4)

Bir mapping kuralı: `{ source, hand, transform, target, range, curve, smoothing, condition }`.
- `transform`: linear, exponential, step(scale), invert, deadzone.
- `condition`: "yalnızca pinch tutarken", "yalnızca DRAW modunda".
- Editör: sol tarafta canlı özellik göstergeleri (çubuklar), sağda hedef parametreler; "Learn" düğmesi: hareket et → en çok değişen özellik otomatik seçilir.
- Presetler JSON olarak dışa/içe aktarılır.

## 8. Kalibrasyon ve öğrenme ekranı

1. **Kamera sağlık kontrolü** (5 sn): fps, parlaklık, kontrast, arka plan karmaşası (hareket enerjisi). Sorun varsa somut öneri: "Işığı önünüze alın", "Arkanızdaki pencere görüntüyü karartıyor".
2. **Kadraj:** Ekrandaki siluete otur; el ölçeği referansı kaydedilir.
3. **Ulaşım alanı:** "Elinizi rahatça ulaşabildiğiniz en yükseğe/en alçağa/sola/sağa götürün" → oyun alanı dikdörtgeni (pitch aralığı bu alana yayılır).
4. **Pinch eşiği:** 3 kez pinch yap / aç → kişisel eşikler.
5. **Baskın el** seçimi.
6. **Gecikme testi (opsiyonel):** Metronom tıklarına 8 kez pinch ile eşlik → ortalama ofset kayıt telafisi olarak saklanır.
7. **Mini eğitim (60 sn):** 4 adım: nota çal → yüksek/alçak → yumuşak/sert → diğer elle filtre. Her adım başarıyla tamamlanınca ilerler.
