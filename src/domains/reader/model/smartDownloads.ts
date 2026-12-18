/**
 * Smart downloads (apps): every unread chapter of the series the reader is on is saved to the device by
 * itself, for a set number of series from My library. Pure rules, unit tested; the watcher is
 * services/smart.ts.
 */
import type { SeriesCard, SeriesDetail } from '@/domains/series/model/types';
import type { QueueItem } from './offline-types';

/** The choices in On this device: off, or how many series are looked after. */
export const SMART_COUNTS = [0, 3, 5, 10] as const;

type State = 'none' | 'queued' | 'downloading' | 'done';

const time = (s: string | null | undefined): number => {
  const n = s ? Date.parse(s) : NaN;
  return Number.isFinite(n) ? n : 0;
};

/**
 * The series smart downloads look after: in My library, with something unread, not finished or dropped by
 * the reader. The ones read most recently come first, then those never opened, newest arrivals first.
 */
export function seriesToSmartSave(cards: SeriesCard[], count: number): SeriesCard[] {
  if (count <= 0) return [];
  return cards
    .filter((c) => c.in_library !== false && c.unread > 0 && c.my_status !== 'completed' && c.my_status !== 'dropped')
    .sort((a, b) => time(b.last_read_at) - time(a.last_read_at) || time(b.updated_at) - time(a.updated_at) || a.id - b.id)
    .slice(0, count);
}

/** The unread chapters of a series that are not on the device, queued or saving, in reading order. */
export function unreadToSave(series: Pick<SeriesDetail, 'title' | 'chapter_list'>, stateOf: (chapterId: number) => State): QueueItem[] {
  return [...series.chapter_list]
    .filter((ch) => !ch.progress?.completed && stateOf(ch.id) === 'none')
    .sort((a, b) => a.number - b.number)
    .map((ch) => ({ chapterId: ch.id, label: ch.label, seriesTitle: series.title }));
}

/** One queue from several series, taking turns: every series' next chapter comes before anyone's second. */
export function takeTurns(lists: QueueItem[][]): QueueItem[] {
  const out: QueueItem[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}
