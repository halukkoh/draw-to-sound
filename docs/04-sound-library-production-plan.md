# 04 — Sound Library Production Plan

**Sürüm:** v0.2 (kayıt bütçesi yok kararıyla güncellendi) · Fiyatlar Aralık 2026'da kontrol edildi; satın almadan önce yeniden doğrulayın.

## 1. Ana sonuç

1. **Ticari örnek kütüphaneleri (Spitfire, Native Instruments, Spectrasonics, Pianoteq vb.) uygulamamıza gömülüp dağıtılamaz.** Bu ürünlerin lisansları müzik prodüksiyonunda kullanıma izin verir, ancak örnekleri başka bir enstrüman/ürün içinde yeniden dağıtmayı yasaklar. Örneğin Spitfire, örnekleri "başka bir örnek kütüphanesi ya da öyle yorumlanabilecek bir şey" yapmak için kullanmayı açıkça yasaklıyor ve etkileşimle üretilen seslerin "kaydedilemez veya dışa aktarılamaz" olmasını şart koşuyor ([Spitfire SSS](https://support.spitfireaudio.com/en/articles/11815239-are-spitfire-audio-sample-libraries-royalty-free-and-can-i-use-them-on-commercial-recordings)). Bizim uygulamamız dışa aktarma yaptığı için bu açıkça uygun değil. Ticari kütüphaneler ancak **özel OEM sözleşmesi** ile mümkün olur.
2. **Karar (9 Aralık 2026): Kayıt bütçesi yok.** Strateji buna göre üç katmanlı ve sıfır lisans maliyetli:
   - **Katman A — Ücretsiz lisanslı örnekler:** Yeniden dağıtıma izin veren CC0 / CC-BY / kamu malı kaynaklar. Piyano ve davulda bunlar gerçekten profesyonel seviyede; yaylı ve nefeslilerde kabul edilebilir.
   - **Katman S — Sentez ve modelleme:** Electronic kategori ve Synth Keys'e ek olarak **Electric Piano** (fiziksel/FM "tine" modeli) ve **gitarlar** (genişletilmiş Karplus-Strong tel modeli + NAM amfi modelleme). Kayıt gerektirmez ve sürekli jest kontrolüne en uygun yöntemdir.
   - **Katman AI — Yapay zekâ ile üretilmiş sesler:** Experimental Percussion, dokular, efekt kaynakları ve tanıtım müziği. Ana araç **Stable Audio 3.0** (yerelde çalışan açık ağırlıklar); **Suno** yalnızca §7'deki sınırlar içinde.
3. Kendi kayıt ve OEM lisans seçenekleri bütçe oluşursa ileride yeniden değerlendirilir; plan bunlara bağımlı değildir.

## 2. Ses kaynağı yöntemleri: hangisi nerede?

| Yöntem | En uygun olduğu yer | Neden |
|---|---|---|
| Profesyonel multisample | Grand Piano, Drums, Brass, Strings | Akustik enstrümanın gerçekçiliği hâlâ en iyi örnekle sağlanır |
| Kendi kayıtlarımız | (Bütçe yok — ileride) | Bütçe oluşursa gitarlar, Rhodes, solo yaylı/nefesliler için |
| SFZ formatı | Tüm örnek tabanlı enstrümanların **kaynak** formatı | Açık, metin tabanlı, çok yaygın; kendi JSON manifestimize derlenir |
| SoundFont (SF2) | Kullanılmayacak (yalnızca kullanıcı içe aktarma, Faz 4) | Eski format, sınırlı modülasyon |
| WAV/AIFF | Ana arşiv (24-bit/48 kHz) | Kayıpsız master; dağıtımda Opus'a dönüştürülür |
| Fiziksel modelleme | **Gitarlar** (Karplus-Strong genişletilmiş), **Electric Piano** (tine modeli), Experimental Percussion (modal sentez) | Sıfır örnek boyutu, sürekli kontrol, kayıt gerekmez |
| Yazılımsal synth | Analog, FM, Noise, Synth Keys | Gerçek zamanlı şekillendirme zorunlu |
| Granular / wavetable | Experimental Percussion, Synth Keys dokuları, efekt olarak "Granular Processing" | Deneysel karakter |
| AI destekli üretim | Experimental Percussion, dokular, efekt örnekleri (çevrimdışı); Suno yalnızca sınırlı | Bkz. §7 |

## 3. Katman A: kullanılabilir ücretsiz kaynaklar

| Enstrüman | Kaynak | Lisans | İçerik notu | Bağlantı |
|---|---|---|---|---|
| Grand Piano | **Salamander Grand Piano** (Yamaha C5) | CC-BY 3.0 (atıf şartı) | 16 velocity katmanı, minör üçlü aralıklarla örnek, ~394 MB+, AKG C414 AB | [sfzinstruments](https://sfzinstruments.github.io/pianos/salamander) · [GitHub](https://github.com/sfzinstruments/SalamanderGrandPiano) |
| Grand Piano (hafif/mobil) | Splendid Grand Piano | Public Domain | smplr kütüphanesinde hazır kullanılıyor | [sfzinstruments pianos](https://sfzinstruments.github.io/pianos) · [smplr](https://npmjs.org/package/smplr) |
| Grand Piano (alternatif) | Headroom Piano (Yamaha C3) | CC-BY 4.0 | — | [GitHub](https://github.com/sfzinstruments/BengtNilsson.HeadroomPiano) |
| Electric Piano | Greg Sullivan E-Pianos | CC-BY 3.0 | Rhodes karakteri değerlendirilecek | [sfzinstruments pianos](https://sfzinstruments.github.io/pianos) |
| Electric Piano | ~~jRhodes3c / 3d~~ | **CC-BY-NC** | **Ticari kullanım yasak → kullanılmayacak** | aynı sayfa |
| Keys, perküsyon, çeşitli | VCSL (Versilian Community Sample Library) | CC0 | Geniş genel amaçlı koleksiyon | [GitHub](https://github.com/sgossner/VCSL) |
| Strings, Brass | **VSCO 2 Community Edition** | CC0 | Brass, Strings, Keys, Woodwinds, Percussion klasörleri | [GitHub](https://www.github.com/sgossner/VSCO-2-CE) · [Versilian](https://versilian-studios.com/vsco-community/) |
| Viola, Cello, Trumpet, Trombone, (Gitar) | **University of Iowa MIS** | "Herhangi bir proje için kısıtsız" (resmî lisans adı yok) | Tek nota, pp/mf/ff, vibrato/non-vibrato; ham kayıt, işlenmesi gerekir | [Iowa MIS](https://theremin.music.uiowa.edu/MIS.html) |
| Acoustic Drum Kit | **Naked Drums** (Wilkinson Audio) | CC-BY 4.0 | 10 round-robin, 5'e kadar velocity katmanı, çoklu mikrofon | [sfzinstruments drums](https://sfzinstruments.github.io/drums) |
| Acoustic / Jazz Kit | DRS Kit, Muldjord Kit (DrumGizmo) | CC-BY 4.0 | Çok mikrofonlu, derin örnekli | [Muldjord](https://github.com/sfzinstruments/DrumGizmo.MuldjordKit) |
| Jazz Kit (fırça) | Swirly Drums (Karoryfer) | CC0 | Fırçayla çalınmış davul ve sıra dışı perküsyon | [sfzinstruments drums](https://sfzinstruments.github.io/drums) |
| Experimental Percussion | Big Rusty Drums, Unruly Drums, Frankensnare, Gogodze Phu (Karoryfer) | CC0 | Karakterli, alışılmadık setler | aynı sayfa |
| Drums (alternatif) | SM Drums | Public Domain | Derin örnekli | aynı sayfa |
| Drums (kaçınılacak) | Salamander Drumkit (CC-BY-SA 3.0), Sam's Sonor (CC-BY-SA 4.0) | ShareAlike | SA şartı dağıtım paketini karmaşıklaştırır → tercih edilmez | aynı sayfa |
| Gitarlar | FreePats (nylon, steel, clean/distorted electric) | Enstrüman sayfasına göre değişir, **tek tek doğrulanacak** | Kalite prototip seviyesinde | [FreePats](https://freepats.zenvoid.org/) |

**Dürüst değerlendirme:**
- **Piyano ve davul:** Katman A gerçekten profesyonel seviyede (Salamander 16 katman, Naked Drums 10 RR). Faz 1–2 için yeterli.
- **Brass ve Strings:** VSCO 2 CE ve Iowa MIS kullanılabilir ama legato geçişleri, zengin dinamik ve artikülasyon sınırlı. Kayıt bütçesi olmadığı için bu kaynaklar dikkatli işlenir (döngü noktaları, dinamik crossfade, DSP ile legato). Kalite tavanı ticari kütüphanelerin altındadır; bu bilinçli bir ödünleşimdir.
- **Gitarlar ve Rhodes:** Lisansı temiz ve kaliteli ücretsiz kaynak **bulamadım**. Kayıt bütçesi olmadığı için bunlar **Katman S (modelleme)** ile yapılır; Greg Sullivan E-Pianos (CC-BY) ve FreePats gitarları karşılaştırma/yedek olarak tutulur.

## 4. Ticari kütüphaneler: referans fiyatları (yalnızca kıyas ve "hedef ses" için)

Bunlar **uygulamaya gömülemez**; ses tasarımcısının referans dinlemesi ve modelleme/işleme kalitesinin hedefi için.

| Ürün | Tür | Fiyat (Aralık 2026) | Kaynak |
|---|---|---|---|
| Pianoteq 9 Stage / Standard / Pro | Fiziksel modelleme piyano | $139 / $269 / $399 | [Equipboard](https://equipboard.com/items/modartt-pianoteq-9-standard-virtual-instrument-software) |
| Spectrasonics Keyscape | Piyano + Rhodes + vintage klavyeler | $379 | [Sweetwater](https://www.sweetwater.com/store/detail/Keyscape) |
| Orchestral Tools Strand | Akustik gitar (çelik/naylon) | Ücretsiz (SINE player, yalnızca prodüksiyon kullanımı) | [Orchestral Tools](https://www.orchestraltools.com/strand) |
| Spitfire LABS | Çeşitli | Ücretsiz (dağıtım yasak) | [Spitfire SSS](https://support.spitfireaudio.com/en/articles/11815239-are-spitfire-audio-sample-libraries-royalty-free-and-can-i-use-them-on-commercial-recordings) |

**GarageBand / Logic Pro sesleri (değerlendirildi, kullanılamaz):** Apple'ın lisansı bu seslerle yapılan müziğin yayınlanmasına izin veriyor. Ancak seslerin kendisinin dağıtılmasını yasaklıyor: "individual audio loops may not be commercially or otherwise distributed on a standalone basis, nor may they be repackaged in whole or in part as audio samples, sound effects or music beds" ([Apple Destek](https://support.apple.com/en-us/102034); Logic Pro için aynı ilke: [Apple Destek](https://support.apple.com/en-am/101908)). GarageBand enstrümanlarından nota nota örnek çıkarıp uygulamaya koymak tam olarak bu "örnek olarak yeniden paketleme" yasağına girer. Yalnızca kulakla referans dinleme için kullanılabilir.

OEM lisansı: Yayınlanmış fiyat yok; üreticilerle doğrudan görüşme gerekir. Bütçe olmadığı için şimdilik planda yok.

## 5. Katman S ve AI: kayıt bütçesi olmadan üretim planı

Kayıt bütçesi olmadığı için eski "kendi kayıt" planının yerine aşağıdaki üretim yolları kullanılır.

| Enstrüman | Yöntem | Ayrıntı | Kalite beklentisi |
|---|---|---|---|
| Electric Piano | **Fiziksel/FM tine modeli** (WASM) | Çekiç → tine (modal rezonatör, 3–5 mod) → pikap doğrusalsızlığı → amfi/tremolo. Velocity ile "bark" (pikap sürüşü) doğal olarak artar. Greg Sullivan E-Pianos (CC-BY 3.0) örnekleri kalite referansı ve yedek. | Yüksek; Rhodes karakteri modellemeye çok uygun |
| Clean / Distorted Electric Guitar | **Genişletilmiş Karplus-Strong** tel modeli + gövde/pikap filtresi → **NAM amfi** + kabin IR | Tel başına model: pick konumu, palm mute (sönüm), bend/vibrato sürekli (jestle ideal). Amfi karakteri NAM modelleriyle (model lisansları tek tek doğrulanır). | Orta–yüksek; distorted'da çok iyi, clean'de dikkatli ayar gerekir |
| Acoustic Guitar | Karplus-Strong + **gövde rezonansı konvolüsyonu** (gövde IR'si) + strum motoru | FreePats steel/nylon örnekleri (lisansı doğrulanırsa) A/B karşılaştırması için. | Orta; Faz 2 sonunda dinleme testiyle karar |
| Viola / Cello | Katman A: Iowa MIS + VSCO 2 CE | Iowa ham kayıtları normalize, döngü noktası, dinamik crossfade; legato geçişi DSP ile (crossfade + glide) | Orta–yüksek |
| Trumpet / Trombone / Brass Section | Katman A: Iowa MIS + VSCO 2 CE | Aynı işlem; trombon glissando'su pitch DSP ile | Orta–yüksek |
| Experimental Percussion | **Katman AI** (Stable Audio 3.0 Small SFX) + Karoryfer CC0 setleri + modal sentez | Prompt listesiyle yüzlerce aday üret → küratörle seç → normalize, kırp, velocity katmanı olarak grupla | Yüksek (deneysel karakterde AI güçlü) |
| Noise / dokular / FX kaynakları | Katman AI + sentez | Granüler kaynak dokuları | Yüksek |

**AI ile örnek üretim hattı:** Prompt şablonu (ör. "single dry metallic hit, close mic, no reverb, one-shot") → model başına 20–50 aday → otomatik eleme (sessizlik, klip, süre, tonalite analizi) → insan küratörlüğü → normalize/trim → lisans envanterine model adı, sürüm, prompt ve tarih yazılır.

## 6. Sorulara cevaplar

**Her notayı ayrı kaydetmek gerekiyor mu?**
Hayır, her zaman değil. Piyano: her 3 yarım ton (Salamander) yeterli; aradaki notalar ±1 yarım ton pitch-shift ile türetilir, tını kayması duyulmaz. Gitar ve yaylılar: tel/pozisyon karakteri değiştiği için **her 1–2 yarım ton**. Davul: her bileşen ayrı.

**Kaç oktav?**
Enstrümanın gerçek aralığı örneklenir (05'te tablo); **çalınabilir aralık** ise varsayılan 2 oktavdır (kamera alanında rahat el hareketi ~ 15–20 şerit). Oktav kaydırma ile tüm aralığa ulaşılır.

**Velocity katmanları?**
Piyano 8 (Salamander'ın 16 katmanından seçilmiş; masaüstü "HQ" modunda 16), EP 5, gitar 4, davul 5–8 (+RR). Yaylı ve nefeslilerde velocity değil **dinamik crossfade** (pp–mf–ff, sürekli CC ile karıştırılır); atak için ayrı velocity yok.

**Round-robin gerekli mi?**
Davul (snare/hi-hat 6–10, diğer 3–4), gitar (3), kısa artikülasyonlar (staccato/pizzicato 3–4): **evet**. Piyano ve sustain notalar: hayır.

**Artikülasyonlar?**
Her artikülasyon ayrı "zone grubu". Seçim jestle (03 §5.3) otomatik: kısa pinch → staccato, uzun → sustain, orta parmak → pizzicato. Legato: önceki nota sürerken yeni nota gelirse legato geçiş örneği + crossfade (maks. 80 ms).

**Boyut optimizasyonu?**
- Dağıtım formatı **Opus** (Ogg/WebM konteyner), 96–160 kbps stereo; WAV master'a kıyasla ~10–15× küçük. Safari için AAC (m4a) yedeği.
- Sustain'li enstrümanlarda (yaylı, nefesli, synth) **döngü noktası** ile kısa örnek.
- Piyano notalarını 6–12 sn'de doğal fade ile kesme (üst oktavlar zaten kısa).
- Uygun yerlerde mono örnek + stereo yaygınlık (gitar DI, solo nefesli).
- Bellekte **Int16** saklama (Float32'nin yarısı).

**Tarayıcıda hızlı yükleme?**
Kademeli yükleme (önce mf katmanı), HTTP/2-3 CDN, Service Worker önbelleği, sürüm hash'li dosyalar (sonsuz önbellek), WebAssembly içinde paralel decode, kullanılmayan enstrümanların bellekten atılması.

**Ticari kullanım ve lisans?**
Her dosya için lisans envanteri (`LICENSES.json`): kaynak, lisans, atıf metni, değişiklik notu. CC-BY kaynakları için uygulama içi "Krediler" ekranı zorunlu. NC (ticari olmayan) ve SA (ShareAlike) lisanslı içerik **kullanılmaz**. Iowa MIS için resmî lisans adı olmadığından site metninin arşiv kopyası saklanır.

## 7. AI destekli ses üretimi (Suno dahil)

### 7.1 Suno neden enstrüman örneği kaynağı olamaz

Suno'yu kullanabiliriz, ancak **piyano, yaylı, nefesli, gitar gibi çalınabilir enstrümanların örnekleri için uygun değil.** Gerekçeler:

1. **Teknik:** Suno tam şarkı (ve stem) üretir. Çalınabilir bir enstrüman için gereken şey, aynı enstrümanın **her notası ayrı, temiz, akortlu, belirli dinamiklerde** tek tek kaydıdır (piyano için ~240 dosya). Suno bunu tutarlı biçimde üretemez; parçalardan ayıklamak gürültülü, akortsuz ve tutarsız sonuç verir.
2. **Kota:** Pro planda ayda 20, Premier'de 60 indirme var ([Suno SSS](https://help.suno.com/en/articles/13614785)). Ticari hak yalnızca ücretli planda indirilen çıktılarda.
3. **Kullanım koşulları** ([Suno Terms](https://suno.com/legal/terms)):
   - "In no event will you use the Output … to compete with Suno." Bir müzik üretim uygulamasının içinde Suno çıktılarını dağıtmak bu maddeye takılabilir.
   - Çıktılar "to power, enable or train other artificial intelligence and machine learning models" için kullanılamaz.
   - Suno, çıktılarda telif hakkı oluşacağını garanti etmiyor; Suno'nun kendisi de içerik üzerinde geniş bir lisans tutuyor.
   - Filigran/metadata kaldırılamaz.

   Koşullar örnek kütüphanesi ya da yazılım içinde yeniden dağıtımı açıkça ele almıyor. **Uygulamaya Suno çıktısı koymadan önce bir hukukçu görüşü şart.**

**Suno için uygun kullanım:** Tanıtım videoları ve sosyal medya müziği, demo projelerdeki arka plan loop'ları (uygulama dışı), ses tasarımı için ilham. Uygulamanın içine gömülecekse yalnızca hukuki onaydan sonra ve deneysel doku/efekt kategorisinde.

### 7.2 Önerilen AI araçları

| Araç | Ne için | Lisans / ticari durum | Değerlendirme |
|---|---|---|---|
| **Stable Audio 3.0 Small SFX / Small / Medium** | Tek seslik perküsyon, ses efekti, doku | Açık ağırlıklar (Mayıs 2026), kendi bilgisayarımızda çalışır. Stability AI Community License: yıllık geliri $1M altındaki kuruluşlar için ücretsiz ticari kullanım ([lisans](https://stability.ai/license), [haber](https://the-decoder.com/stability-ai-launches-stable-audio-3-0-with-up-to-six-minute-tracks-and-open-weights/?cmpscreencustom=1)) | **Ana araç.** Kota yok, tekrar üretilebilir, "Suno ile rekabet" gibi bir kısıt yok |
| **Suno** (Pro/Premier) | Tanıtım müziği, ilham, deneysel dokular | §7.1 | Yalnızca uygulama dışı veya hukuki onaylı kullanım |
| RAVE, DDSP (gerçek zamanlı tını transferi) | Deneysel "elle tını şekillendirme" | Lisanslar ayrıca doğrulanacak | Faz 4 araştırma maddesi |

**Kural:** Gerçek enstrüman sesleri Katman A ve S'den gelir. AI yalnızca Experimental Percussion, Noise dokuları, efekt kaynakları ve pazarlama içeriği için kullanılır. Üretilen her dosya model adı, sürüm, prompt ve plan bilgisiyle lisans envanterine yazılır.

## 8. Üretim hattı (pipeline)

```
Kaynak (SFZ + WAV)  ─┐
AI üretimi (WAV)      ─┼─▶ normalize & trim & loop noktası ─▶ pitch/RMS analizi (QA)
                      │                                         │
                      └─────────────────▶ instrument.json üretici (05 şeması)
                                               │
                                     Opus/AAC kodlama, hash'li adlandırma
                                               │
                                     CDN'e yükleme + LICENSES.json güncelleme
```

Araçlar: Python + `soundfile`/`librosa` (analiz), `ffmpeg`/`opusenc` (kodlama), SFZ ayrıştırıcı. Hattın tamamı tekrar çalıştırılabilir bir script olarak repoda tutulur.
