/**
 * Which copy of a chapter's page or slice to load, and how (1.25.0 + resilient-reading-paper).
 *
 * - 'normal' (good connection): server WebP/AVIF copy as wide as the screen shows it.
 * - 'lite' (mobile data / slow connection): lighter copy at 2 pixels/pt.
 * - 'ultra' (emergency low-buffer rescue / < 150 kB/s): ultra-compact 480–720 px copy (`lite=1&ultra=1`).
 * - 'best' (the setting): original scan, unless far wider than the screen shows it.
 *
 * Native clients authenticate in headers and advertise hardware codec support (`X-MR-Codecs`) so the
 * server only sends AVIF to devices that decode it without excessive CPU battery drain.
 */
import { Platform } from 'react-native';

import type { Client } from '@/shared/api/client';
import { clientCodecs, type PageTier } from '@/shared/lib/connection';

/** The server's page widths (server/shrink.ts PAGE_WIDTHS). */
const STEPS = [480, 720, 1080, 1440];

/** Smallest step that is sharp at `px` pixels (12% slack, matching pictures.ts: a 390pt 3x phone takes 1080px, saving 44% decoded bitmap RAM vs 1440px). */
function step(px: number): number {
  for (const w of STEPS) if (w * 1.12 >= px) return w;
  return STEPS[STEPS.length - 1];
}

/** Smallest step >= `pageWidth` so we never request a step wider than the scan itself without downscaling it. */
function capStep(pageWidth: number): number {
  for (const w of STEPS) if (w >= pageWidth) return w;
  return STEPS[STEPS.length - 1];
}

/**
 * What to add to a page's address: "" for the page itself, else `w=` (and `lite=1` / `ultra=1`).
 * `pageWidth`: the page's own width in pixels when known; `points`: how wide it is shown; `scale`: pixels/pt.
 */
export function pageVariant(pageWidth: number | null | undefined, points: number, scale: number, quality: PageTier): string {
  const cap = pageWidth && pageWidth > 0 ? capStep(pageWidth) : STEPS[STEPS.length - 1];
  if (quality === 'ultra') return `w=${Math.min(step(points * Math.min(scale, 1.35)), Math.min(cap, 720))}&lite=1&ultra=1`;
  if (quality === 'lite') return `w=${Math.min(step(points * Math.min(scale, 2)), cap)}&lite=1`;
  const need = Math.min(step(points * scale), cap);
  if (quality === 'normal' || (pageWidth && pageWidth > need * 1.5)) return `w=${need}`;
  return '';
}

export function withVariant(url: string, variant: string): string {
  return variant ? `${url}${url.includes('?') ? '&' : '?'}${variant}` : url;
}

export type PageSource = { uri: string; cacheKey?: string; headers?: Record<string, string> };

/** A page from the server as expo-image takes it. Apps: the plain address, signed in by a header. Web: the picture token in the address. */
export function pageSource(client: Client, url: string): PageSource {
  const plain = typeof client.url === 'function' ? client.url(url) : client.imageUrl(url);
  if (Platform.OS === 'web' || !client.token) return { uri: client.imageUrl(url), cacheKey: plain };
  return {
    uri: plain,
    headers: { Authorization: `Bearer ${client.token}`, 'X-MR-Codecs': clientCodecs() },
  };
}

/**
 * The same picture asked for again (1.52.0). Android's loader joins a request to one under way for the same
 * address and headers, also when that one hangs; on a silent stall retry (`stallCount > 0`), a header of
 * its own makes it a new request without breaking Glide coalescing on ordinary HTTP error retries.
 * When `fresh > 0` (after a poisoned/mismatched-aspect-ratio slice load), appends a cache-busting query
 * parameter and clears `cacheKey` so disk and HTTP caches cannot replay the bad response.
 */
export function again(src: PageSource, stallCount: number, fresh = 0): PageSource {
  let out = src;
  if (fresh > 0 && !/^(?:file|data|blob):/i.test(out.uri)) {
    const sep = out.uri.includes('?') ? '&' : '?';
    out = { ...out, uri: `${out.uri}${sep}_r=${fresh}`, cacheKey: undefined };
  }
  const tries = stallCount + fresh;
  if (tries > 0 && Platform.OS === 'android') {
    out = { ...out, headers: { ...out.headers, 'X-MR-Try': String(tries) } };
  }
  return out;
}
