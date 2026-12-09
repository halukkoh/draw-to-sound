# 05 — Instrument Database Specification

**Sürüm:** v0.2 (kayıt bütçesi yok kararıyla güncellendi)

## 1. Şema (`instrument.json`)

```jsonc
{
  "id": "keys.grand-piano",
  "name": "Grand Piano",
  "category": "keys",                 // keys | strings | brass | guitars | drums | electronic
  "engine": "sampler",                // sampler | synth-va | synth-fm | noise | hybrid-nam | physical
  "version": "1.0.0",
  "range": { "low": 21, "high": 108 },            // MIDI nota
  "playableDefault": { "low": 48, "high": 72 },   // kamera alanına yayılan varsayılan aralık
  "polyphony": 48,
  "monophonic": false,
  "legato": false,
  "articulations": [
    {
      "id": "sustain",
      "trigger": "pinch-hold",                     // 03 jest bağlantısı
      "zones": "zones/sustain.json",
      "velocityLayers": 8,
      "roundRobin": 1,
      "dynamicsCrossfade": false,
      "releaseSamples": true,
      "loop": false
    }
  ],
  "envelope": { "attack": 0.002, "release": 0.6 },
  "pedal": { "sustain": true },
  "defaultMappingProfile": "piano.default",
  "defaultFx": ["eq", "compressor", "reverb.hall-send"],
  "memoryBudgetMB": { "standard": 110, "hq": 300 },
  "downloadMB": { "standard": 9, "hq": 28 },
  "visual": { "color": "#E9D8FF", "material": "pearl" },
  "license": [{ "source": "Salamander Grand Piano", "license": "CC-BY-3.0", "attribution": "Alexander Holm" }]
}
```

`zones/*.json`: `{ sampleUrl, rootKey, loKey, hiKey, loVel, hiVel, rr, loopStart?, loopEnd?, tuneCents, gainDb }[]`

## 2. Enstrüman tablosu

Aralıklar sounding (duyulan) MIDI notalarıdır. "Kaynak" sütunu 04'teki katmanlara atıf yapar (A = ücretsiz lisanslı örnek, S = sentez/fiziksel modelleme, AI = yapay zekâ ile üretilmiş örnek).

### A. KEYS

| Alan | Grand Piano | Electric Piano | Synth Keys |
|---|---|---|---|
| Motor | sampler | physical (tine modeli) + amp/tremolo DSP | synth-va + wavetable |
| Aralık | A0–C8 (21–108) | E1–G7 (28–103, 73 tuş) | C1–C8 |
| Kaynak | A: Salamander (Faz 1); HQ modu 16 katman | S: tine modeli; A: Greg Sullivan E-Pianos (CC-BY) referans/yedek | S |
| Örnekleme | her 3 yarım ton | — (model) | — |
| Velocity | 5 std (v3/6/9/12/16) · HQ 16 | sürekli (model) | — |
| Artikülasyon | sustain, pedal (damper), release | sustain, release, "bark" (yüksek velocity) | — |
| Polifoni | 48 | 32 | 16 |
| Karakter DSP | sympathetic resonance (basit), stereo genişlik | tremolo/auto-pan, sürüş (amp sat.), chorus | 2 osc + wavetable, filtre, env, LFO |
| Efekt önerisi | EQ, comp, hall reverb | phaser, chorus, plate reverb, tape | delay, chorus, reverb, bitcrusher |
| RAM (std) | ~170 MB (Int16), indirme 12 MB | < 5 MB | < 5 MB |

### B. STRINGS

| Alan | Viola | Cello | Tremolo Strings |
|---|---|---|---|
| Motor | sampler (monofonik + legato) | sampler (monofonik + legato) | sampler (polifonik) |
| Aralık | C3–E6 (48–88) | C2–A5 (36–81) | C2–C7 (section) |
| Kaynak | A: Iowa MIS + VSCO 2 CE | A: Iowa MIS + VSCO 2 CE | A: VSCO 2 CE |
| Örnekleme | her 2 yarım ton | her 2 yarım ton | her 3 yarım ton |
| Dinamik | 3 katman crossfade (pp/mf/ff) | 3 katman crossfade | 2–3 crossfade |
| Artikülasyon | sustain (legato), staccato (3 RR), pizzicato (3 RR), tremolo | aynı | tremolo, (measured tremolo BPM-sync — Faz 4) |
| Özel | "hava yayı": hız = dinamik, duruş = sönüm (03) | aynı | M el = dinamik |
| Polifoni | 1 (+ release overlap) | 1 | 24 |
| Efekt önerisi | EQ, hall reverb | EQ, hall reverb | reverb, chorus (geniş) |
| RAM (std) | ~60 MB | ~60 MB | ~50 MB |

### C. BRASS

| Alan | Brass Section | Trumpet | Trombone |
|---|---|---|---|
| Motor | sampler (polifonik) | sampler (mono + legato) | sampler (mono + gerçek glide) |
| Aralık | E2–C6 | E3–C6 (Bb trompet, duyulan) | E2–F5 (tenor) |
| Kaynak | A: VSCO 2 CE | A: Iowa MIS + VSCO 2 CE | A: Iowa MIS + VSCO 2 CE |
| Dinamik | 3 crossfade | 3 crossfade | 3 crossfade |
| Artikülasyon | sustain, staccato, sforzando | sustain, staccato, marcato, (fall — Faz 4) | sustain, staccato, glissando (pitch DSP + örnek) |
| Polifoni | 16 | 1 | 1 |
| Efekt önerisi | EQ, comp, hall | EQ, plate, (mute filtresi) | EQ, plate |
| RAM (std) | ~70 MB | ~40 MB | ~40 MB |

### D. GUITARS

| Alan | Acoustic Guitar | Clean Electric | Distorted Electric |
|---|---|---|---|
| Motor | physical (Karplus-Strong) + gövde IR + strum motoru | physical tel modeli → **NAM amp** → kabin IR | aynı tel modeli, farklı NAM modeli |
| Aralık | E2–B5 | E2–E6 | E2–E6 |
| Kaynak | S; A: FreePats (lisans doğrulanırsa) karşılaştırma | S | S |
| Örnekleme | — (model) | — (model) | — (model) |
| Velocity / RR | sürekli; RR yerine her vuruşta hafif rastgele model parametresi | aynı | aynı |
| Artikülasyon | pluck, strum (aşağı/yukarı), mute | pluck, palm mute, slide, bend (DSP) | pluck, palm mute, bend, feedback sustain |
| Ton seçenekleri | gövde/oda mikrofon dengesi | 3 amp preset (clean, crunch-clean, jazz) + chorus/tremolo | 3 amp preset (crunch, high-gain, fuzz) + drive/sustain |
| Polifoni | 6 tel (tel başına mono) | 6 | 6 |
| RAM (std) | < 10 MB (IR dahil) | < 10 MB | < 10 MB |

NAM motoru: [neural-amp-modeler-wasm](https://www.pkgstats.com/pkg:neural-amp-modeler-wasm) (MIT). Kullanılacak amp modellerinin lisansları model bazında ayrıca doğrulanmalı veya kendi modellerimiz eğitilmeli.

### E. DRUMS & PERCUSSION

| Alan | Acoustic Kit | Electronic Kit | Jazz Kit | Experimental Percussion |
|---|---|---|---|---|
| Motor | sampler (çok mikrofon karışımı önceden render) | **sentez** (808/909 tarzı kick/snare/hat) + kısa örnekler | sampler | sampler + granular + modal synth |
| Kaynak | A: Naked Drums (CC-BY 4.0) | S + A (VCSL) | A: Muldjord/DRS + Swirly Drums (fırça) | A: Karoryfer CC0 setleri + AI (Stable Audio 3.0 SFX) + modal sentez |
| Bileşenler | kick, snare (center/rim/ghost), hi-hat (closed/pedal/open 3 kademe), 3 tom, crash, ride (bow/bell) | kick, snare, clap, CH, OH, tom, perc, cymbal | kick, snare (stick/brush swirl/brush hit), hat, ride, 2 tom | 12–16 serbest slot |
| Velocity | 5–8 | sentez parametresi | 5 | 3–5 |
| RR | snare/hat 6–10, diğer 3–4 | — | 4 | 2–4 |
| Choke grupları | hi-hat açık/kapalı, cymbal grab | OH/CH | hat | kullanıcı tanımlı |
| Polifoni | 32 | 16 | 24 | 32 |
| RAM (std) | ~120 MB | < 10 MB | ~80 MB | ~60 MB |

Her bileşen kendi kanalına sahiptir (ayrı volume/pan/mute/send ve ayrı stem export).

### F. ELECTRONIC SOUND DESIGN

| Alan | Analog Synth | FM Synth | Noise Generator |
|---|---|---|---|
| Motor | synth-va (WASM) | synth-fm (WASM) | noise (WASM) |
| Ses üretimi | 2 osc (saw/pulse+PWM/tri/sine) + sub + noise; band-limited (PolyBLEP) | 4 operatör, 8 algoritma, oran + ince ayar, feedback | white, pink, brown, velvet, crackle, "digital" |
| Filtre | 24 dB/okt ladder LP, 12 dB SVF (LP/BP/HP), drive | LP/HP sonrası filtre | SVF band-pass/notch, comb filtre (perde hissi) |
| Envelope | 2× ADSR (amp, filtre) | operatör başına ADSR | AR + gate |
| LFO / mod | 2 LFO (tempo sync), mod matrisi 8 slot | 2 LFO, mod matrisi | LFO, sample&hold |
| Polifoni | 16 (mono/legato mod seçilebilir) | 16 | 4 |
| Jest hedefleri | 03 §5.3 | 03 §5.3 | 03 §5.3 |
| Preset | 16 fabrika preset | 16 fabrika preset | 8 fabrika preset |

## 3. Fabrika mapping profilleri

Her enstrüman en az 2 profil ile gelir: **Basic** (yeni başlayan; ölçek kilidi ve quantize açık) ve **Expressive** (tüm sürekli kontroller aktif). Profil kimlikleri `"<instrumentId>.basic"`, `"<instrumentId>.expressive"`.

## 4. Kalite kabul kriterleri (enstrüman başına)

- Tüm notalar ±3 cent akort içinde.
- Velocity katmanları arasında algılanabilir ses seviyesi sıçraması yok (RMS eğrisi monoton).
- Döngü noktalarında tık yok (otomatik + kulakla kontrol).
- Release'te kesilme veya tık yok.
- Kör dinleme testi ≥ 4/5 (5 müzisyen panel).
- Bellek ve indirme boyutu bütçe içinde.
