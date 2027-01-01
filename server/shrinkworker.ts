/**
 * Isolated child-process image processor powered by wasm-vips (shrink.ts, docs/resilient-reading-paper.md §4–5).
 *
 * Runs in a short-lived child process (not a worker_thread) so when idle or recycled, the OS immediately
 * reclaims 100% of WebAssembly's monotonic linear memory, Emscripten pthreads and allocator arenas.
 *
 * Modes (process.argv[2]):
 * - fast (default, `dynamicLibraries: []`): minimal WASM RSS for live WebP/VP8L conversion & layout analysis.
 * - heif (`dynamicLibraries: ['vips-heif.wasm']`): AVIF encoding (plus WebP/analyze while warm).
 * - jxl  (`dynamicLibraries: ['vips-jxl.wasm']`): JPEG XL encoding (plus WebP/analyze while warm).
 *
 * Operations:
 * - `kind: 'convert'`: streaming crop/downscale (never materializes full un-cropped tall strips in RAM),
 *   <2 ms content classifier on a <= 96 px shrink-on-load thumbnail (clean digital B&W -> VP8L lossless;
 *   scanned B&W -> 1-band grayscale + conservative levels clamping [18..238] -> [0..255]; color ->
 *   smart_subsample on high-contrast/text pages, or AVIF/JXL when requested).
 * - `kind: 'convertBatch'`: decodes a tall strip once and crops/encodes all requested vertical slices in
 *   ascending `y` order, releasing each slice's pixels before moving to the next (O(S) instead of O(S²)).
 * - `kind: 'analyze'`: computes per-page or per-slice 25-byte ThumbHash + gutter-aligned vertical slices &
 *   virtual collapsed gutters from a <= 160x1500 shrink-on-load preview (~700 KB instead of 100+ MB).
 */
import { createRequire } from 'node:module';

import { imageSize } from './images.ts';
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
  autorot(): Img;
  getTypeof(name: string): number;
  getInt(name: string): number;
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

type VipsSource = {
  delete(): void;
};

type Vips = {
  Image: {
    thumbnailBuffer(d: Uint8Array, w: number, o?: Record<string, unknown>): Img;
    newFromBuffer(d: Uint8Array, strOptions?: string, o?: Record<string, unknown>): Img;
    newFromSource(s: VipsSource, strOptions?: string, o?: Record<string, unknown>): Img;
  };
  Source: {
    newFromMemory(d: Uint8Array): VipsSource;
  };
  concurrency(n?: number): number;
  Cache: { max(n: number): void };
};

export type OutputFormat = 'webp' | 'avif' | 'jxl';
export type WorkerMode = 'fast' | 'heif' | 'jxl';

/**
 * Maximum output pixel count for WASM libaom AVIF encoding (~4.5 MP, e.g. 1440x3100 or any 1500 px webtoon
 * slice). Larger un-sliced monoliths (e.g. 1080x15000 = 16.2 MP) cause libaom to grow WASM linear memory
 * past 500 MB; those stay on fast WebP while their individual slices still get full AVIF.
 */
export const MAX_AVIF_PIXELS = 4_500_000;

/** WebP bitstream hard limit for either width or height (14-bit unsigned dimension + 1). */
export const WEBP_MAX_DIM = 16_383;

/**
 * Maximum source pixel count for decoding a multi-slice JPEG/PNG/TIFF strip once in random-access RAM
 * (~48 MB uncompressed RGBA; e.g. 800x9000 = 7.2 MP stays a fast single-decode batch, while giant
 * 800x20000 = 16 MP strips stream-crop each slice sequentially so peak RAM stays flat).
 */
export const MAX_BATCH_PIXELS = 12_000_000;

/** Whether a multi-slice batch should stream-crop each slice sequentially instead of decoding whole in RAM. */
export function shouldStreamBatch(width: number, height: number, cropCount: number, isWebp: boolean): boolean {
  return cropCount > 1 && !isWebp && width * height > MAX_BATCH_PIXELS;
}

export type CropRect = { y: number; h: number };

export type ConvertJob = {
  kind?: 'convert';
  id: number;
  data: Uint8Array;
  width: number;
  quality: number;
  cover?: boolean;
  crop?: CropRect;
  format?: OutputFormat;
};

export type ConvertBatchJob = {
  kind: 'convertBatch';
  id: number;
  data: Uint8Array;
  width: number;
  quality: number;
  crops: CropRect[];
  format?: OutputFormat;
};

export type AnalyzeJob = {
  kind: 'analyze';
  id: number;
  data: Uint8Array;
};

export type ShutdownJob = { kind: 'shutdown' };
export type WorkerJob = ConvertJob | ConvertBatchJob | AnalyzeJob | ShutdownJob;

type ImageStats = {
  isMono: boolean;
  paperWhiteFrac: number;
  paperNoise: number;
  uniqueTones: number;
  highContrastEdges: number;
};

const rawMode = process.argv[2];
const mode: WorkerMode = rawMode === 'heif' || rawMode === 'jxl' ? rawMode : 'fast';

function toBuffer(d: Uint8Array): Buffer {
  return Buffer.isBuffer(d) ? d : Buffer.from(d.buffer, d.byteOffset, d.byteLength);
}

function orientationOf(img: Img): number {
  return img.getTypeof('orientation') ? img.getInt('orientation') : 1;
}

/**
 * Loads an image auto-rotated upright and frees both raw and rotated handles once `fn` returns.
 * When `preferSequential` is true, tries sequential streaming for top-down orientations (1–2);
 * orientations 3–8 reverse scanline order or transpose axes, which overflows libvips's sequential
 * line cache on tall strips, so those fall straight back to random access without noisy tile errors.
 */
function withUprightLoad<T>(load: (sequential: boolean) => Img, preferSequential: boolean, fn: (img: Img) => T): T {
  if (preferSequential) {
    let raw: Img | null = null;
    let rot: Img | null = null;
    try {
      raw = load(true);
      const ori = orientationOf(raw);
      if (ori <= 2) {
        rot = ori === 2 ? raw.autorot() : raw;
        return fn(rot);
      }
    } catch {
      // Fall through to random access if sequential access is rejected by the loader.
    } finally {
      if (rot && rot !== raw) rot.delete();
      raw?.delete();
    }
  }
  const raw = load(false);
  let rot: Img | null = null;
  try {
    const ori = orientationOf(raw);
    rot = ori >= 2 && ori <= 8 ? raw.autorot() : raw;
    return fn(rot);
  } finally {
    if (rot && rot !== raw) rot.delete();
    raw.delete();
  }
}

function withUpright<T>(vips: Vips, data: Uint8Array, preferSequential: boolean, fn: (img: Img) => T): T {
  return withUprightLoad(
    (seq) => (seq ? vips.Image.newFromBuffer(data, '', { access: 'sequential' }) : vips.Image.newFromBuffer(data)),
    preferSequential,
    fn,
  );
}

/** Upright image dimensions without decoding pixels (fast JS header parse, lazy libvips fallback for TIFF/etc.). */
function dimensionsOf(vips: Vips, data: Uint8Array): { width: number; height: number } {
  const fast = imageSize(toBuffer(data));
  if (fast && fast.width > 0 && fast.height > 0) return fast;
  return withUpright(vips, data, false, (img) => ({ width: img.width, height: img.height }));
}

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

/** Computes a 25-byte base64 ThumbHash for an image (downscaled to <= 48 px max side). */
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

/** Fast (< 2 ms) content probe on an already-small (<= 96 px wide) preview to route compression intelligently. */
function measureContent(small: Img, origBands: number): ImageStats {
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
      isMono: origBands === 1 || chromatic / total < 0.01,
      paperWhiteFrac,
      paperNoise,
      uniqueTones,
      highContrastEdges: edges / total,
    };
  } finally {
    if (srgb !== small) srgb.delete();
  }
}

function analyzeContentFromImg(img: Img): ImageStats {
  const scale = img.width > 96 ? 96 / img.width : 1;
  const small = scale < 1 ? img.resize(scale) : img;
  try {
    return measureContent(small, img.bands);
  } finally {
    if (small !== img) small.delete();
  }
}

function analyzeContentFromBuffer(vips: Vips, data: Uint8Array): ImageStats {
  const small = vips.Image.thumbnailBuffer(data, 96, { height: 2000, size: 'down' });
  try {
    return measureContent(small, small.bands);
  } finally {
    small.delete();
  }
}

function effectiveFormat(fmt: OutputFormat, outW: number, outH: number): OutputFormat {
  if (fmt === 'avif' && (mode !== 'heif' || outW * outH > MAX_AVIF_PIXELS)) return 'webp';
  if (fmt === 'jxl' && mode !== 'jxl') return 'webp';
  return fmt;
}

function encodeTarget(img: Img, quality: number, stats: ImageStats | null, fmt: OutputFormat): { out: Uint8Array; type: string } {
  // Scanned B&W manga with noisy off-white paper -> 1-band grayscale + conservative levels clamp [18..238] -> [0..255]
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
    if (fmt === 'avif' && mode === 'heif') {
      const avifQ = stats?.isMono ? (quality <= 50 ? 40 : 55) : quality <= 50 ? 45 : quality <= 65 ? 55 : 65;
      return {
        out: target.heifsaveBuffer({ Q: avifQ, compression: 'av1', effort: 2, strip: true, options: 'threads=1' }),
        type: 'image/avif',
      };
    }
    if (fmt === 'jxl' && mode === 'jxl') {
      const distance = quality <= 50 ? 3.0 : quality <= 65 ? 2.2 : 1.5;
      return { out: target.jxlsaveBuffer({ distance, effort: 4, strip: true }), type: 'image/jxl' };
    }
    const useSharpYuv = !stats?.isMono && (stats?.highContrastEdges ?? 0) > 0.06;
    const effort = stats?.isMono ? 3 : 2;
    return {
      out: target.webpsaveBuffer({ Q: quality, effort, smart_subsample: useSharpYuv, strip: true }),
      type: 'image/webp',
    };
  } finally {
    if (ownedTarget) target.delete();
  }
}

function encodeCrop(
  mat: Img,
  sourceLen: number,
  quality: number,
  cover: boolean,
  requestedFmt: OutputFormat,
): { out: Uint8Array; type: string } {
  const fmt = effectiveFormat(requestedFmt, mat.width, mat.height);
  if (fmt === 'webp' && (mat.width > WEBP_MAX_DIM || mat.height > WEBP_MAX_DIM)) {
    return { out: new Uint8Array(0), type: 'original' };
  }
  const stats = cover ? null : analyzeContentFromImg(mat);
  if (stats?.isMono && stats.paperNoise < 1.8 && stats.uniqueTones <= 48 && fmt === 'webp') {
    const lossless = mat.webpsaveBuffer({ lossless: true, effort: 4, strip: true });
    if (lossless.length < sourceLen * 0.65) return { out: lossless, type: 'image/webp' };
  }
  return encodeTarget(mat, quality, stats, fmt);
}

function isWebpBuffer(data: Uint8Array): boolean {
  return (
    data.length >= 12 &&
    data[0] === 0x52 &&
    data[1] === 0x49 &&
    data[2] === 0x46 &&
    data[3] === 0x46 &&
    data[8] === 0x57 &&
    data[9] === 0x45 &&
    data[10] === 0x50 &&
    data[11] === 0x46
  );
}

function cropMaterialized(img: Img, crop: CropRect, width: number): Img {
  let cropped: Img | null = null;
  let resized: Img | null = null;
  try {
    const y = Math.max(0, Math.min(crop.y, img.height - 1));
    const h = Math.max(1, Math.min(crop.h, img.height - y));
    cropped = img.crop(0, y, img.width, h);
    if (width > 0 && cropped.width > width) {
      resized = cropped.resize(width / cropped.width);
    }
    return (resized ?? cropped).copyMemory();
  } finally {
    resized?.delete();
    cropped?.delete();
  }
}

function extractBatch(
  raw: Img,
  indexed: { crop: CropRect; idx: number }[],
  job: ConvertBatchJob,
  requestedFmt: OutputFormat,
): { out: Uint8Array; type: string }[] {
  const results = new Array<{ out: Uint8Array; type: string }>(job.crops.length);
  for (const { crop, idx } of indexed) {
    const mat = cropMaterialized(raw, crop, job.width);
    try {
      results[idx] = encodeCrop(mat, job.data.length, job.quality, false, requestedFmt);
    } finally {
      mat.delete();
    }
  }
  return results;
}

function makeBatch(vips: Vips, job: ConvertBatchJob): { out: Uint8Array; type: string }[] {
  if (job.crops.length === 0) return [];
  const requestedFmt: OutputFormat = job.format ?? 'webp';
  const indexed = job.crops.map((crop, idx) => ({ crop, idx })).sort((a, b) => a.crop.y - b.crop.y);
  const isWebp = isWebpBuffer(job.data);
  // Giant multi-slice JPEG/PNG/TIFF strips (> MAX_BATCH_PIXELS): stream-crop each slice sequentially via
  // a single reusable vips.Source so the input bytes are copied into WASM once and the full strip is never
  // decoded into random-access RAM; each slice's pixels are freed before the next.
  if (indexed.length > 1 && !isWebp) {
    const dim = dimensionsOf(vips, job.data);
    if (shouldStreamBatch(dim.width, dim.height, indexed.length, isWebp)) {
      const source = vips.Source.newFromMemory(job.data);
      try {
        const results = new Array<{ out: Uint8Array; type: string }>(job.crops.length);
        for (const { crop, idx } of indexed) {
          const mat = withUprightLoad(
            (seq) => (seq ? vips.Image.newFromSource(source, '', { access: 'sequential' }) : vips.Image.newFromSource(source)),
            true,
            (img) => cropMaterialized(img, crop, job.width),
          );
          try {
            results[idx] = encodeCrop(mat, job.data.length, job.quality, false, requestedFmt);
          } finally {
            mat.delete();
          }
        }
        return results;
      } finally {
        source.delete();
      }
    }
  }
  // Single crop or WebP strip: sequential access avoids duplicating libwebp's decoded buffer (~70 MB lower RSS).
  // Normal multi-crop JPEG/PNG/TIFF (<= MAX_BATCH_PIXELS): libvips sequential loaders reject a 2nd sink evaluation
  // at tile boundaries, whereas default random access decodes the strip once with bounded RAM across all slices.
  const preferSequential = indexed.length === 1 || isWebp;
  return withUpright(vips, job.data, preferSequential, (img) => extractBatch(img, indexed, job, requestedFmt));
}

function make(vips: Vips, job: ConvertJob): { out: Uint8Array; type: string } {
  const requestedFmt: OutputFormat = job.format ?? 'webp';

  if (job.crop) {
    const crop = job.crop;
    // Stream-crop directly from source buffer so a 20,000 px strip is NEVER materialized whole in RAM.
    const mat = withUpright(vips, job.data, true, (img) => cropMaterialized(img, crop, job.width));
    try {
      return encodeCrop(mat, job.data.length, job.quality, !!job.cover, requestedFmt);
    } finally {
      mat.delete();
    }
  }

  // Non-crop: inspect upright dimensions without decoding pixels, probe content on a tiny <= 96 px thumbnail,
  // then stream thumbnailBuffer (which auto-rotates upright by default) straight into the strip: true encoder.
  const dim = dimensionsOf(vips, job.data);
  let options: Record<string, unknown> = { height: 10_000_000, size: 'down' };
  let outW = Math.min(dim.width, job.width);
  let outH = dim.width > 0 ? Math.round(dim.height * (outW / dim.width)) : dim.height;
  if (job.cover && dim.height > dim.width * 1.8) {
    outH = Math.round(job.width * 1.5);
    options = { height: outH, crop: 'low', size: 'down' };
  }

  const fmt = effectiveFormat(requestedFmt, outW, outH);
  // WebP's bitstream caps width and height at 16,383 px; skip cleanly instead of failing with `webpsave: image too large`.
  if (fmt === 'webp' && (outW > WEBP_MAX_DIM || outH > WEBP_MAX_DIM)) {
    return { out: new Uint8Array(0), type: 'original' };
  }
  const stats = job.cover ? null : analyzeContentFromBuffer(vips, job.data);

  // Clean digital B&W manga -> try VP8L lossless streaming; fall back to lossy on a fresh stream if larger.
  if (stats?.isMono && stats.paperNoise < 1.8 && stats.uniqueTones <= 48 && fmt === 'webp') {
    const thumb = vips.Image.thumbnailBuffer(job.data, job.width, options);
    let lossless: Uint8Array;
    try {
      if (thumb.width > WEBP_MAX_DIM || thumb.height > WEBP_MAX_DIM) {
        return { out: new Uint8Array(0), type: 'original' };
      }
      lossless = thumb.webpsaveBuffer({ lossless: true, effort: 4, strip: true });
    } finally {
      thumb.delete();
    }
    if (lossless.length < job.data.length * 0.65) return { out: lossless, type: 'image/webp' };
  }

  const thumb = vips.Image.thumbnailBuffer(job.data, job.width, options);
  try {
    if (fmt === 'webp' && (thumb.width > WEBP_MAX_DIM || thumb.height > WEBP_MAX_DIM)) {
      return { out: new Uint8Array(0), type: 'original' };
    }
    return encodeTarget(thumb, job.quality, stats, fmt);
  } finally {
    thumb.delete();
  }
}

function analyze(vips: Vips, job: AnalyzeJob): { thumbhash: string; slices: PageSlice[] | null } {
  const dim = dimensionsOf(vips, job.data);
  if (dim.height <= SLICE_MIN_HEIGHT) {
    // Short page: only needs a <= 48 px shrink-on-load thumbnail for its ThumbHash
    const tiny = vips.Image.thumbnailBuffer(job.data, 48, { height: 48, size: 'down' });
    try {
      return { thumbhash: thumbHashOf(tiny), slices: null };
    } finally {
      tiny.delete();
    }
  }

  // Tall strip: shrink-on-load to <= 160x1500 (~700 KB in RAM) for row variance, page ThumbHash, and slice ThumbHashes.
  const rawScan = vips.Image.thumbnailBuffer(job.data, 160, { height: 1500, size: 'down' });
  const scan = rawScan.copyMemory();
  rawScan.delete();
  try {
    const thumbhash = thumbHashOf(scan);
    const srgb = scan.bands < 3 ? scan.colourspace('srgb') : scan;
    let slices: PageSlice[] | null = null;
    try {
      const px = srgb.writeToMemory();
      const stats = computeRowStats(px, srgb.width, srgb.height, srgb.bands);
      slices = planSlices(dim.height, stats);
    } finally {
      if (srgb !== scan) srgb.delete();
    }
    if (slices) {
      for (const s of slices) {
        if (s.kind !== 'img') continue;
        const sy = Math.max(0, Math.min(scan.height - 1, Math.floor((s.y * scan.height) / dim.height)));
        const sh = Math.max(1, Math.min(scan.height - sy, Math.round((s.h * scan.height) / dim.height)));
        const part = scan.crop(0, sy, scan.width, sh);
        try {
          s.thumbhash = thumbHashOf(part);
        } finally {
          part.delete();
        }
      }
    }
    return { thumbhash, slices };
  } finally {
    scan.delete();
  }
}

const send = (msg: Record<string, unknown>) => {
  if (process.connected && typeof process.send === 'function') process.send(msg);
};

// Only boot the IPC loop when spawned as a forked child process (safe to import types/constants from).
if (typeof process.send === 'function') {
  process.on('disconnect', () => process.exit(0));
  // Cap logical CPU discovery to 1 BEFORE importing wasm-vips so Emscripten's emscripten_num_logical_cores()
  // (which calls require('node:os').cpus().length), libvips vips_init(), libheif/libaom hardware_concurrency(),
  // and libjxl never scale thread pools with all host cores on multi-core NAS hardware.
  process.env.VIPS_CONCURRENCY = '1';
  const cjsOs = createRequire(import.meta.url)('node:os') as typeof import('node:os');
  const cpus = cjsOs.cpus();
  if (cpus.length > 1) {
    const oneCpu = [cpus[0]];
    cjsOs.cpus = () => oneCpu;
  }
  const dynamicLibraries = mode === 'heif' ? ['vips-heif.wasm'] : mode === 'jxl' ? ['vips-jxl.wasm'] : [];
  try {
    const mod = (await import('wasm-vips')) as unknown as { default: (o?: Record<string, unknown>) => Promise<Vips> };
    const vips = await mod.default({ dynamicLibraries });
    // Single-threaded inside the child process: eliminates extra Emscripten pthread V8 isolates & keeps peak RSS tight
    vips.concurrency(1);
    vips.Cache.max(0);
    process.on('message', (job: WorkerJob) => {
      if (job.kind === 'shutdown') {
        process.exit(0);
      }
      try {
        if (job.kind === 'analyze') {
          const layout = analyze(vips, job);
          send({ id: job.id, layout, rss: process.memoryUsage().rss });
        } else if (job.kind === 'convertBatch') {
          const batch = makeBatch(vips, job);
          send({ id: job.id, batch, rss: process.memoryUsage().rss });
        } else {
          const { out, type } = make(vips, job);
          send({ id: job.id, out, type, rss: process.memoryUsage().rss });
        }
      } catch (e) {
        send({ id: job.id, error: (e as Error).message, rss: process.memoryUsage().rss });
      }
    });
    send({ ready: true, rss: process.memoryUsage().rss });
  } catch (e) {
    send({ failed: (e as Error).message });
    process.exit(1);
  }
}
