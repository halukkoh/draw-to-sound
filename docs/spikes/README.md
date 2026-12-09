# Faz 0 — Teknik denemeler (spike'lar)

Lab sayfası: `npm run dev` → http://localhost:5173 (Chrome/Edge masaüstü).

| Spike | Ne yapıyor | Kod |
|---|---|---|
| S1 | MediaPipe Hand Landmarker'ı **worker içinde** (GPU delegate, OffscreenCanvas) veya ana thread'de çalıştırır; One Euro filtre, pinch durum makinesi, ölçeğe kilitli perde şeritleri | `src/vision/` |
| S2 | Jest olaylarını **SharedArrayBuffer halka tamponu** ile doğrudan AudioWorklet'e yazar; worklet her 128 örnekte kuyruğu boşaltır | `src/audio/` |
| S3 | Gecikme göstergeleri, JSON rapor, nota başında ekran parlatma, Boşluk tuşu = tık + parlama | `src/lab/` |

## Ekrandaki ölçümler

- **Çıkarım ms:** `detectForVideo` süresi.
- **Yakalama → olay ms:** Kameranın kareyi yakaladığı an (`requestVideoFrameCallback` `captureTime`) ile olayın ses kuyruğuna yazıldığı an arası. Kamera sensörünün kendi gecikmesi dahil değildir.
- **Kuyruk → worklet ms:** Olayın kuyruğa yazılmasından worklet'in okumasına kadar.
- **Ses çıkışı ms:** `AudioContext.baseLatency + outputLatency`.
- **Tahmini toplam:** Yukarıdakilerin toplamı (sensör gecikmesi hariç).

## Uçtan uca ölçüm prosedürü (altın standart, docs/09 §3)

1. Lab'da **"Gecikme testi"** kutusunu işaretleyin; kablolu kulaklık yerine hoparlör kullanın.
2. Telefonu 240 fps ağır çekim modunda, hem elinizi hem ekranı görecek şekilde yerleştirin.
3. Keskin bir pinch yapın (parmak uçları net görünsün). 30 kez tekrarlayın.
4. Videoda: parmakların değdiği kare (t0) → ses dalgasındaki atak (t1) = hareketten sese gecikme. Sağ üstteki beyaz kare (t2) = görsel gecikme.
5. Yalnızca ses yolunu ölçmek için: Boşluk tuşuna basın; tuşun basıldığı kare → ses atağı.
6. Lab'daki **"Raporu indir"** ile JSON raporu kaydedin ve videodaki sonuçlarla birlikte saklayın.

## Duman testi (sahte kamera, başsız Chrome, yazılımsal GPU)

Ekran kartı olmayan bir sunucuda, Chrome'un sahte kamerasıyla 9 Aralık 2026'da çalıştırıldı. Amaç yalnızca tüm hattın çalıştığını doğrulamaktı. **Süreler gerçek bir laptop için temsili değildir.**

| Yol | Sonuç |
|---|---|
| Worker + GPU delegate | Çalışıyor. Model yüklendi, WebGL2 bağlamı worker içinde açıldı. Kuyruk → worklet ≈ 0,4 ms |
| Ana thread + CPU | Çalışıyor. Çıkarım ≈ 46 ms (yazılımsal CPU) |

Gerçek donanım ölçümleri bu tabloya eklenecek.
