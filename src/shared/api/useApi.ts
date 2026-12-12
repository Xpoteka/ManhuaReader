import { useFocusEffect } from 'expo-router';
import { type SetStateAction, useCallback, useRef, useState } from 'react';

import type { Client } from './client';
import { cached, keep, load as loadOnce } from './cache';
import { useSession } from '@/shared/session/session';

/**
 * Loads data from the API when the screen comes into view (so progress made in the reader shows up
 * when coming back). Keeps the last data while reloading.
 *
 * 1.11.0: what a key loaded is shared by every screen that asks for that key (cache.ts), so a screen opens
 * on it straight away, and an answer equal to the last one keeps the same objects: nothing draws again.
 */
export function useApi<T>(key: string, load: (client: Client) => Promise<T>) {
  const { client, handleError } = useSession();
  const [held, setHeld] = useState<{ key: string; data: T } | null>(() => {
    const c = cached<T>(client, key);
    return c ? { key, data: c.data } : null;
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);
  // the last data, of whichever key (a new key shows the old data until its own arrives, as before)
  const data = held?.data ?? null;

  const run = useCallback(
    async (pull = false) => {
      if (!client) return;
      const c = cached<T>(client, key);
      if (c) setHeld((h) => (h && h.key === key && h.data === c.data ? h : { key, data: c.data }));
      const mine = ++seq.current;
      if (pull) setRefreshing(true);
      try {
        const result = await loadOnce(client, key, () => load(client));
        if (mine === seq.current) {
          setHeld((h) => (h && h.key === key && h.data === result ? h : { key, data: result }));
          setError(null);
        }
      } catch (e) {
        if (mine === seq.current) setError(handleError(e));
      } finally {
        if (mine === seq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    // `key` names what `load` fetches, so a new inline `load` each render doesn't refetch
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, key, handleError],
  );

  // a change made on this screen (a series put on the shelf ...) is kept for the other screens too
  const setData = useCallback(
    (next: SetStateAction<T | null>) => {
      setHeld((h) => {
        const cur = h?.data ?? null;
        const value = typeof next === 'function' ? (next as (old: T | null) => T | null)(cur) : next;
        if (value === null) return null;
        if (client && (!h || h.key === key)) keep(client, key, value);
        return { key, data: value };
      });
    },
    [client, key],
  );

  useFocusEffect(
    useCallback(() => {
      void run();
    }, [run]),
  );

  return { data, error, loading: loading && data === null, refreshing, reload: run, setData };
}
