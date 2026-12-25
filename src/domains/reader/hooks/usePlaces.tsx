/** Places read on this device, for the screens under the reader, and the watcher that sends what still waits. */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { withPlaces } from '../model/place';
import { progressSaver } from '../services/progress';
import type { SeriesDetail } from '@/domains/series/model/types';
import type { Client } from '@/shared/api/client';
import { subscribeReachability } from '@/shared/lib/connection';
import { useSession } from '@/shared/session/session';

const RETRY_MS = 15_000;
const nothing = () => () => {};
const zero = () => 0;

/** Loads a series, and notes which places read here are in the answer. */
export async function loadSeries(client: Client, id: number): Promise<SeriesDetail> {
  const saver = progressSaver(client);
  const stamp = saver.stamp();
  const s = await client.series(id);
  saver.confirm(
    s.chapter_list.map((c) => c.id),
    stamp,
  );
  return s;
}

/** The series as it stands after what was just read here, without waiting for the server to say so. */
export function useWithPlaces(series: SeriesDetail | null): SeriesDetail | null {
  const { client } = useSession();
  const saver = client ? progressSaver(client) : null;
  const version = useSyncExternalStore(saver?.subscribe ?? nothing, saver?.getVersion ?? zero, zero);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version: the places changed
  return useMemo(() => (series && saver ? withPlaces(series, saver.recent()) : series), [series, saver, version]);
}

/** Drops the places kept here for chapters marked read or unread by hand. */
export function useForgetPlaces(): (chapterIds: number[]) => void {
  const { client } = useSession();
  return useCallback((ids: number[]) => client && progressSaver(client).forget(ids), [client]);
}

/** Sends places that could not go out: at start, back in front, back online, and every 15 s after a failed save. */
export function ProgressWatcher() {
  const { client, status } = useSession();
  useEffect(() => {
    if (!client || status !== 'signedIn') return;
    const saver = progressSaver(client);
    void saver.flush();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void saver.flush();
    });
    const off = subscribeReachability((online) => {
      if (online) void saver.flush();
    });
    const timer = setInterval(() => saver.retry(), RETRY_MS);
    return () => {
      sub.remove();
      off();
      clearInterval(timer);
      saver.dispose();
    };
  }, [client, status]);
  return null;
}
