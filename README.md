# Draw to Sound

Kamera tabanlı, el hareketleriyle gerçek zamanlı müzik üretilen deneysel bir dijital enstrüman.

Kullanıcı kameranın karşısında ellerini havada hareket ettirir; el takibi (MediaPipe Hand Landmarker) hareketleri anında sese dönüştürür. İki mod vardır:

- **PLAY** — hareket anında ses üretir (canlı enstrüman).
- **DRAW** — havada çizilen çizgiler, döngüde çalan bir partisyona dönüşür.

## Durum

**Faz 0 — teknik denemeler (spike'lar).** Ayrıntılar `docs/08-development-roadmap.md`.

## Dokümanlar

| # | Doküman |
|---|---|
| 00 | [Video analizi, fizibilite ve mimari](docs/00-video-analizi-fizibilite-mimari.md) |
| 01 | [PRD](docs/01-PRD.md) |
| 02 | [Teknik mimari](docs/02-technical-architecture.md) |
| 03 | [El hareketi eşleme spesifikasyonu](docs/03-hand-gesture-mapping-spec.md) |
| 04 | [Ses kütüphanesi üretim planı](docs/04-sound-library-production-plan.md) |
| 05 | [Enstrüman veritabanı](docs/05-instrument-database-spec.md) |
| 06 | [Ses motoru](docs/06-audio-engine-spec.md) |
| 07 | [UI/UX](docs/07-ui-ux-design-spec.md) |
| 08 | [Geliştirme yol haritası](docs/08-development-roadmap.md) |
| 09 | [Performans ve test planı](docs/09-performance-testing-plan.md) |

## Geliştirme

Gereksinim: Node.js 20+, Chrome veya Edge (masaüstü).

```bash
npm install
npm run dev      # http://localhost:5173
npm test
npm run build
```

Sayfa **cross-origin isolated** çalışır (COOP/COEP başlıkları `vite.config.ts` içinde); SharedArrayBuffer bunun için gereklidir.
