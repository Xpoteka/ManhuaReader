/**
 * Off-main-thread image processor powered by wasm-vips (shrink.ts, docs/resilient-reading-paper.md §4–5).
 *
 * Supports two worker modes configured via `workerData.codecs`:
 * - fast (default, `dynamicLibraries: []`): minimal WASM RSS for live WebP/VP8L conversion & layout analysis.
 * - extended (`dynamicLibraries: ['vips-heif.wasm', 'vips-jxl.wasm']`): spawned lazily for AVIF/JXL encoding
 *   and recycled periodically by Shrinker so WebAssembly linear memory never grows unbounded on a 1 GB NAS.
 *
 * Operations:
 * - `kind: 'convert'`: crop (for sliced tall strips), downscale, <2 ms content classifier (clean digital B&W
 *   -> VP8L lossless; scanned B&W -> 1-band grayscale + conservative levels clamping [18..238] -> [0..255];
 *   color -> smart_subsample on high-contrast/text pages, or AVIF/JXL when requested).
 * - `kind: 'analyze'`: computes per-page or per-slice 25-byte ThumbHash + gutter-aligned vertical slices &
 *   virtual collapsed gutters for tall strips (`height > SLICE_MIN_HEIGHT`).
 */
import { parentPort, workerData } from 'node:worker_threads';

import { computeRowStats, type PageSlice, planSlices, SLICE_MIN_HEIGHT } from './slice.ts';
import { rgbaToThumbHashBase64 } from './thumbhash.ts';

type Img = {
  width: number;
  height: number;
  bands: number;
  writeToBuffer(s: string, o?: Record<string, unknown>): Uint8Array;
  webpsaveBuffer(o?: Record<string, unknown>): Uint8Array;
  heifsaveBuffer(o?: Record<string, unknown>): Uint8Array;
  jxlsaveBuffer(o?: Record<string, unknown>): Uint8Array;
  writeToMemory(): Uint8Array;
  colourspace(space: string): Img;
  crop(left: number, top: number, width: number, height: number): Img;
  linear(a: number, b: number): Img;
  cast(fmt: string): Img;
  bandjoin(v: number): Img;
  extractBand(band: number, opts?: { n?: number }): Img;
  resize(scale: number, opts?: Record<string, unknown>): Img;
  copyMemory(): Img;
  delete(): void;
};

type Vips = {
  Image: {
    thumbnailBuffer(d: Uint8Array, w: number, o?: Record<string, unknown>): Img;
    newFromBuffer(d: Uint8Array): Img;
  };
  concurrency(n?: number): number;
  Cache: { max(n: number): void };
};

export type OutputFormat = 'webp' | 'avif' | 'jxl';

type ConvertJob = {
  kind?: 'convert';
  id: number;
  data: Uint8Array;
  width: number;
  quality: number;
  cover?: boolean;
  crop?: { y: number; h: number };
  format?: OutputFormat;
};

type AnalyzeJob = {
  kind: 'analyze';
  id: number;
  data: Uint8Array;
};

type WorkerJob = ConvertJob | AnalyzeJob;

type ImageStats = {
  isMono: boolean;
  paperWhiteFrac: number;
  paperNoise: number;
  uniqueTones: number;
  highContrastEdges: number;
};

const port = parentPort!;
const extended = !!(workerData as { extended?: boolean } | null)?.extended;

function toRgba(img: Img): { rgba: Uint8Array; w: number; h: number } {
  const srgb = img.bands < 3 ? img.colourspace('srgb') : img;
  let rgbaImg = srgb;
  try {
    if (srgb.bands === 3) rgbaImg = srgb.bandjoin(255);
    else if (srgb.bands > 4) rgbaImg = srgb.extractBand(0, { n: 4 });
    return { rgba: rgbaImg.writeToMemory(), w: rgbaImg.width, h: rgbaImg.height };
  } finally {
    if (rgbaImg !== srgb) rgbaImg.delete();
    if (srgb !== img) srgb.delete();
  }
}

/** Computes a 25-byte base64 ThumbHash for an image (downscaled to <= 64 px max side). */
function thumbHashOf(img: Img): string {
  const maxSide = Math.max(img.width, img.height);
  const scale = maxSide > 48 ? 48 / maxSide : 1;
  const tiny = scale < 1 ? img.resize(scale) : img;
  try {
    const { rgba, w, h } = toRgba(tiny);
    return rgbaToThumbHashBase64(w, h, rgba);
  } finally {
    if (tiny !== img) tiny.delete();
  }
}

/** Fast (< 2 ms) content probe on a <= 96 px wide preview to route compression intelligently. */
function analyzeContent(img: Img): ImageStats {
  const scale = img.width > 96 ? 96 / img.width : 1;
  const small = scale < 1 ? img.resize(scale) : img;
  const srgb = small.bands < 3 ? small.colourspace('srgb') : small;
  try {
    const px = srgb.writeToMemory();
    const w = srgb.width;
    const h = srgb.height;
    const bands = srgb.bands;
    const total = w * h;
    if (total === 0) return { isMono: false, paperWhiteFrac: 0, paperNoise: 0, uniqueTones: 256, highContrastEdges: 0 };

    let chromatic = 0;
    let whiteCount = 0;
    let whiteSum = 0;
    let whiteSum2 = 0;
    let edges = 0;
    const buckets = new Uint8Array(64);
    let prevLuma = 0;

    for (let i = 0; i < total; i++) {
      const o = i * bands;
      const r = px[o];
      const g = bands >= 3 ? px[o + 1] : r;
      const b = bands >= 3 ? px[o + 2] : r;
      const chroma = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
      if (chroma >= 8) chromatic++;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      buckets[l >> 2] = 1;
      if (l >= 230) {
        whiteCount++;
        whiteSum += l;
        whiteSum2 += l * l;
      }
      if (i % w > 0 && Math.abs(l - prevLuma) > 60) edges++;
      prevLuma = l;
    }

    let uniqueTones = 0;
    for (let k = 0; k < 64; k++) uniqueTones += buckets[k];
    const paperWhiteFrac = whiteCount / total;
    const paperMean = whiteCount ? whiteSum / whiteCount : 255;
    const paperNoise = whiteCount > 16 ? Math.sqrt(Math.max(0, whiteSum2 / whiteCount - paperMean * paperMean)) : 0;
    return {
      isMono: img.bands === 1 || chromatic / total < 0.01,
      paperWhiteFrac,
      paperNoise,
      uniqueTones,
      highContrastEdges: edges / total,
    };
  } finally {
    if (srgb !== small) srgb.delete();
    if (small !== img) small.delete();
  }
}

function encodeContentAdaptive(img: Img, job: ConvertJob): { out: Uint8Array; type: string } {
  const fmt: OutputFormat = job.format ?? 'webp';
  const stats = job.cover ? null : analyzeContent(img);

  // 1. Clean digital B&W manga -> try VP8L lossless (up to 45x smaller + 3x faster decode + zero artifacts)
  if (stats?.isMono && stats.paperNoise < 1.8 && stats.uniqueTones <= 48 && fmt === 'webp') {
    const lossless = img.webpsaveBuffer({ lossless: true, effort: 4, strip: true });
    if (lossless.length < job.data.length * 0.65) {
      return { out: lossless, type: 'image/webp' };
    }
  }

  // 2. Scanned B&W manga with noisy off-white paper -> 1-band grayscale + conservative levels clamp [18..238] -> [0..255]
  let target = img;
  let ownedTarget = false;
  if (stats?.isMono && stats.paperWhiteFrac >= 0.12 && stats.paperNoise >= 1.8) {
    const gray = img.bands === 1 ? img : img.colourspace('b-w');
    const gain = 255 / (238 - 18);
    const stretched = gray.linear(gain, -18 * gain);
    target = stretched.cast('uchar');
    ownedTarget = true;
    stretched.delete();
    if (gray !== img) gray.delete();
  }

  try {
    if (fmt === 'avif' && extended) {
      const avifQ = stats?.isMono ? (job.quality <= 50 ? 40 : 55) : job.quality <= 50 ? 45 : job.quality <= 65 ? 55 : 65;
      return { out: target.heifsaveBuffer({ Q: avifQ, compression: 'av1', effort: 2, strip: true }), type: 'image/avif' };
    }
    if (fmt === 'jxl' && extended) {
      const distance = job.quality <= 50 ? 3.0 : job.quality <= 65 ? 2.2 : 1.5;
      return { out: target.jxlsaveBuffer({ distance, effort: 4, strip: true }), type: 'image/jxl' };
    }
    const useSharpYuv = !stats?.isMono && (stats?.highContrastEdges ?? 0) > 0.06;
    const effort = stats?.isMono ? 3 : 2;
    return {
      out: target.webpsaveBuffer({ Q: job.quality, effort, smart_subsample: useSharpYuv, strip: true }),
      type: 'image/webp',
    };
  } finally {
    if (ownedTarget) target.delete();
  }
}

function make(vips: Vips, job: ConvertJob): { out: Uint8Array; type: string } {
  if (job.crop) {
    const raw = vips.Image.newFromBuffer(job.data);
    const full = raw.copyMemory();
    raw.delete();
    let cropped: Img | null = null;
    let resized: Img | null = null;
    let mat: Img | null = null;
    try {
      const y = Math.max(0, Math.min(job.crop.y, full.height - 1));
      const h = Math.max(1, Math.min(job.crop.h, full.height - y));
      cropped = full.crop(0, y, full.width, h);
      if (job.width > 0 && cropped.width > job.width) {
        resized = cropped.resize(job.width / cropped.width);
      }
      mat = (resized ?? cropped).copyMemory();
      return encodeContentAdaptive(mat, job);
    } finally {
      mat?.delete();
      resized?.delete();
      cropped?.delete();
      full.delete();
    }
  }

  // as wide as asked at most (a tall strip stays as tall as it needs: the height doesn't limit it)
  let options: Record<string, unknown> = { height: 10_000_000, size: 'down' };
  if (job.cover) {
    // a cover taken from a webtoon's first page is a strip many times taller than wide: its top, as a cover
    const head = vips.Image.newFromBuffer(job.data);
    const tall = head.height > head.width * 1.8;
    head.delete();
    if (tall) options = { height: Math.round(job.width * 1.5), crop: 'low', size: 'down' };
  }
  const thumb = vips.Image.thumbnailBuffer(job.data, job.width, options);
  // Materialize in RAM so content classification + multi-pass encoding never exhaust libvips's sequential stream
  const img = thumb.copyMemory();
  thumb.delete();
  try {
    return encodeContentAdaptive(img, job);
  } finally {
    img.delete();
  }
}

function analyze(vips: Vips, job: AnalyzeJob): { thumbhash: string; slices: PageSlice[] | null } {
  const raw = vips.Image.newFromBuffer(job.data);
  const full = raw.copyMemory();
  raw.delete();
  try {
    const w = full.width;
    const h = full.height;
    const thumbhash = thumbHashOf(full);
    if (h <= SLICE_MIN_HEIGHT) {
      return { thumbhash, slices: null };
    }
    // Downscale horizontally to <= 160 px (and vertically keeping ~1:4 precision) for ultra-fast row variance scan
    const scaleX = w > 160 ? 160 / w : 1;
    const scaleY = h > 3000 ? 1500 / h : Math.min(0.5, scaleX);
    const scan = full.resize(scaleX, { vscale: scaleY });
    const srgb = scan.bands < 3 ? scan.colourspace('srgb') : scan;
    let slices: PageSlice[] | null = null;
    try {
      const px = srgb.writeToMemory();
      const stats = computeRowStats(px, srgb.width, srgb.height, srgb.bands);
      slices = planSlices(h, stats);
    } finally {
      if (srgb !== scan) srgb.delete();
      scan.delete();
    }
    if (slices) {
      for (const s of slices) {
        if (s.kind !== 'img') continue;
        const part = full.crop(0, s.y, w, s.h);
        try {
          s.thumbhash = thumbHashOf(part);
        } finally {
          part.delete();
        }
      }
    }
    return { thumbhash, slices };
  } finally {
    full.delete();
  }
}

try {
  const mod = (await import('wasm-vips')) as unknown as { default: (o?: Record<string, unknown>) => Promise<Vips> };
  const vips = await mod.default({
    dynamicLibraries: extended ? ['vips-heif.wasm', 'vips-jxl.wasm'] : [],
  });
  // two threads for one picture, nothing kept in memory between pictures: a NAS has other things to do
  vips.concurrency(2);
  vips.Cache.max(0);
  port.on('message', (job: WorkerJob) => {
    try {
      if (job.kind === 'analyze') {
        const result = analyze(vips, job);
        port.postMessage({ id: job.id, layout: result });
      } else {
        const { out, type } = make(vips, job);
        port.postMessage({ id: job.id, out, type }, [out.buffer as ArrayBuffer]);
      }
    } catch (e) {
      port.postMessage({ id: job.id, error: (e as Error).message });
    }
  });
  port.postMessage({ ready: true });
} catch (e) {
  port.postMessage({ failed: (e as Error).message });
}
