/** Your taste (1.44.0): how the page of panels is laid out, and its words. Pure functions, unit tested. */
import { t } from '@/shared/i18n/i18n';
import { shortDate } from '@/shared/lib/dates';
import type { Taste, TasteSource } from './types';

export type Panel = { x: number; y: number; width: number; height: number };

/** How tall the page of panels is: a few get a short page, so they don't turn into posters. */
export const pageHeight = (count: number): number => (count <= 2 ? 160 : count <= 5 ? 320 : 520);

/**
 * A comic page: one panel for each weight (the strongest first), each as big as it counts. Panels go down in
 * strips along the shorter side of what is left, as many in a strip as keep them closest to square (a
 * squarified treemap). `gutter` is the space between panels, taken from both neighbours.
 */
export function panels(weights: number[], width: number, height: number, gutter = 8): Panel[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (!(total > 0) || width <= 0 || height <= 0) return [];
  const areas = weights.map((w) => (w / total) * width * height);
  const out: Panel[] = [];
  let [x, y, w, h] = [0, 0, width, height];

  /** How far from square the worst panel of a strip is (1: square). */
  const worst = (strip: number[], side: number) => {
    const depth = strip.reduce((a, b) => a + b, 0) / side;
    return Math.max(...strip.map((a) => Math.max(depth / (a / depth), a / depth / depth)));
  };

  let i = 0;
  while (i < areas.length) {
    const across = w <= h; // the strip runs along the top, else down the left
    const side = across ? w : h;
    let n = 1;
    while (i + n < areas.length && worst(areas.slice(i, i + n + 1), side) <= worst(areas.slice(i, i + n), side)) n++;
    const strip = areas.slice(i, i + n);
    const depth = strip.reduce((a, b) => a + b, 0) / side;
    let at = 0;
    for (const a of strip) {
      const len = a / depth;
      out.push(across ? { x: x + at, y, width: len, height: depth } : { x, y: y + at, width: depth, height: len });
      at += len;
    }
    if (across) [y, h] = [y + depth, h - depth];
    else [x, w] = [x + depth, w - depth];
    i += n;
  }

  const half = gutter / 2;
  return out.map((p) => {
    const left = p.x > 0.5 ? half : 0;
    const top = p.y > 0.5 ? half : 0;
    const right = p.x + p.width < width - 0.5 ? half : 0;
    const bottom = p.y + p.height < height - 0.5 ? half : 0;
    return { x: p.x + left, y: p.y + top, width: p.width - left - right, height: p.height - top - bottom };
  });
}

/** "Your reading feels epic lately. Revenge and Fantasy count the most." */
export function leadLine({ mood, likes }: Pick<Taste, 'mood' | 'likes'>): string {
  const [a, b] = likes.map((l) => t(l.label));
  return [
    mood ? t('Your reading feels {mood} lately.', { mood: mood.label.toLowerCase() }) : '',
    b ? t('{a} and {b} count the most.', { a, b }) : a ? t('{a} counts the most.', { a }) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** What the reader did with a series or book, for the sheet: "Last read 24 Dec, rated 9 of 10". */
export function sourceLine(s: TasteSource, now = new Date()): string {
  const date = s.read > 0 ? shortDate(s.last_at, true, now) : null;
  const did = s.dropped ? t('Dropped') : date ? t('Last read {date}', { date }) : s.saved ? t('In your library') : t('You opened its page');
  const parts = [did];
  if (s.rating !== null) parts.push(t('rated {score} of 10', { score: Math.round(s.rating / 10) }));
  if (s.weight < 0) parts.push(t('counts against'));
  return parts.join(', ');
}
