/**
 * What the Library lists: the server's series and books mixed, or offline the series saved on this device;
 * which of them this library and the filters choose from (`pool`), and what shows with the search and the
 * sort too (`shown`).
 */
import { useMemo } from 'react';

import { activeFilters, applyView, isStarted, type LibraryCard, type LibraryScope, type LibraryView, mixCards, NO_FILTERS, viewFor } from '../model/library';
import { libraryKey, loadLibrary } from '../services/loadLibrary';
import type { BookCard } from '@/domains/books/model/types';
import type { SeriesCard } from '@/domains/series/model/types';
import type { DownloadsIndexValue } from '@/domains/reader/hooks/downloads';
import { groupBySeries } from '@/domains/reader/model/offline-types';
import type { Me } from '@/domains/account/model/types';
import { useApi } from '@/shared/api/useApi';

export function useLibraryCards({
  view,
  query,
  found,
  me,
  adultKey,
  downloads,
}: {
  view: LibraryView;
  query: string;
  found: Set<number> | undefined;
  me: Me | null;
  adultKey: string;
  downloads: DownloadsIndexValue;
}) {
  const hasBooks = !!(me?.books?.ebooks || me?.books?.audiobooks);
  const series = useApi(libraryKey(adultKey), (c) => loadLibrary(c, libraryKey(adultKey)));
  const books = useApi(`books-${adultKey}-${hasBooks}`, (c) => (hasBooks ? c.books(undefined, 'server') : Promise.resolve([] as BookCard[])));
  const { data, error } = series;

  const savedBySeries = useMemo(() => {
    const m = new Map<number, number>();
    for (const g of groupBySeries(downloads.index)) m.set(g.seriesId, g.chapters.length);
    return m;
  }, [downloads.index]);

  // Offline: the series saved on this device stand in for the server's list.
  const offline = !!error && !data && downloads.supported && savedBySeries.size > 0;
  const offlineCards = useMemo<SeriesCard[]>(
    () =>
      groupBySeries(downloads.index).map((g) => ({
        id: g.seriesId,
        title: g.seriesTitle,
        cover: '',
        type: null,
        status: '',
        year: null,
        genres: [],
        adult: false,
        chapters: g.chapters.length,
        read: 0,
        unread: 0,
        last_read_at: null,
        latest_chapter: null,
        next: null,
        in_library: true,
      })),
    [downloads.index],
  );

  const all = useMemo<LibraryCard[]>(() => (offline ? offlineCards : mixCards(data ?? [], books.data ?? [])), [offline, offlineCards, data, books.data]);
  const shelfCount = useMemo(() => all.filter((s) => s.in_library).length, [all]);
  const startedCount = useMemo(() => all.filter(isStarted).length, [all]);
  const scope: LibraryScope = offline ? 'mine' : (view.scope ?? (shelfCount > 0 ? 'mine' : 'server'));
  const onDevice = !!view.filters.onDevice || offline;
  // what the filters choose from: this library, on this device when asked
  const pool = useMemo(() => {
    let list = all;
    if (scope === 'mine' && !offline) list = list.filter((s) => s.in_library);
    if (scope === 'started') list = list.filter(isStarted);
    if (onDevice) list = list.filter((s) => !s.book && savedBySeries.has(s.id));
    return list;
  }, [all, scope, onDevice, offline, savedBySeries]);
  // offline the cards have no dates and no reading state to sort by (A to Z), and don't say what is 18+
  const shownView = useMemo(() => (offline ? { ...viewFor(view, false), sort: 'title' as const, reverse: false } : view), [view, offline]);
  // the search, the filters and the sort, all three at once
  const shown = useMemo(() => applyView(pool, shownView, query, undefined, found), [pool, shownView, query, found]);
  // a search in My library: how many more the same search and filters find in the rest of the server
  const outside = useMemo(() => {
    if (!query || scope !== 'mine' || offline) return 0;
    const rest = all.filter((s) => !s.in_library && (!onDevice || (!s.book && savedBySeries.has(s.id))));
    return applyView(rest, shownView, query, undefined, found).length;
  }, [all, scope, offline, onDevice, savedBySeries, shownView, query, found]);

  // a search the filters hide something from (1.50.0): how many it finds without them, in this library, or if
  // that is nothing more, in everything (`everywhere`)
  const unfiltered = useMemo(() => {
    if (!query || offline || !activeFilters(shownView.filters)) return null;
    const hits = applyView(all, { ...shownView, filters: NO_FILTERS }, query, undefined, found);
    const here = scope === 'mine' ? hits.filter((s) => s.in_library).length : scope === 'started' ? hits.filter(isStarted).length : hits.length;
    if (here > shown.length) return { count: here, everywhere: false };
    return hits.length > shown.length + outside ? { count: hits.length, everywhere: true } : null;
  }, [all, scope, offline, shownView, query, found, shown.length, outside]);
  /** How many this library has, whatever the filters. */
  const total = scope === 'mine' && !offline ? shelfCount : scope === 'started' ? startedCount : all.length;

  return { total, unfiltered, series, books, hasBooks, savedBySeries, offline, all, shelfCount, startedCount, scope, onDevice, pool, shown, shownView, outside };
}
