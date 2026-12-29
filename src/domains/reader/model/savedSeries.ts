/** A series page made of the chapters saved on this device, for when there is no connection and no kept page (1.47.0). */
import type { OfflineEntry } from './offline-types';
import type { ChapterDetail, Progress } from './types';
import type { ChapterItem, SeriesDetail } from '@/domains/series/model/types';

/** What a saved chapter's own file adds to its line in the index. */
export type SavedCopy = Pick<ChapterDetail, 'title' | 'volume' | 'progress'>;

/** Pure, unit tested. Null: nothing of the series is saved. Places read here are added by `useWithPlaces`. */
export function savedSeries(seriesId: number, entries: OfflineEntry[], copies: ReadonlyMap<number, SavedCopy | null> = new Map()): SeriesDetail | null {
  const mine = entries.filter((e) => e.seriesId === seriesId).sort((a, b) => a.number - b.number);
  if (!mine.length) return null;
  const list = mine.map((e): ChapterItem => {
    const copy = copies.get(e.chapterId);
    return {
      id: e.chapterId,
      number: e.number,
      label: e.label,
      title: copy?.title ?? null,
      volume: copy?.volume ?? null,
      progress: (copy?.progress as Progress | null | undefined) ?? null,
      pages: e.pages,
      published_at: null,
    };
  });
  const read = list.filter((c) => c.progress?.completed).length;
  return {
    id: seriesId,
    title: mine[0].seriesTitle,
    cover: '',
    type: null,
    status: '',
    year: null,
    genres: [],
    adult: false,
    chapters: list.length,
    read,
    unread: list.length - read,
    last_read_at: null,
    latest_chapter: list[list.length - 1].number,
    next: list.find((c) => !c.progress?.completed) ?? null,
    in_library: true,
    tags: [],
    description: null,
    authors: [],
    artists: [],
    alt_titles: [],
    url: null,
    total_chapters: list.length,
    chapter_list: list,
  };
}
