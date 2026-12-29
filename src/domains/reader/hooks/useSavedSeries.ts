/** Without a connection: the series page from the chapters saved here, and whether the server can be reached (1.47.0). */
import { useEffect, useRef, useState } from 'react';

import type { OfflineIndex } from '../model/offline-types';
import { savedSeries } from '../model/savedSeries';
import { offlineChapter } from '../services/offline';
import type { SeriesDetail } from '@/domains/series/model/types';
import { subscribeReachability } from '@/shared/lib/connection';

/** The page of `seriesId` from its saved chapters, once `wanted`; null while there is none. */
export function useSavedSeries(seriesId: number, index: OfflineIndex, wanted: boolean): SeriesDetail | null {
  const [made, setMade] = useState<{ of: OfflineIndex; page: SeriesDetail | null } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void (async () => {
      const entries = Object.values(index).filter((e) => e.seriesId === seriesId);
      // one after the other: small files, and a whole series of them at once would hold up the page
      const copies = new Map<number, Awaited<ReturnType<typeof offlineChapter>>>();
      for (const e of entries) copies.set(e.chapterId, await offlineChapter(e.chapterId));
      if (live) setMade({ of: index, page: savedSeries(seriesId, entries, copies) });
    })();
    return () => {
      live = false;
    };
  }, [wanted, seriesId, index]);
  return wanted && made?.page?.id === seriesId ? made.page : null;
}

/** How long a page waits for the server before it shows what is saved here (ms). */
const SLOW_MS = 2_000;

/** True once `waiting` has lasted a while: without a connection the first request can take 15 seconds to fail. */
export function useSlow(waiting: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting]);
  return waiting && slow;
}

/** Calls `again` when the connection comes back. */
export function useWhenBackOnline(again: () => void): void {
  const latest = useRef(again);
  useEffect(() => {
    latest.current = again;
  });
  useEffect(() => subscribeReachability((online) => online && latest.current()), []);
}
