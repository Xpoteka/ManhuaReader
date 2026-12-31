# Resilient Visual Reading Under Hostile Network Conditions: Joint Optimization of Perceived Latency, Client Storage, and Mobile Battery Consumption

**Technical Research Paper — Systems Architecture & Empirical Analysis**  
**Reference System:** ManhuaReader v1.35.0 (Expo / React Native Client + Node.js / `wasm-vips` Self-Hosted Server)  
**Date:** December 2026

---

## Abstract

Reading serialized visual media—webtoons, manhua, manhwa, and manga—on mobile devices under degraded network conditions (commuter rail, rural cellular, congested Wi-Fi, and intermittent tunnel blackouts) presents a tightly coupled four-way systems engineering problem: **(1) stall-free network resilience**, **(2) minimal client disk footprint**, **(3) sub-300 ms perceived loading latency**, and **(4) minimal battery drain**. Unlike adaptive video streaming, comic and webtoon panels contain sharp monochrome ink lines, dense halftone screentones, and small speech-bubble typography that collapse under naive low-bitrate compression, while monolithic vertical webtoon strips (`800 × 9,000+` px) stress mobile GPU texture budgets and block Time-to-First-Readable-Panel (TTFRP).

This paper combines a source-level systems audit of ManhuaReader v1.35.0, controlled empirical benchmarks executed directly against ManhuaReader's bundled `wasm-vips 0.0.20` codec suite (`libwebp`, `libheif`/AV1, and `libjxl`), and a cellular Radio Resource Control (RRC) + display/decode energy model to synthesize a six-layer architecture for resilient mobile reading. Key empirical findings include:

1. **Radio-Pinning Energy Pathology:** Flushing reading progress every `5 s` (`ProgressSaver`) alongside 1-page trickle prefetching keeps LTE/5G modems permanently pinned in high-power `RRC_CONNECTED` / tail states (`100%` radio duty cycle), even when reading locally cached or offline chapters. Moving to **coalesced burst-and-sleep transfers** reduces active cellular radio duty cycle from **100% to 9.9%** and cuts modeled cell-edge battery consumption during online reading from **12.9%/hr to 6.6%/hr** (and **5.4%/hr** with zero-radio commute buffering).
2. **Content-Adaptive Compression & Scanner-Noise Clamping:** No single image codec dominates all comic content. On clean digital black-and-white manga, lossless WebP (VP8L) achieves **13.4 KB (1.3% of a 1,041.8 KB JPEG Q90 scan)** with zero loss and **3.1× faster decode** than lossy WebP (`13.4 ms` vs `41.2 ms`). On noisy scanned B&W manga, blindly using lossless WebP *inflates* size to `158.7%`, whereas applying a 1-line linear levels clamp (`[20..236] → [0..255]`) to strip scanner paper grain before 1-band grayscale AVIF (`Q=55, effort=2`) shrinks a `781.6 KB` scan to **80.8 KB (10.3% of source, 7.4× smaller than current WebP normal)**.
3. **The WebAssembly AVIF Effort Cliff:** Encoding AVIF at `effort=6` in `wasm-vips` takes **17.3–21.7 seconds/page**, making synchronous on-demand AVIF unviable, whereas `effort=1–2` runs in **426–1,021 ms**, motivating a **dual-pipeline transcoder** (low-latency WebP/JXL on-demand; background AVIF pre-warming for offline/commute bundles, gated on client hardware AV1 decode support).
4. **Zero-Overhead Vertical Strip Slicing:** Slicing a monolithic `800 × 9,000` webtoon strip into six `800 × 1,500` slices incurs **−0.27% total byte change** (`261.7 KB` vs `262.4 KB`) while reducing first-viewport server encode latency by **5.76×** (`120.3 ms` vs `692.6 ms`), client decode time by **5.91×** (`16.5 ms` vs `97.5 ms`), wire TTFRP by **~6×**, and per-item RGBA GPU memory by **6×** (`4.6 MB` vs `27.5 MB`).
5. **The Sliding-Window Commute Ring Buffer:** Replacing uncompressed permanent offline chapters (`157.1 MB` for 12 chapters) with a unified, screen-sized, auto-rotating ring buffer pre-staged opportunistically over Wi-Fi while charging fits **12 unread chapters across 3 active series (2–3 hours of completely offline, instant-load reading) into 27–32 MB** (or **3.8 MB** for clean B&W manga).

---

## 1. Introduction: The Quadruple Constraint of Mobile Reading

Most reading clients treat poor connectivity as a binary choice: either stream pages on demand (accepting spinners, stalls in tunnels, and heavy cellular radio drain) or ask the user to manually download entire volumes ahead of time (consuming gigabytes of smartphone storage). Neither approach satisfies modern mobile reading constraints simultaneously.

We formalize the mobile reading optimization problem as a **Quadruple Constraint** over a reading session of duration $T_{\text{read}}$ under hostile network conditions (sustained throughput $B \in [50, 300]\text{ KB/s}$, round-trip time $\text{RTT} \in [150, 600]\text{ ms}$, packet loss $p \in [2\%, 15\%]$, and intermittent blackouts of $30\text{–}180\text{ s}$):

| Dimension | Formal Objective | Target Operating Envelope |
| :--- | :--- | :--- |
| **Network Resilience** | Minimize stall probability $P(\text{stall})$ during continuous scrolling and blackouts | $P(\text{stall}) < 0.01$ across 2–3 min dead zones; instant recovery on reconnect |
| **Client Storage ($S$)** | Bound total persistent + ephemeral disk footprint on mobile | $S_{\text{total}} \le 100\text{–}150\text{ MB}$ for 2–3 hours of multi-series commute buffer |
| **Loading Latency** | Minimize Time-to-First-Readable-Panel ($\text{TTFRP}$) and inter-page wait | $\text{TTFRP} < 300\text{ ms}$ on cold open; $0\text{ ms}$ perceived wait while scrolling |
| **Battery Consumption ($E$)** | Minimize total energy $E_{\text{radio}} + E_{\text{decode}} + E_{\text{display}} + E_{\text{cpu}}$ | $\le 5.5\text{–}7.0\%/\text{hr}$ on a 4,000 mAh (15.4 Wh) phone under weak cellular |

These four dimensions actively fight one another if optimized in isolation:
- **Naive hyper-compression** (e.g., high-effort AVIF everywhere) reduces wire bytes and storage, but increases server latency and triggers software CPU decoding on phones lacking hardware AV1 silicon, increasing $E_{\text{decode}}$ and scroll jank.
- **Naive aggressive prefetching** reduces stalls, but bloats client storage $S$, wastes cellular data on abandoned chapters, and—if issued continuously in small trickles—destroys battery life via cellular tail energy.
- **Naive tiny look-ahead** (e.g., prefetching only 2 pages ahead on slow networks) saves bytes if the user stops reading, but guarantees repeated stalls on every burst of packet loss and maximizes RRC radio wakeups.

Solving all four simultaneously requires **cross-layer co-design** across image signal processing, transport protocols, predictive caching, OS background scheduling, and display/memory management.

---

## 2. Systems Audit of ManhuaReader v1.35.0

ManhuaReader already implements an unusually thoughtful mobile delivery pipeline compared to typical self-hosted comic servers:
- **Server-side WebP transcoding (`server/shrink.ts`, `server/shrinkworker.ts`):** Uses `wasm-vips` in a dedicated Node.js `Worker` thread with a three-tier priority queue (`now` > `soon` for `Purpose: prefetch` > `idle` for background pre-warming), quantized widths (`PAGE_WIDTHS = [480, 720, 1080, 1440]`), a 4 GB LRU disk budget (`DEFAULT_BUDGET_BYTES`), and a safety rule rejecting shrunk copies that save less than 10%.
- **Long-lived HTTP caching (`server/routes/chapters.ts`, `server/routes/shared.ts`):** Immutable page variants (`Cache-Control: private, max-age=2592000, immutable`) with versioned ETags and `304 Not Modified` handling; gzip compression + ETag revalidation for JSON lists (`server/http.ts`).
- **Client memory & disk hygiene (`src/domains/reader/services/pictureCache.ts`, `PageImage.tsx`, `layout.ts`):** Caps `expo-image` disk cache at `200 MB` (`LIMIT_MB`) and memory cache at `64 MB`, purges online chapter pages older than `KEEP_CHAPTERS = 3`, enforces `decodeFormat="rgb"` on Android, memoizes `PageSource` identities, limits active picture segments (`holdsPictures`), and remounts long vertical strips (`chaptersToDrop`) to prevent iOS `backboardd` 3 GB Jetsam crashes.
- **Range-streamed PDFs (`server/bookroutes.ts`, `PdfView.tsx`):** Streams PDFs lazily via HTTP `Range` (`disableAutoFetch: true`) and evicts offscreen canvases.

However, a rigorous audit reveals **eight structural bottlenecks** that materially hurt bad-network resilience, storage efficiency, loading speed, or battery life:

| # | Bottleneck | Location in Codebase | Observed Behavior & Impact |
| :-: | :--- | :--- | :--- |
| **B1** | **5-second radio-pinning progress sync** | `src/domains/reader/services/progress.ts:30,48` | `ProgressSaver` defaults to `delay = 5000 ms`, firing `PUT /api/progress/:id` every 5 s while reading. Because LTE/5G RRC inactivity timers last `5–12 s`, this prevents the cellular modem from ever entering `RRC_IDLE`—**even when reading 100% offline chapters**. |
| **B2** | **Trickle prefetching in `lite` mode** | `src/shared/lib/connection.ts:91-94`, `usePageSources.ts:99` | On cellular or slow links, `pagesAhead()` drops to `2`. Advancing one page triggers one new fetch every 8–15 s, maximizing RRC tail energy and leaving only ~20 s of buffer before stalling in dead zones. |
| **B3** | **Uncompressed offline downloads & split storage** | `src/domains/reader/services/offline.ts:137`, `pictureCache.ts:137` | `downloadChapter()` fetches `client.imageUrl(page.url)` **without `pageVariant()`** (`?w=&lite=1`), storing raw 1–2 MB original scans (5–10× larger than online WebP). It never reuses pages already in `expo-image`'s `Paths.cache`, and downloads 1 HTTP request per page (`PARALLEL_PAGES = 3`). |
| **B4** | **Single-codec, content-blind transcoding** | `server/shrinkworker.ts:31,40`, `server/shrink.ts:46` | Loads `wasm-vips` with `dynamicLibraries: []` even though `vips-heif.wasm` (3.5 MB) and `vips-jxl.wasm` (1.7 MB) are already copied into the Docker image (`Dockerfile:30`). Uses fixed lossy WebP (`Q=82`/`58`, `effort=2`) without monochrome/noise-clamping awareness or `smart_subsample`. |
| **B5** | **Monolithic tall webtoon strips** | `server/shrinkworker.ts:21`, `VerticalReader.tsx` | Keeps tall webtoon strips (`800 × 9,000+` px) as single files. Delays first visible pixel until the entire strip encodes, downloads, and decodes; allocates `27–90 MB` uncompressed RGBA textures per page (root cause of iPad `backboardd` OOMs). |
| **B6** | **Throughput estimator blind spots** | `src/shared/lib/connection.ts:22,64-72` | Ignores all pages `< 60,000` bytes (`MIN_SAMPLE_BYTES`), meaning well-compressed slices/AVIF pages produce zero telemetry. Conflates RTT/TTFB with throughput (`bytes / total_ms`), lacks packet-loss awareness, and ignores remaining reader buffer time. |
| **B7** | **Late & fragile next-chapter handoff** | `src/app/read/[id].tsx:148,223` | `loadNext()` only triggers when `lastEnd - p.reading <= 3`. If a single request fails during a brief cellular dip, `nextState === 'failed'` permanently suppresses scroll-triggered retries until manual intervention. |
| **B8** | **Unconstrained polling & infinite wakelock** | `src/domains/reader/services/keep.ts:14,48`, `src/app/read/[id].tsx:264` | `KeepOnDeviceWatcher` polls `/api/updates` every 15 min in foreground regardless of cellular/battery state. `activateKeepAwakeAsync` holds the display awake indefinitely (`keepAwake: true` default) with no idle release timeout. |

---

## 3. The Physics of Mobile Battery Drain Under Degraded Networks

Understanding where energy actually goes during mobile reading overturns common engineering intuitions. On a modern smartphone reading over weak cellular, **network access timing dominates raw byte count**, and **radio tail energy often dwarfs CPU image decoding**.

### 3.1 Weak-Signal RF Power Amplification (The Cell-Edge Penalty)

Cellular links operate under closed-loop uplink power control. As Reference Signal Received Power ($\text{RSRP}$) degrades from strong urban coverage (`−80 dBm`) to indoor, rural, or moving-train cell-edge conditions (`−110` to `−120 dBm`), the base station commands the smartphone RF power amplifier (PA) to increase transmit power $P_{\text{TX}}$ exponentially to overcome path loss—routinely saturating at `$+23\text{ dBm}$` (~200 mW radiated RF power, drawing `3–6 W` total modem/PA battery power due to low power-added efficiency at peak output).

Simultaneously, lower Signal-to-Interference-plus-Noise Ratio ($\text{SINR}$) forces lower Modulation and Coding Schemes (MCS) and frequent Hybrid ARQ / TCP retransmissions, collapsing effective throughput $T$. Consequently, **Energy per Bit**:

$$E_{\text{bit}} = \frac{P_{\text{modem}}(\text{RSRP})}{T(\text{SINR})}$$

explodes super-linearly: empirical LTE/5G measurement studies consistently demonstrate a **300%–500% increase in energy per megabyte** between `−80 dBm` and `−110 dBm`, and **2×–3× higher power draw on 5G Non-Standalone (NSA)** at cell edge (where dual connectivity maintains both an LTE anchor and a degraded NR carrier) compared to 4G LTE.

### 3.2 The RRC State Machine & Tail Energy

LTE and 5G NR manage device radios through a Radio Resource Control (RRC) state machine:

```
  [Data Burst]          [Inactivity Timer: 5–12 s]          [Idle Timer]
RRC_CONNECTED (2.0–2.5 W) ────► RRC_TAIL / DRX (0.8–1.2 W) ────► RRC_INACTIVE / RRC_IDLE (0.02–0.05 W)
       ▲                                                                        │
       └──────── Any tiny packet (e.g., 150-byte progress PUT!) resets ─────────┘
```

Whenever *any* packet is sent or received—whether a 300 KB image or a 150-byte JSON `PUT /api/progress/:id`—the modem promotes to `RRC_CONNECTED` and remains in a high-power tail state for $T_{\text{tail}} \in [5, 12]\text{ s}$ after the last packet.

Consider a reader scrolling through a 20-page chapter over $T_{\text{ch}} = 240\text{ s}$ (4 minutes, or 15 chapters/hour) on a `200 KB/s` (`1.6 Mbps`) cell-edge link (`RSRP ≈ −112 dBm`):
- **Trickle + 5-second Progress Sync (Current B1 + B2):** Even if all pages fit into `2.60 MB` (`13.3 s` total active transfer time), firing `PUT /api/progress` every `5 s` and trickle-fetching 1 page every `12 s` keeps $t_{\text{gap}} < T_{\text{tail}}$ continuously. Radio duty cycle hits **100.0%**, burning **245 J** per chapter in radio energy alone—of which **~88% is pure RRC tail waste!**
- **Coalesced Burst-and-Sleep:** Fetching the entire compressed chapter in **one multiplexed burst** (`~13.7 s` active + `10 s` single tail = `23.7 s` total) and piggybacking progress updates onto that burst (plus chapter-end / app-background flushes) drops radio duty cycle to **9.9%** (`46 J` per chapter)—an **81.2% reduction in cellular radio energy** without lowering image quality at all.

### 3.3 Quantitative Energy Model (15.4 Wh / 4,000 mAh Reference Battery)

Modeling all four power sinks on a 4,000 mAh (`3.85 V`, `15.4 Wh = 55,440 J`) smartphone over 1 hour of continuous reading (`15 chapters/hr`, `240 s/chapter`, `200 KB/s` degraded cellular, `RSRP −112 dBm`, `P_active = 2.2 W`, `P_tail = 0.95 W`, `P_idle = 0.03 W`, `T_tail = 10 s`, OLED display at 150 nits `0.85 W` light gutters vs `0.55 W` pure-black OLED gutters):

| Architecture Variant | Wire Data / Ch | Radio Duty Cycle | Radio Energy / Ch | Total Energy / Ch | Modeled Drain (% / hr) | Relative Battery Life |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **1. Unoptimized Raw JPEG + Trickle + Light UI** | 13.10 MB | 100.0% | 312 J | 660 J | **17.9% / hr** | 1.00× (5.6 hrs) |
| **2. ManhuaReader v1.35 Online Lite (5s ping)** | 2.60 MB | 100.0% | 245 J | 477 J | **12.9% / hr** | 1.38× (7.8 hrs) |
| **3. Proposed Online: Burst + Sliced WebP + Coalesced Sync** | 2.67 MB | 9.9% | 46 J | 245 J | **6.6% / hr** | 2.69× (15.1 hrs) |
| **4. Proposed Online: Burst + HW-AVIF + Coalesced Sync** | 2.43 MB | 9.4% | 43 J | 238 J | **6.4% / hr** | 2.77× (15.6 hrs) |
| **5. Proposed Commute Ring Buffer (Wi-Fi Pre-Staged)** | 0.00 MB | 0.0% | 7 J | 199 J | **5.4% / hr** | **3.32× (18.6 hrs)** |

> **Key Takeaway:** Eliminating RRC tail pinning (`Architecture 2 → 3`) cuts hourly battery drain nearly in half (**12.9% → 6.6%/hr**) even before changing the image codec or using offline buffering. Moving transfer onto overnight Wi-Fi+charging (`Architecture 5`) brings total reading drain down to the physical display+scroll floor (**5.4%/hr**—over 18 hours of screen-on reading!).

### 3.4 The Decode-vs-Network Energy Crossover

A crucial battery pitfall is deploying a heavier codec whose client software decoding cost exceeds the network energy saved. Let $\Delta B$ be bytes saved on the wire, $E_{\text{byte}}(\text{net})$ the marginal network receive energy per byte, and $\Delta E_{\text{dec}}(\text{SoC})$ the extra CPU energy to decode the heavier format. Transcoding to a heavier codec is net battery-positive **if and only if**:

$$\Delta B \cdot E_{\text{byte}}(\text{net}) > \Delta E_{\text{dec}}(\text{SoC})$$

- **On devices with Hardware AV1 Decode** (Apple A17 Pro / M3+, Qualcomm Snapdragon 8 Gen 2+, MediaTek Dimensity 9000+, Google Tensor G3+): $\Delta E_{\text{dec}} \approx 0\text{–}3\text{ mJ/page}$, so AVIF wins unconditionally on battery and storage.
- **On older/budget devices running software AV1 (`libdav1d`)** over strong Wi-Fi (`E_byte` very low): decoding 20 complex AVIF pages per chapter at 2.5–3.5× WebP CPU time can cost *more* battery than receiving slightly larger WebP files and causes frame drops during fast flings.
- **Architectural Rule:** Clients MUST advertise their decode capability tier (e.g., `X-MR-Codecs: avif-hw,jxl,webp` vs `X-MR-Codecs: webp`) so the server selects AVIF only when hardware decode is present or when operating on severely bandwidth-constrained/cell-edge links where $\Delta B \cdot E_{\text{byte}}$ dominates.

### 3.5 Display, Wakelock, and Scroll-Thread Power

Once cellular radio waste is eliminated, display and UI rendering account for **75%–85%** of remaining battery drain:
1. **OLED Pure-Black Canvas & Adaptive Night Invert:** Self-emissive OLED pixels draw near-zero current on `#000000`. Using pure black for reader chrome, margins, and virtual gutters saves 30%–50% display power over light themes; offering an optional luminance-preserving dark-paper filter for B&W manga further reduces night-reading drain.
2. **LTPO Adaptive Refresh Silence:** Modern phones (ProMotion / Android LTPO OLED) drop from 120 Hz to `1–10 Hz` whenever no visual frame updates occur. Because readers spend ~80% of session time stationary reading dialogue, the reader must emit **zero background timers, animated spinners, or 4 Hz context updates** while settled.
3. **Activity-Reset Wakelock:** Replacing indefinite `activateKeepAwakeAsync` (`B8`) with a `3–5 minute` inactivity timer that resets on touch/scroll prevents overnight battery depletion if a user falls asleep mid-chapter.

---

## 4. Smarter Compression: Empirical Study on `wasm-vips 0.0.20`

To ground our codec recommendations in hard data rather than general photographic benchmarks, we benchmarked ManhuaReader's own bundled `wasm-vips 0.0.20` (Node 24, `vips.concurrency(2)`, `vips.Cache.max(0)`, matching `server/shrinkworker.ts`) with `dynamicLibraries: ['vips-heif.wasm', 'vips-jxl.wasm']` enabled.

### 4.1 Test Corpus (Four Comic Content Archetypes)

Comic imagery diverges dramatically from natural photography. We generated deterministic, reproducible test fixtures representing the four dominant real-world inputs self-hosted libraries contain:
1. **Clean Digital Color Webtoon (`800 × 4,500` px, `13.7 MB` raw RGBA):** Multi-panel cel-shaded digital art with smooth gradients, dark/light gutters, crisp black outlines, speech bubbles with fine black glyph strokes, and bright red SFX lettering (a severe chroma-subsampling stress test).
2. **Realistic Painterly Color Webtoon (`800 × 4,500` px, pre-compressed JPEG Q88 = `670.5 KB`):** Multi-octave fBm brushwork textures, micro-grain, gradients, ink contours, and speech bubbles—modeling typical scraped webtoon chapters.
3. **Clean Digital B&W Manga (`1,200 × 1,800` px, `8.2 MB` raw RGBA):** Pure monochrome official digital rip with 45° halftone screentone matrices, radial speedlines, hatching, and crisp speech bubbles.
4. **Realistic Scanned B&W Manga (`1,200 × 1,800` px, pre-compressed JPEG Q85 + paper grain = `781.6 KB`):** Traditional tankōbon scanlation containing scanner noise and prior JPEG ringing artifacts.

### 4.2 Benchmark Results — Color Webtoons

#### Table 1A: Clean Digital Color Webtoon (`800 × 4,500`, JPEG Q90 baseline = `586.4 KB`)

| Format & Settings | Size (KB) | % of JPEG Q90 | Encode (ms) | Decode (ms) | PSNR (dB) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| JPEG Q90 (baseline scan) | 586.4 | 100.0% | 42.3 | 42.1 | 41.88 |
| JPEG Q80 progressive | 279.2 | 47.6% | 60.1 | 43.0 | 36.93 |
| **WebP Q82 e=2 (`MR normal`)** | **130.6** | **22.3%** | **74.4** | **66.7** | **38.84** |
| WebP Q82 e=4 `smart_subsample` | 130.2 | 22.2% | 349.8 | 38.4 | 39.00 |
| **WebP Q58 e=2 (`MR lite`)** | **95.4** | **16.3%** | **61.8** | **36.4** | **37.31** |
| WebP Q62 e=4 `smart_subsample` | 97.3 | 16.6% | 318.2 | 35.6 | 37.89 |
| AVIF Q65 e=6 (4:2:0) | 35.0 | 6.0% | **21,662.6** | 179.5 | 39.69 |
| AVIF Q45 e=6 (lite) | 25.4 | 4.3% | **18,880.3** | 192.7 | 39.26 |
| JXL d=2.0 e=5 (balanced) | 197.1 | 33.6% | 773.8 | 93.1 | 41.13 |
| JXL d=3.5 e=5 (lite) | 150.0 | 25.6% | 754.0 | 107.1 | 39.34 |

#### Table 1B: Realistic Painterly Color Webtoon (Pre-JPEG Q88 = `670.5 KB`, `800 × 4,500`)

| Format & Settings | Size (KB) | % of Src JPEG | Encode (ms) | Decode (ms) | PSNR (dB) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **WebP Q82 e=2 (`MR normal`)** | **327.9** | **48.9%** | **111.1** | **76.3** | **38.15** |
| WebP Q82 e=4 `smart_subsample` | 315.3 | 47.0% | 408.7 | 53.7 | 37.72 |
| **WebP Q58 e=2 (`MR lite`)** | **133.1** | **19.8%** | **67.8** | **39.3** | **35.74** |
| WebP Q62 e=4 `smart_subsample` | 136.7 | 20.4% | 349.4 | 40.3 | 35.80 |
| **AVIF Q65 e=1 (fast)** | **280.3** | **41.8%** | **426.0** | **174.8** | **38.55** |
| AVIF Q65 e=2 | 314.0 | 46.8% | 1,021.0 | 169.1 | 39.70 |
| AVIF Q65 e=3 | 275.2 | 41.1% | 1,713.5 | 143.6 | 38.72 |
| **AVIF Q50 e=2 (lite)** | **173.0** | **25.8%** | **910.8** | **186.8** | **36.97** |
| JXL d=1.5 e=4 | 348.7 | 52.0% | 154.4 | 112.0 | 40.28 |
| JXL d=2.5 e=4 (lite) | 211.8 | 31.6% | 107.7 | 82.1 | 37.15 |

### 4.3 Benchmark Results — Black-and-White Manga & Scanner-Noise Clamping

#### Table 2A: Clean Digital B&W Manga (`1,200 × 1,800`, JPEG Q90 baseline = `1,041.8 KB`)

| Format & Settings | Size (KB) | % of JPEG Q90 | Encode (ms) | Decode (ms) | PSNR (dB) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| JPEG Q90 (baseline scan) | 1,041.8 | 100.0% | 27.1 | 18.0 | 39.85 |
| **WebP Q82 e=2 (`MR normal`)** | **611.1** | **58.7%** | **83.8** | **41.2** | **38.81** |
| **WebP Q58 e=2 (`MR lite`)** | **500.9** | **48.1%** | **85.4** | **38.6** | **34.69** |
| **WebP Lossless e=4 (VP8L)** | **13.4** | **1.3%** | **67.1** | **13.4** | **∞ (Lossless)** |
| **JXL Lossless e=5** | **73.1** | **7.0%** | **311.1** | **98.0** | **∞ (Lossless)** |
| AVIF Q65 e=6 (4:2:0) | 86.0 | 8.3% | 17,343.9 | 85.4 | 61.02 |
| JXL d=2.0 e=5 (lossy) | 414.1 | 39.7% | 608.4 | 72.5 | 36.83 |

#### Table 2B: Realistic Scanned B&W Manga (Pre-JPEG Q85 + Paper Grain = `781.6 KB`, `1,200 × 1,800`)

| Format & Pre-Processing | Size (KB) | % of Src JPEG | Encode (ms) | Notes |
| :--- | ---: | ---: | ---: | :--- |
| **WebP Q82 e=2 (Raw, `MR normal`)** | **597.4** | **76.4%** | **88.3** | Retains noisy scanner paper grain |
| **WebP Q58 e=2 (Raw, `MR lite`)** | **418.0** | **53.5%** | **72.0** | Halftone & text ringing visible (`33.78 dB`) |
| WebP Lossless e=4 (Raw) | 1,240.4 | 158.7% | 474.5 | **Catastrophic inflation** due to grain entropy |
| AVIF Q60 e=2 (Raw Grayscale) | 305.2 | 39.0% | 775.3 | −49% vs raw WebP Q82 |
| AVIF Q45 e=2 (Raw Grayscale lite) | 183.2 | 23.4% | 694.3 | −56% vs raw WebP Q58 |
| *Levels-Clamped* Gray WebP Q82 e=2 | 483.4 | 61.8% | 85.0 | −19% free reduction + cleaner whites |
| *Levels-Clamped* Gray WebP Q58 e=2 | 377.4 | 48.3% | 75.0 | −10% vs raw WebP lite |
| *Levels-Clamped* Gray WebP Lossless e=4 | 352.7 | 45.1% | 219.0 | **3.5× smaller** than unclamped lossless! |
| ***Levels-Clamped* Gray AVIF Q55 e=2** | **80.8** | **10.3%** | **684.0** | **7.4× smaller than `MR normal`, 5.2× smaller than `MR lite`!** |
| ***Levels-Clamped* Gray AVIF Q40 e=2** | **77.4** | **9.9%** | **586.0** | Ultra-compact commute/low-bandwidth tier |

### 4.4 Four Engineering Conclusions From the Benchmarks

1. **The Scanner-Noise Clamping Breakthrough:** Traditional B&W manga scans waste 60%–85% of their compressed bitstream encoding invisible `±6` intensity fluctuations in off-white paper (`[240..255]`) and muddy black ink (`[0..20]`). Applying a single linear levels stretch (`v' = clamp((v - 20) * 255 / 216, 0, 255)`) on verified monochrome pages snaps paper backgrounds to pure `255` and ink to pure `0` without touching midtone screentones. Combined with 1-band grayscale AVIF (`Q=55, effort=2`), a `781.6 KB` scan compresses to **`80.8 KB`**—a **9.7× compression ratio over JPEG** and **7.4× over ManhuaReader's current normal WebP**, while *improving* visual contrast on phone displays.
2. **Lossless VP8L Super-Compression for Digital B&W Manga:** On clean digital monochrome rips, lossy DCT codecs fight sharp 1-pixel ink edges and screentone grids, producing `500–611 KB` blurry files. Lossless WebP (VP8L) exploits spatial color-indexing, predictor transforms, and LZ77 backward references to compress the exact same page to **`13.4 KB`** with infinite fidelity and **3× faster client decoding** (`13.4 ms`). Because noisy scans inflate VP8L (`1,240 KB`), a deterministic **entropy / unique-tone pre-check + size comparison** guarantees zero regressions.
3. **The WebAssembly AVIF Effort Cliff Demands a Dual-Pipeline Server:** In `wasm-vips`, `AVIF effort=6` (`17–21 s`) is unusable for synchronous serving (blowing past `WAIT_MS.page = 4,000 ms` and starving the worker). However, `AVIF effort=1–2` runs in `426–1,021 ms` (and `< 150 ms` if an optional native `sharp`/libvips Docker variant is offered). Therefore:
   - **Live On-Demand Path (Sub-150 ms SLA):** Serve WebP (`Q=82`/`62`, `effort=2–3`, `smart_subsample` on high-contrast/text pages) or JXL (`effort=4`, `93–154 ms`) for immediate cache misses, or VP8L for clean digital B&W.
   - **Background Pre-Warm Path (Idle NAS CPU / New Chapter Ingest / Commute Bundles):** Pre-encode `AVIF effort=2` (and levels-clamped grayscale AVIF for B&W) asynchronously on the NAS when chapters arrive or while the reader is 1–2 chapters upstream.
4. **Content-Adaptive Routing Algorithm (`< 2 ms` Overhead):**

```text
function classifyAndEncode(img, want, clientCaps):
  1. Downscale to quantized width step (480 / 720 / 1080 / 1440 px)
  2. Probe chroma saturation (max |R-G|, |G-B| on 1/8th subsampled thumbnail):
     isMono = (99th_percentile_chroma_diff < 6)
  3. If isMono:
       a. Measure background paper noise (stddev of pixels with luma > 235)
       b. If clean digital (noise < 1.5 and unique_luma <= 64):
            try WebP Lossless (VP8L, effort=4) -> use if smaller than lossy fallback
       c. Else (scanned manga):
            convert to 1-band 'b-w'; apply gentle levels clamp [18..238] -> [0..255]
            if (background_job && clientCaps.avifHw): encode Gray AVIF (Q=55/42, effort=2)
            else: encode Gray WebP (Q=80/58, effort=3)
  4. Else (full-color webtoon / manhua):
       a. If (background_job && clientCaps.avifHw):
            encode AVIF (Q=65 normal / Q=48 lite, effort=2)
       b. Else if (clientCaps.jxl && want.quality == 'normal'):
            encode JXL (distance=1.5, effort=4)
       c. Else:
            encode WebP (Q=82 normal / Q=62 lite, effort=3, smart_subsample=true on text/high-contrast)
  5. Byte-size guard: if out.length >= source.length * 0.90 -> serve original
```

---

## 5. Semantic Strip Slicing, Gutter Collapse, and Progressive Delivery

### 5.1 Empirical Benchmark: Monolithic vs. Sliced Vertical Webtoons

A typical vertical webtoon chapter packs 8–20 tall strips (`800 × 6,000` to `800 × 15,000` px). Delivering a monolithic `800 × 9,000` page forces the user to wait for all 9,000 vertical pixels to encode, transmit, and decode before reading the top 800 pixels visible on their phone screen—and allocates a single **27.5 MB** RGBA bitmap (`60–90 MB` on an iPad Pro/mini at 1440 px width!), directly triggering the iOS `backboardd` 3 GB Jetsam restarts documented in ManhuaReader releases 1.27.0 and 1.28.0.

We benchmarked monolithic `800 × 9,000` WebP (`Q=82, effort=4, smart_subsample=true`) vs. six `800 × 1,500` slices on `wasm-vips 0.0.20`:

| Metric | Monolithic `800 × 9,000` | `6 ×` Sliced `800 × 1,500` | Improvement |
| :--- | ---: | ---: | ---: |
| **Total Compressed Size** | 262.4 KB | **261.7 KB** | **−0.27% (zero overhead!)** |
| **First-Viewport Server Encode Time** | 692.6 ms | **120.3 ms** | **5.76× faster TTFB** |
| **Total Server Encode Time (all pixels)** | 692.6 ms | 702.2 ms | +1.4% (negligible) |
| **First-Viewport Client Decode Time** | 97.5 ms | **16.5 ms** | **5.91× faster paint** |
| **First-Viewport Wire Time @ 200 KB/s** | ~1,312 ms | **~218 ms** | **6.0× faster TTFRP** |
| **Per-Item Decoded RGBA RAM / VRAM** | 27.5 MB | **4.6 MB** | **6.0× lower memory** |

Crucially, slicing **did not even increase total file size** (`−0.27%`), because each localized `1,500 px` slice chooses tighter per-slice WebP quantization tables and color distributions rather than compromising across both sunlit outdoor panels and pitch-black night scenes inside a single 9,000 px frame!

### 5.2 Panel-Aware (Gutter-Aligned) Slicing & Virtual Gutter Collapse

Blindly slicing at exact `1,500 px` multiples can cut horizontally across speech bubbles, causing subtle seams if sub-pixel scaling occurs. Instead, the server performs a `< 3 ms` vertical row-variance scan around each candidate cut `y_target ± 350 px`:
1. Compute per-row horizontal luminance variance $\sigma^2(y)$ on a fast 1/4-width grayscale projection.
2. Select the cut row $y^*$ minimizing $\sigma^2(y)$ within the search window (almost always landing cleanly inside a pure-white or pure-black inter-panel gutter).
3. **Virtual Gutter Collapse:** Webtoons routinely insert `300–1,000 px` of solid `#FFFFFF` or `#000000` vertical pacing gaps between dramatic panels. Whenever a contiguous run of $\ge 64$ uniform rows ($\sigma^2 < 1.0$) is detected, the server **crops those rows out of the image slice** and emits a lightweight layout descriptor in the chapter manifest:
   ```json
   { "kind": "gutter", "height": 420, "color": "#000000" }
   ```
   The client renders a zero-byte native `<View>` of that exact height and background color—eliminating **10%–25% of encoded/transmitted/cached/decoded pixels** on vertical webtoons with **100% visual fidelity** and zero OLED power draw on black gutters!

### 5.3 Zero-RTT ThumbHash Placeholders & Emergency Two-Tier Progressive Loading

1. **Inline ThumbHash (~25 bytes/slice):** During chapter scanning or first open, compute a 25-byte base64 ThumbHash for each slice and embed it directly inside `GET /api/chapters/:id` JSON (`< 1.5 KB` extra gzipped per chapter). `expo-image` natively supports `placeholder={{ thumbhash }}`, rendering an instant, accurate color-and-panel-layout preview with **zero extra HTTP requests** while slices arrive.
2. **Emergency Progressive Tier (`< 150 KB/s` or Low Buffer):** When effective throughput drops below `150 KB/s` (EDGE / congested 3G / train fringe) and reader buffer drops under `15 s`, request either a progressive JPEG XL / progressive scan or a `360 px` preview slice (`~15–25 KB`, `< 150 ms` wire time) so dialogue stays legible without halting scroll, upgrading to `720 px` only if the user dwells $> 1.5\text{ s}$ or bandwidth recovers.

---

## 6. Minimal-Storage, Maximum-Resilience Caching: The Sliding-Window Ring Buffer

Users often assume offline-grade resilience requires gigabytes of phone storage. In fact, **bounded predictive caching + aggressive behind-the-reader eviction** yields 2–3 hours of completely offline, zero-latency reading in **under 35 MB**.

### 6.1 Fixing the Storage Bloat in Offline Downloads (`B3`)

First, offline chapters in `src/domains/reader/services/offline.ts` must stop downloading raw full-resolution scans and instead negotiate **device-fitted compressed variants** (matching the phone's screen width step and user's offline quality preference: `Compact` = `720 px` WebP/AVIF lite, `Balanced` = `1080 px` normal, `Original` = raw scan).

Second, **unify `Paths.cache` (`expo-image`) and `Paths.document/chapters` (`offline.ts`)** behind a single SQLite-indexed, content-addressed **Unified Media Store**:
- Every page/slice is stored once on disk keyed by `sha256(chapter_version, slice_index, width, codec, quality)`.
- Each blob carries two reference flags: `pinned` (explicit user offline download) and `ring_rank` (ephemeral sliding-window cache).
- Viewing an online chapter and later tapping "Save Offline" promotes the existing files via a metadata flag update (**0 bytes re-downloaded, 0 duplicate disk writes**).

### 6.2 The Sliding-Window "Commute Ring Buffer"

Instead of only caching *behind* the user (`KEEP_CHAPTERS = 3` already-read chapters in `pictureCache.ts`) or forcing manual downloads, introduce an automatic, strictly budget-capped **Commute Ring Buffer** (default budget `S_ring = 100 MB`, configurable `50–250 MB`):

1. **Active Series Selection:** Rank the reader's `Continue Reading` series by recency and session frequency (top $M = 3\text{–}5$ active series).
2. **Velocity-Scaled Look-Ahead ($K_m$):** Allocate $K_m \in [2, 5]$ unread chapters ahead per active series proportional to the user's personal reading pace (e.g., if a user reads 4 chapters/day of Series A and 1 chapter/week of Series B, stage 4–5 chapters for A and 2 for B).
3. **Conveyor-Belt ("Read-and-Release") Eviction:**
   - Keep **only $N - 1$** (1 chapter behind the current reading position) for quick back-scroll.
   - As soon as chapter $N$ completes and chapter $N + 1$ opens, **evict chapter $N - 2$ immediately** (not after 7 days as in `TIDY_AFTER_MS`), freeing its budget to stage chapter $N + K_m + 1$ at the next Wi-Fi window.

#### Table 3: Client Storage Footprint for 12 Unread Chapters (3 Active Series × 4 Chapters = ~2–3 Hours Offline Reading)

| Storage Strategy (20 pages/ch color webtoon; 24 pages/ch B&W manga) | Per Chapter | 12-Chapter Commute Buffer | % of 128 GB Phone | vs. Current Offline |
| :--- | ---: | ---: | ---: | ---: |
| **Current ManhuaReader Offline (Raw JPEG `670.5 KB/pg`)** | 13.10 MB | **157.1 MB** | 0.123% | 1.0× (baseline) |
| Current ManhuaReader Online Cache (WebP Q82 `327.9 KB/pg`) | 6.40 MB | 76.9 MB | 0.060% | 2.0× smaller |
| **Ring Buffer: Color Webtoon (`WebP Q62 + sharpYUV`, `136.7 KB/pg`)** | **2.67 MB** | **32.0 MB** | **0.025%** | **4.9× smaller** |
| **Ring Buffer: Color Webtoon (`AVIF Q50 + gutter-collapse`, est. `115 KB/pg`)** | **2.25 MB** | **27.0 MB** | **0.021%** | **5.8× smaller** |
| **Ring Buffer: Scanned B&W Manga (`Levels + Gray AVIF Q55`, `80.8 KB/pg`)** | **1.89 MB** | **22.7 MB** | **0.018%** | **6.9× smaller** |
| **Ring Buffer: Clean Digital B&W Manga (`VP8L Lossless`, `13.4 KB/pg`)** | **0.31 MB** | **3.8 MB** | **0.003%** | **41.3× smaller** |

With **just 32 MB** of rotating client storage (less than one-sixth of ManhuaReader's current `200 MB` cache ceiling), a commuter carries **2–3 full hours** of zero-latency, zero-cellular-drain reading across three series at all times.

### 6.3 Opportunistic Wi-Fi + Charging Pre-Staging (Zero Battery Tax)

To keep the Ring Buffer full without ever waking the cellular modem or draining battery (`B8`):
- **Android (Jetpack `WorkManager`):** Register a periodic/unique `CoroutineWorker` constrained with `NetworkType.UNMETERED`, `requiresCharging = true` (or `requiresBatteryNotLow = true` when on home Wi-Fi), and `requiresStorageNotLow = true`.
- **iOS (`BGTaskScheduler` + Discretionary `URLSession`):** Schedule a `BGProcessingTaskRequest` (`requiresNetworkConnectivity = true`, `requiresExternalPower = true`) to query the tiny `/api/continue` + `/api/updates` delta manifest, then hand the chapter-pack download URLs to an out-of-process `URLSessionConfiguration.background` with `isDiscretionary = true`. iOS's Duet Activity Scheduler automatically executes the transfer overnight while plugged in on Wi-Fi—surviving app suspension and imposing **zero perceived battery cost**.
- **Eliminate Foreground Cellular Polling:** Retire the 15-minute `setInterval` in `KeepOnDeviceWatcher` (`keep.ts:48`) when on cellular; run a single coalesced check on foreground launch (Wi-Fi only, or user-initiated pull-to-refresh).

---

## 7. Resilient Transport, Chapter-Pack Streaming, and Buffer-Driven ABR

When the user reads beyond their Commute Ring Buffer over a bad live connection, four transport and scheduling upgrades prevent stalls and collapse radio duty cycle.

### 7.1 HTTP/3 (QUIC) + Connection Migration at the Reverse Proxy

ManhuaReader deployments use Caddy, Cloudflare Tunnel, or nginx in front of Node.js (`docs/internet.md`). Over cellular networks experiencing **2%–15% packet loss** and frequent Wi-Fi↔5G or cell-tower handoffs:
- **HTTP/2 over TCP** multiplexes multiple page streams onto a single ordered byte stream. One lost packet stalls *every* concurrent page download until retransmission completes (TCP Head-of-Line blocking). Furthermore, any IP/NAT change during a handover invalidates the TCP 4-tuple, incurring 2–3 RTTs of TCP+TLS reconnection latency.
- **HTTP/3 over QUIC** provides independent transport streams (packet loss on slice 3 never stalls slice 1), 0-RTT/1-RTT cryptographic resumption, and **Connection Migration** via persistent Connection IDs (CIDs)—maintaining up to **50%–55% higher throughput retention under 10%–15% packet loss** and near-zero handover interruptions.
- **Deployment Action:** Document and enable HTTP/3 (`Alt-Svc` + UDP/443 forwarding in Caddy/nginx or QUIC mode in `cloudflared`) in `docs/internet.md` and `deploy/truenas-compose.yaml`.

### 7.2 Resumable Chapter-Pack Streaming (`GET /api/chapters/:id/pack`)

Fetching 30 individual pages/slices across a `350 ms` RTT lossy link incurs 30 HTTP request/response lifecycles, repeated header/auth overhead, and multiple RTT stalls when `PARALLEL_PAGES = 3`.

We propose an optional streaming binary container endpoint:
```http
GET /api/chapters/:id/pack?w=720&q=lite&fmt=webp&from=0
Accept-Ranges: bytes
Content-Type: application/x-manhua-pack
```
**Wire Format (Zero-Copy, Stream-Parseable, Range-Resumable):**
1. **Header (`16 bytes`):** Magic `MRPK`, version `1`, slice count $N$, total byte length.
2. **Slice Table (`N × 12 bytes`):** `[slice_index: u16, flags/codec: u16, offset: u32, length: u32]`.
3. **Concatenated Compressed Slices:** Slice 0, Slice 1, …, Slice $N-1$ streamed sequentially in reading order (with on-the-fly fallback to `shrinker` if not yet cached).

**Why this excels on bad internet:**
- **1 RTT for the entire chapter:** Eliminates 29+ request round-trips.
- **Progressive Mid-Stream Rendering:** The client parses the framing headers as chunks arrive, writing Slice 0 to the Unified Media Store and rendering it immediately while Slices 1–20 continue streaming on the same burst.
- **Exact Byte-Level Resume After Tunnel Blackouts:** If the connection drops at byte `814,200` (halfway through Slice 9), the client reconnects with `Range: bytes=814200-` and resumes from the exact byte without re-downloading Slices 0–8!
- **Perfect Burst-and-Sleep Geometry:** Downloads an entire chapter in one saturated burst (`4–12 s`), then closes/idles the radio for the next `3–4 minutes`.

### 7.3 Coalescing `ProgressSaver` (`B1` Fix)

> **Changed in 1.43.2.** The place is on the device within 300 ms. On Wi-Fi and the web it goes to the server 300 ms after the last movement (every 3 s at least while moving) instead of every 60 s. A finished chapter, leaving the reader and going to the background send at once on every connection, also for chapters read from the device. The rule for mobile data below stands: mid-chapter places never wake the radio.

To break the 5-second cellular radio-pinning pathology:
1. **Immediate Local Persistence:** Write `(chapterId, page, offset, completed, updatedAt)` locally to fast device storage (SQLite / AsyncStorage) on every throttled scroll checkpoint (`~2 s`)—zero network traffic, zero risk of losing place on crash.
2. **Coalesced Network Sync:** Flush pending progress to `PUT /api/progress/:id` **only** when:
   - The app is already sending a network request (piggybacking inside the active RRC window!), OR
   - A chapter is completed, OR
   - The reader screen closes or `AppState` leaves `'active'`, OR
   - On Wi-Fi only, at a relaxed `60 s` heartbeat.
   - **Never wake a sleeping cellular radio solely for mid-chapter progress while reading an offline/cached chapter.**

### 7.4 Buffer-Driven Adaptive Bitrate (ABR) & Burst Scheduler (`B2`, `B6`, `B7` Fixes)

Replace ManhuaReader's 2-state byte-threshold heuristic (`connection.ts`) with a **Buffer-Occupancy ABR Controller** modeled after MPEG-DASH's BOLA algorithm, adapted for vertical scroll reading:

1. **Decoupled Network Telemetry (Fixing `MIN_SAMPLE_BYTES = 60_000`):**
   - Lower minimum sample size to `8,000` bytes so compressed slices and B&W VP8L pages always feed the estimator.
   - Separate **TTFB / RTT** (`t_first_byte - t_req_start`) from **Body Throughput** (`bytes / (t_end - t_first_byte)`), tracked via a **Harmonic Mean over the last 5 samples** (resistant to transient 5G spikes, unlike arithmetic EMA).
   - Track recent **Error/Retry Rate** $r_{\text{err}}$ as a cross-platform proxy for poor RSRP/packet loss (no restricted iOS telephony APIs required).

2. **Buffer-Time Estimation ($T_{\text{buf}}$):**
   Measure the user's rolling reading velocity $v_{\text{read}}$ (pixels/second, clamped to `[80, 1200] px/s`, default `250 px/s`). Compute how many seconds of unread pixels are already cached locally ahead of the viewport:
   $$T_{\text{buf}} = \frac{\text{cached\_pixels\_ahead}}{v_{\text{read}}}$$

3. **Hysteretic Burst-and-Sleep State Machine:**

| Buffer State | Condition | Quality Tier | Radio / Fetch Action |
| :--- | :--- | :--- | :--- |
| **SLEEP (Full)** | $T_{\text{buf}} \ge 150\text{ s}$ | — | **0 network calls.** Let cellular modem drop to `RRC_IDLE`. |
| **BURST (Refill)** | $T_{\text{buf}} < 45\text{ s}$ (hysteresis!) | Adaptive (`normal` if $B > 450\text{ KB/s}$ & Wi-Fi; `lite` on cellular/slow) | Open **one burst** (Chapter Pack or batch of 8–12 slices) until $T_{\text{buf}} \ge 180\text{ s}$; piggyback pending progress sync. |
| **PANIC (Imminent Stall)** | $T_{\text{buf}} < 12\text{ s}$ | `ultra-lite` (`480–720 px`, `Q=45`, or `360 px` preview) | `AbortController.abort()` any non-immediate prefetch; fetch immediate next 2 slices at maximum priority; render ThumbHash instantly. |
| **DEFER (Blackout / Severe Loss)** | $r_{\text{err}} > 0.4$ and $T_{\text{buf}} > 20\text{ s}$ | — | Exponential backoff (`2 s → 5 s → 15 s`) + immediate wake on `expo-network` reachability change (avoids burning cell-edge TX power retrying into a tunnel!). |

*Since 1.52.0 PANIC does this only on a connection measured below 400 kB/s. Every chapter opens with an empty buffer, so on a good connection it used to mean two light pictures at a time; there it now fetches a full burst at the usual quality.*

4. **Early Cross-Chapter Manifest Prefetch (`B7` Fix):** Trigger `loadNext()` at **50% progress** of the current chapter (not 3 pages from the end) and subscribe to `expo-network` connectivity restoration to automatically clear transient `nextState = 'failed'` states.

---

## 8. Extending Resilience Across E-Books (EPUB/PDF) and Audiobooks

Because ManhuaReader serves comics alongside EPUBs, PDFs, and audiobooks (`server/bookroutes.ts`), the same design principles yield immediate cross-media wins with tiny storage footprints:

- **EPUBs (`EpubView.tsx`):** Average text-only EPUBs are `0.5–3.0 MB`. Rather than streaming individual XHTML resources over flaky links, download and cache the entire active EPUB locally on first open (with `Range` resume), pre-compress via Brotli/gzip when served unpacked, and persist `epub.js` location indices in the unified cache. One-time cost: `< 3 MB` for 10+ hours of 100% offline, zero-radio reading.
- **PDFs (`PdfView.tsx`):** ManhuaReader already uses `pdfjs-dist` with `disableAutoFetch: true` and HTTP `Range` requests—excellent for RAM. On high-RTT mobile links (`> 200 ms`), default `64 KB` pdf.js range chunks suffer severe RTT multiplication. Increasing `rangeChunkSize` to `262144`–`524288` bytes (`256–512 KB`) and backing range fetches with a small LRU local disk chunk cache eliminates re-fetching on page flips and cuts RTT overhead by 4–8×.
- **Audiobooks (`server/media.ts`, `listen/[id].tsx`):** Many self-hosted audiobooks are `128–192 kbps` MP3/M4B (`58–86 MB/hr`). Transcoding spoken narration server-side (on demand or background cached) to **Opus `24–32 kbps` mono VBR** (`10.8–14.4 MB/hr`) is perceptually transparent for voice while shrinking transfer and commute-buffer storage by **5×–6×**. Buffering the next 2 hours of an active audiobook in the Commute Ring Buffer costs only **`22–28 MB`** and lets the cellular radio stay completely off during playback!

---

## 9. Phased Implementation Roadmap for ManhuaReader

To maximize real-world impact per engineering hour while preserving ManhuaReader's zero-dependency server philosophy and backward compatibility with older clients:

### Phase 0 — Immediate High-ROI Fixes (Client-Only, Zero Protocol Changes)
1. **Break the 5-Second Radio Pin (`progress.ts`):** Persist progress locally on throttle (`2 s`); coalesce network `PUT /api/progress/:id` to chapter completion, reader close/background, active prefetch bursts, or `60 s` on Wi-Fi only. *Est. impact: −40% to −50% cellular reading battery drain immediately.*
2. **Compressed Offline Downloads (`offline.ts`):** Pass `pageVariant()` into `downloadChapter()` with user-selectable `Compact` / `Balanced` / `Original` offline quality; check `Image.getCachePathAsync()` to copy cached pages before hitting the network. *Est. impact: 5× smaller offline storage.*
3. **Activity-Reset Wakelock & Early Next-Chapter Load (`src/app/read/[id].tsx`, `keep.ts`):** Release `keepAwake` after `4 min` of touch/scroll inactivity; trigger `loadNext()` at 50% chapter progress with auto-retry on network restore; gate `KeepOnDeviceWatcher` 15-min polling to Wi-Fi only.
4. **Fix Throughput Estimator (`connection.ts`):** Lower `MIN_SAMPLE_BYTES` to `8,000` and switch from 2-page trickle to burst prefetching (`batch = 8 slices` when `remaining <= 3`).

### Phase 1 — Smarter Server Compression & Slicing (`server/shrink.ts`, `shrinkworker.ts`, `chapters.ts`)
1. **Content-Adaptive B&W Pipeline:** Add the `< 2 ms` monochrome/noise probe, VP8L lossless routing for clean digital B&W, and linear levels clamping (`[18..238] → [0..255]`) for scanned B&W manga.
2. **Gutter-Aligned Strip Slicing & Virtual Gutter Collapse:** Slice tall pages (`height > 2,200 px`) at minimum-variance gutter rows into `~1,500 px` tiles and emit `{ kind: 'gutter', height, color }` descriptors for uniform blank bands `>= 64 px`.
3. **Inline ThumbHash Placeholders:** Store 25-byte ThumbHash strings in SQLite alongside page dimensions and pass them to `expo-image`'s `placeholder={{ thumbhash }}`.
4. **Dual-Pipeline AVIF/JXL:** Enable `vips-heif.wasm` (`effort=2` background pre-warm only, never synchronous on-demand!) and negotiate via `X-MR-Codecs` / `Accept` header based on client hardware AV1 support.

### Phase 2 — Commute Ring Buffer & Opportunistic OS Scheduling
1. **Unified Content-Addressed Media Store:** Merge online cache and offline storage under a single SQLite-indexed blob store with `pinned` + `ring_rank` reference flags and conveyor-belt (`N − 2`) eviction.
2. **OS-Constrained Background Pre-Staging:** Add `WorkManager` (`UNMETERED` + `CHARGING`) on Android and `BGProcessingTask` + discretionary background `URLSession` on iOS to silently maintain `2–5` next chapters across top active series within a strict `100 MB` budget.

### Phase 3 — Resilient Transport & Chapter-Pack Streaming
1. **HTTP/3 (QUIC) Edge Guide & Compose Defaults:** Enable QUIC/HTTP/3 in `docs/internet.md` proxy configs and `cloudflared` tunnel templates.
2. **Resumable Chapter-Pack Endpoint (`GET /api/chapters/:id/pack`):** Implement length-prefixed binary streaming with HTTP `Range` resume for 1-RTT chapter bursts and instant mid-stream rendering.
3. **Buffer-Driven ABR State Machine:** Wire scroll velocity + cached pixel horizon into the full SLEEP / BURST / PANIC / DEFER controller.

---

## 10. Constraints, Risks, and Trade-Offs

- **NAS / Docker Resource Envelope:** `wasm-vips` runs inside WebAssembly whose linear memory can grow but never shrink back to the OS (`server/shrinkworker.ts`). Loading `vips-heif.wasm` + `vips-jxl.wasm` increases worker RSS by `~40–80 MB`; keeping a **dedicated recycled background worker** (periodically restarted after e.g. 500 background encodes) bounds long-term NAS RAM usage while leaving the primary WebP worker ultra-light. For multi-user NAS boxes with strong CPUs, offering an optional native `sharp`/libvips image tag cuts AVIF encode times by 4×–8×.
- **Levels-Clamping Guardrails:** Aggressive black/white clamping can wash out intentional soft pencil-wash shading or sepia/colored bonus inserts. Therefore, levels clamping MUST run *only* when chroma saturation confirms true grayscale (`99th_pct_chroma < 6`) AND histogram bimodality confirms white paper margins (`top 10% luma > 238`), keeping a conservative clamp window (`[18..238]`) and offering an explicit "Original Scans (`Best`)" bypass.
- **iOS/Android Background Execution Limits:** iOS `BGProcessingTask` timing is strictly heuristic-driven by the OS (Duet) and is not guaranteed to fire if the user force-quits the app. Designing the Commute Ring Buffer so that **foreground Wi-Fi launches also opportunistically top up 1–2 chapters in a single burst** ensures reliability even if OS background windows are throttled.
- **Privacy & Security Preservation:** All proposed optimizations preserve ManhuaReader's self-hosted privacy guarantees (`docs/privacy.md`): reading velocity and active series ranking stay strictly between the reader's device and their own server; Chapter-Pack endpoints enforce the exact same short-lived media/bearer token and 18+ visibility checks as single-page routes.

---

## References & Technical Basis

1. **Qian, F., Wang, Z., Gerber, A., Mao, Z., Sen, S., & Spatscheck, O.** *"Profiling Resource Usage for Mobile Applications: A Cross-Layer Approach"* (ACM MobiSys 2011) & *"Characterizing Radio Resource Allocation for 3G/LTE Networks"* (ACM IMC). Foundational characterization of cellular RRC inactivity timers and tail energy dominance.
2. **Hailu, S., Lema, M. A., et al.** *"RRC State Handling for 5G"* (IEEE Communications Magazine). Analysis of 5G `RRC_INACTIVE` vs `RRC_CONNECTED` signaling and power transitions.
3. **Narayanan, A., et al.** *"A First Look at Commercial 5G Performance on Smartphones"* (WWW 2020) & UCSD/IEEE cellular RSRP-to-power empirical studies quantifying the 300%–500% cell-edge energy-per-bit penalty and 5G NSA power overhead.
4. **IETF RFC 9000 & RFC 9114:** *QUIC: A UDP-Based Multiplexed and Secure Transport* and *HTTP/3*. Stream independence, 0-RTT resumption, and Connection ID (CID) migration across network handoffs.
5. **Spiteri, K., Urgaonkar, R., & Sitaraman, R. K.** *"BOLA: Near-Optimal Bitrate Adaptation for Online Videos"* (IEEE INFOCOM 2016 / IEEE/ACM ToN). Lyapunov buffer-occupancy-driven ABR control adapted here to scroll-velocity reading buffers.
6. **ISO/IEC 18181 (JPEG XL) & AOMedia AV1 Image File Format (AVIF) Specifications; `libvips` / `wasm-vips` 0.0.20 Documentation.** Modular/VarDCT transforms, Butteraugli perceptual distance, `libwebp` VP8L lossless & `smart_subsample` (`-sharp_yuv`).
7. **Apple Developer Documentation (`BGProcessingTaskRequest`, `URLSessionConfiguration.isDiscretionary`) & Android Jetpack `WorkManager` (`Constraints.NetworkType.UNMETERED`, `setRequiresCharging`).** Platform-sanctioned zero-battery-tax opportunistic background transfers.
8. **ManhuaReader v1.35.0 Source Code & Release Logs:** `server/shrink.ts`, `server/shrinkworker.ts`, `server/routes/chapters.ts`, `server/http.ts`, `src/domains/reader/services/{progress,offline,pictureCache,pageSource,keep}.ts`, `src/shared/lib/connection.ts`, `src/app/read/[id].tsx`, `docs/releases/{1.27.0,1.28.0,1.34.0}.md`.
