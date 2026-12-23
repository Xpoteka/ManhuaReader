/**
 * Gutter-aligned vertical strip slicing and virtual gutter collapse (docs/resilient-reading-paper.md §5).
 *
 * Tall webtoon pages (height > SLICE_MIN_HEIGHT, e.g. 800x9000 px) are partitioned into ~1,500 px tiles
 * cut along minimum-variance horizontal rows (blank panel gutters) so speech bubbles are never bisected.
 * Contiguous uniform solid bands >= MIN_VIRTUAL_GUTTER px are collapsed into zero-byte `{ kind: 'gutter' }`
 * layout descriptors (provided at least one non-uniform image slice remains on the page).
 */

export const SLICE_MIN_HEIGHT = 2_200;
export const SLICE_TARGET_HEIGHT = 1_500;
export const SLICE_SEARCH_WINDOW = 350;
export const MIN_VIRTUAL_GUTTER = 64;
export const GUTTER_VARIANCE_MAX = 2.0;
const GUTTER_COLOR_DRIFT = 4;

export type RowStat = {
  /** Mean RGB (0..255) of this row. */
  r: number;
  g: number;
  b: number;
  /** Horizontal luminance variance across this row (0 = perfectly uniform solid band). */
  variance: number;
};

export type PageSlice =
  | { kind: 'img'; y: number; h: number; slice: number; thumbhash?: string }
  | { kind: 'gutter'; y: number; h: number; color: string };

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
const rgbHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** Computes per-row RGB mean & horizontal luma variance from an RGB/RGBA buffer of dimensions `w x h`. */
export function computeRowStats(pixels: Uint8Array, w: number, h: number, bands: number): RowStat[] {
  const out = new Array<RowStat>(h);
  for (let y = 0; y < h; y++) {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sl = 0;
    let sl2 = 0;
    const base = y * w * bands;
    for (let x = 0; x < w; x++) {
      const i = base + x * bands;
      const r = pixels[i];
      const g = bands >= 3 ? pixels[i + 1] : r;
      const b = bands >= 3 ? pixels[i + 2] : r;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      sr += r;
      sg += g;
      sb += b;
      sl += l;
      sl2 += l * l;
    }
    const meanL = sl / w;
    const variance = Math.max(0, sl2 / w - meanL * meanL);
    out[y] = { r: sr / w, g: sg / w, b: sb / w, variance };
  }
  return out;
}

/**
 * Plans gutter-aligned slices and collapsed virtual gutters for a page of `fullHeight` pixels.
 * `rowStats` may be sampled at full resolution or downscaled vertically (`rowStats.length <= fullHeight`);
 * coordinates are mapped cleanly back to `[0, fullHeight)`.
 *
 * Returns `null` when the page is short (`<= SLICE_MIN_HEIGHT`) and needs no slicing.
 */
export function planSlices(fullHeight: number, rowStats: readonly RowStat[]): PageSlice[] | null {
  if (fullHeight <= SLICE_MIN_HEIGHT || rowStats.length === 0) return null;
  const n = rowStats.length;
  const scale = fullHeight / n;
  const toFullY = (r: number) => Math.min(fullHeight, Math.round(r * scale));
  const toRow = (y: number) => Math.min(n - 1, Math.max(0, Math.floor(y / scale)));

  // Step 1: Detect contiguous uniform solid horizontal bands >= MIN_VIRTUAL_GUTTER
  const rawGutters: { y: number; h: number; color: string }[] = [];
  let runStart = -1;
  let runR = 0;
  let runG = 0;
  let runB = 0;
  let runCount = 0;
  const flushRun = (endRow: number) => {
    if (runStart < 0 || runCount === 0) return;
    const y0 = toFullY(runStart);
    const y1 = toFullY(endRow);
    if (y1 - y0 >= MIN_VIRTUAL_GUTTER) {
      rawGutters.push({ y: y0, h: y1 - y0, color: rgbHex(runR / runCount, runG / runCount, runB / runCount) });
    }
    runStart = -1;
    runCount = 0;
  };
  for (let r = 0; r < n; r++) {
    const s = rowStats[r];
    if (s.variance <= GUTTER_VARIANCE_MAX) {
      if (runStart < 0) {
        runStart = r;
        runR = s.r;
        runG = s.g;
        runB = s.b;
        runCount = 1;
      } else {
        const mr = runR / runCount;
        const mg = runG / runCount;
        const mb = runB / runCount;
        if (Math.abs(s.r - mr) <= GUTTER_COLOR_DRIFT && Math.abs(s.g - mg) <= GUTTER_COLOR_DRIFT && Math.abs(s.b - mb) <= GUTTER_COLOR_DRIFT) {
          runR += s.r;
          runG += s.g;
          runB += s.b;
          runCount++;
        } else {
          flushRun(r);
          runStart = r;
          runR = s.r;
          runG = s.g;
          runB = s.b;
          runCount = 1;
        }
      }
    } else {
      flushRun(r);
    }
  }
  flushRun(n);

  // Guard: never collapse an entire uniform solid page into 0 images (e.g. blank page or flat test PNG)
  const totalGutterH = rawGutters.reduce((sum, g) => sum + g.h, 0);
  const gutters = totalGutterH >= fullHeight - 32 ? [] : rawGutters;

  // Step 2: Build alternating image segments and virtual gutters covering [0, fullHeight)
  const segments: ({ kind: 'img'; y: number; h: number } | { kind: 'gutter'; y: number; h: number; color: string })[] = [];
  let cursor = 0;
  for (const g of gutters) {
    if (g.y > cursor) segments.push({ kind: 'img', y: cursor, h: g.y - cursor });
    segments.push({ kind: 'gutter', y: g.y, h: g.h, color: g.color });
    cursor = g.y + g.h;
  }
  if (cursor < fullHeight) segments.push({ kind: 'img', y: cursor, h: fullHeight - cursor });

  // Step 3: Split any tall image segment (> SLICE_TARGET_HEIGHT * 1.35) along lowest-variance rows
  const out: PageSlice[] = [];
  let sliceIdx = 0;
  for (const seg of segments) {
    if (seg.kind === 'gutter') {
      out.push(seg);
      continue;
    }
    let y = seg.y;
    const segEnd = seg.y + seg.h;
    while (segEnd - y > SLICE_TARGET_HEIGHT * 1.35) {
      const ideal = y + SLICE_TARGET_HEIGHT;
      const lo = Math.max(y + 400, ideal - SLICE_SEARCH_WINDOW);
      const hi = Math.min(segEnd - 400, ideal + SLICE_SEARCH_WINDOW);
      let bestY = ideal;
      let bestScore = Number.POSITIVE_INFINITY;
      for (let cy = lo; cy <= hi; cy += Math.max(1, Math.round(scale))) {
        const v = rowStats[toRow(cy)].variance;
        // Prefer lowest horizontal variance; tie-break gently toward ideal target height
        const distPenalty = (Math.abs(cy - ideal) / SLICE_SEARCH_WINDOW) * 0.5;
        const score = v + distPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestY = cy;
        }
      }
      bestY = Math.max(y + 1, Math.min(segEnd - 1, Math.round(bestY)));
      out.push({ kind: 'img', y, h: bestY - y, slice: sliceIdx++ });
      y = bestY;
    }
    if (segEnd > y) out.push({ kind: 'img', y, h: segEnd - y, slice: sliceIdx++ });
  }
  return out.length > 1 ? out : null;
}
