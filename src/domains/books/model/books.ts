/** Books and audiobooks (1.6.0): the words and sorts the screens share. */
import type { AudioChapter, BookCard, TextLine, TextSection } from './types';
import { andList, N_, t, translated } from '@/shared/i18n/i18n';

export type BookSort = 'title' | 'author' | 'added' | 'read' | 'series';

export const BOOK_SORTS: { value: BookSort; label: string }[] = translated([
  { value: 'added', label: N_('Newest') },
  { value: 'read', label: N_('Last read') },
  { value: 'title', label: N_('Title') },
  { value: 'author', label: N_('Author') },
  { value: 'series', label: N_('Series') },
]);

/** "Matt Dinniman", "A and B", "A, B and C". */
export function names(list: string[]): string {
  return andList(list);
}

/** "Dungeon Crawler Carl, book 8". */
export function seriesLine(b: Pick<BookCard, 'series' | 'series_index'>): string | null {
  if (!b.series) return null;
  return b.series_index !== null && b.series_index !== undefined ? t('{series}, book {n}', { series: b.series, n: b.series_index }) : b.series;
}

/** What a book is in a word: Audiobook, EPUB, PDF, or its files' format. */
export function formatLabel(b: Pick<BookCard, 'kind' | 'format'>): string {
  if (b.kind === 'audiobook') return t('Audiobook');
  return b.format ? b.format.toUpperCase() : t('Download only');
}

/** The second line under a cover: the author, or how far the reader is. */
export function bookSubtitle(b: BookCard): string {
  const p = b.progress;
  if (p?.completed) return t('Finished');
  if (p && p.fraction > 0) {
    if (b.kind === 'audiobook' && b.duration) return t('{time} left', { time: lengthText(b.duration * (1 - p.fraction)) });
    return t('{percent}% read', { percent: Math.round(p.fraction * 100) });
  }
  return names(b.authors) || formatLabel(b);
}

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase();

export function sortBooks(list: BookCard[], sort: BookSort): BookCard[] {
  const out = [...list];
  const byTitle = (a: BookCard, b: BookCard) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
  if (sort === 'title') out.sort(byTitle);
  else if (sort === 'author') out.sort((a, b) => norm(a.authors[0]).localeCompare(norm(b.authors[0])) || byTitle(a, b));
  else if (sort === 'added') out.sort((a, b) => b.added_at.localeCompare(a.added_at) || byTitle(a, b));
  else if (sort === 'read') out.sort((a, b) => (b.progress?.updated_at ?? '').localeCompare(a.progress?.updated_at ?? '') || byTitle(a, b));
  else out.sort((a, b) => norm(a.series || '￿').localeCompare(norm(b.series || '￿')) || (a.series_index ?? 1e9) - (b.series_index ?? 1e9) || byTitle(a, b));
  return out;
}

/** Search in titles, authors, narrators and series. */
export function searchBooks(list: BookCard[], q: string): BookCard[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((b) => {
    const hay = [b.title, ...b.authors, ...b.narrators, b.series ?? ''].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// ---------------------------------------------------------------- the audiobook clock

/** Where each file starts on the book's clock, and the whole length (null while a length is unknown). */
export function fileStarts(durations: (number | null)[]): { starts: number[]; total: number | null } {
  const starts: number[] = [];
  let t = 0;
  let known = true;
  for (const d of durations) {
    starts.push(t);
    if (d === null || !Number.isFinite(d)) known = false;
    t += d ?? 0;
  }
  return { starts, total: known ? t : null };
}

/** The file and the time in it for a time on the book's clock. */
export function locate(starts: number[], time: number): { file: number; offset: number } {
  let file = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= time + 0.001) file = i;
  return { file, offset: Math.max(0, time - (starts[file] ?? 0)) };
}

/** The chapter playing at `time` (index), or -1. */
export function chapterAt(chapters: AudioChapter[], time: number): number {
  let at = -1;
  for (let i = 0; i < chapters.length; i++) if (chapters[i].start <= time + 0.25) at = i;
  return at;
}

/** "1:02:03" or "2:03". */
export function clock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '--:--';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** "20 h 2 min", "45 min". */
export function lengthText(seconds: number | null | undefined): string | null {
  if (!seconds) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h ? (m ? t('{h} h {m} min', { h, m }) : t('{h} h', { h })) : t('{m} min', { m: Math.max(1, m) });
}

// ---------------------------------------------------------------- an audiobook's text (1.16.0)

/** The section of the text read at `time` (index), or -1 where the audiobook has no text (credits, before the start). */
export function sectionAt(sections: TextSection[], time: number): number {
  let lo = 0;
  let hi = sections.length - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sections[mid].start <= time + 0.05) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (at < 0) return -1;
  // the last section goes on to the end of the book: the clock can run a little past what the server knew
  return time < sections[at].end || at === sections.length - 1 ? at : -1;
}

/** The line read at `time` (index): the last one that has started. */
export function lineAt(lines: TextLine[], time: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let at = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= time + 0.05) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return at;
}
