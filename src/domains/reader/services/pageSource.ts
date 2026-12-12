/**
 * Which copy of a chapter's page to load, and how (1.25.0).
 *
 * - 'normal' (a good connection): the server's WebP copy as wide as the screen shows it. It looks the
 *   same as the scan at a fifth of its bytes or less (an 800 x 9,000 webtoon page: 1.7 MB as a JPEG,
 *   300 kB as a copy), so it loads sooner and takes far less of the phone.
 * - 'lite' (mobile data, a slow connection: connection.ts): a lighter copy, as wide as the screen shows
 *   it at two pixels a point.
 * - 'best' (the setting): the scan as it is, unless it is far wider than the screen shows it.
 * Widths come in the server's few steps (shrink.ts), so phones share its copies.
 *
 * The apps send the sign-in in a header, so a page is kept on the phone under its plain address: the
 * page the reader loads ahead and the page it shows are one and the same (before 1.25.0 the one loaded
 * ahead carried the picture token in its address and was kept a second time, and again the next day).
 */
import { Platform } from 'react-native';

import type { Client } from '@/shared/api/client';

/** The server's page widths (server/shrink.ts PAGE_WIDTHS). */
const STEPS = [480, 720, 1080, 1440];

function step(px: number): number {
  for (const w of STEPS) if (w >= px) return w;
  return STEPS[STEPS.length - 1];
}

/**
 * What to add to a page's address: "" for the page itself, else `w=` (and `lite=1`). `pageWidth`: the
 * page's own width in pixels when known; `points`: how wide it is shown; `scale`: pixels a point.
 */
export function pageVariant(pageWidth: number | null | undefined, points: number, scale: number, quality: 'best' | 'normal' | 'lite'): string {
  if (quality === 'lite') return `w=${step(points * Math.min(scale, 2))}&lite=1`;
  const need = step(points * scale);
  if (quality === 'normal' || (pageWidth && pageWidth > need * 1.5)) return `w=${need}`;
  return '';
}

export function withVariant(url: string, variant: string): string {
  return variant ? `${url}${url.includes('?') ? '&' : '?'}${variant}` : url;
}

export type PageSource = { uri: string; cacheKey?: string; headers?: Record<string, string> };

/** A page from the server as expo-image takes it. Apps: the plain address, signed in by a header. Web: the picture token in the address. */
export function pageSource(client: Client, url: string): PageSource {
  if (Platform.OS === 'web' || !client.token) return { uri: client.imageUrl(url), cacheKey: client.url(url) };
  return { uri: client.url(url), headers: { Authorization: `Bearer ${client.token}` } };
}
