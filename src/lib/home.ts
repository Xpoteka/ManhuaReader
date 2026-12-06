/** Home's line and its rows of picks. Pure functions, unit tested. */
import type { SeriesCard, Update } from './api';

export function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 18) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Discover: series on the server that are not on the shelf, closest first to the genres of what the reader
 * keeps (a genre counts as often as it appears on the shelf). Ties keep the server's A to Z order.
 */
export function discover(server: SeriesCard[], shelf: SeriesCard[], limit = 20): SeriesCard[] {
  const weight = new Map<string, number>();
  for (const s of shelf) for (const g of s.genres) weight.set(g, (weight.get(g) ?? 0) + 1);
  const mine = new Set(shelf.map((s) => s.id));
  return server
    .filter((s) => !mine.has(s.id) && !s.in_library && s.chapters > 0)
    .map((s, i) => ({ s, i, score: s.genres.reduce((n, g) => n + (weight.get(g) ?? 0), 0) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.s);
}

/** Short reads: series under 10 chapters that the reader has not started, fewest first. */
export function shortReads(server: SeriesCard[], limit = 20): SeriesCard[] {
  return server
    .filter((s) => s.chapters > 0 && s.chapters < 10 && s.read === 0)
    .sort((a, b) => a.chapters - b.chapters)
    .slice(0, limit);
}

/** Read again: shelf series with everything read, most recently read first. */
export function readAgain(shelf: SeriesCard[], limit = 20): SeriesCard[] {
  return shelf
    .filter((s) => s.chapters > 0 && s.unread === 0)
    .sort((a, b) => (b.last_read_at ?? '').localeCompare(a.last_read_at ?? ''))
    .slice(0, limit);
}

/** Home's line under the greeting: "2 new chapters today, 14 waiting on your shelf". */
export function homeLine(newToday: number, waiting: number): string {
  const parts: string[] = [];
  if (newToday) parts.push(`${newToday} new ${newToday === 1 ? 'chapter' : 'chapters'} today`);
  if (waiting) parts.push(`${waiting} waiting on your shelf`);
  if (!parts.length) return 'Everything on your shelf is read';
  return parts.join(', ');
}

/** One update per series, newest first: the newest chapter of each. */
export function seriesOf(ups: Update[]): Update[] {
  const seen = new Set<number>();
  return ups.filter((u) => (seen.has(u.series_id) ? false : (seen.add(u.series_id), true)));
}

/**
 * New on your server: series not on the shelf, in the order their newest chapter arrived; series with
 * chapters but no recent download follow, A to Z.
 */
export function newSeriesOf(all: SeriesCard[], updates: Update[], limit = 20): SeriesCard[] {
  const byId = new Map(all.map((s) => [s.id, s]));
  const recent = seriesOf(updates)
    .map((u) => byId.get(u.series_id))
    .filter((s): s is SeriesCard => !!s && !s.in_library);
  const seen = new Set(recent.map((s) => s.id));
  const rest = all.filter((s) => !s.in_library && s.chapters > 0 && !seen.has(s.id));
  return [...recent, ...rest].slice(0, limit);
}
