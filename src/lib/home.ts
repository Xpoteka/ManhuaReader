/** The reading week and the picks on Home. Pure functions, unit tested. */
import type { Finished, SeriesCard } from './api';

/** Monday 00:00 of the week `now` is in, on this device's clock. */
export function startOfWeek(now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = (d.getDay() + 6) % 7; // Monday 0 ... Sunday 6
  d.setDate(d.getDate() - day);
  return d;
}

/** ISO 8601 week number (weeks start on Monday; week 1 holds the year's first Thursday). */
export function isoWeek(now = new Date()): number {
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Chapters finished on each day of this week, Monday first. */
export function chaptersPerDay(read: Pick<Finished, 'completed_at'>[], now = new Date()): number[] {
  const start = startOfWeek(now).getTime();
  const out = [0, 0, 0, 0, 0, 0, 0];
  for (const r of read) {
    const t = Date.parse(r.completed_at);
    if (Number.isNaN(t) || t < start) continue;
    const d = new Date(t);
    const i = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - start) / 86_400_000);
    if (i >= 0 && i < 7) out[i]++;
  }
  return out;
}

/** "9 chapters read, on 5 days", or null when nothing was read yet this week. */
export function weekLine(perDay: number[]): string | null {
  const total = perDay.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const days = perDay.filter((n) => n > 0).length;
  return `${total} ${total === 1 ? 'chapter' : 'chapters'} read, on ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** Today's position, Monday 0 to Sunday 6. */
export function todayIndex(now = new Date()): number {
  return (now.getDay() + 6) % 7;
}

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
export function discover(server: SeriesCard[], shelf: SeriesCard[], limit = 10): SeriesCard[] {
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
export function shortReads(server: SeriesCard[], limit = 10): SeriesCard[] {
  return server
    .filter((s) => s.chapters > 0 && s.chapters < 10 && s.read === 0)
    .sort((a, b) => a.chapters - b.chapters)
    .slice(0, limit);
}

/** Read again: shelf series with everything read, most recently read first. */
export function readAgain(shelf: SeriesCard[], limit = 10): SeriesCard[] {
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
