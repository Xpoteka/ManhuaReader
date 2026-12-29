import { useFocusEffect } from 'expo-router';
import { type SetStateAction, useCallback, useEffect, useRef, useState } from 'react';

import type { Client } from './client';
import { ApiError } from './client';
import { cached, forget, isFresh, keep, load as loadOnce, mutationsSettled, needsFirstLoad, restore } from './cache';
import { useLanguageStamp } from '@/shared/i18n/stamp';
import { useSession } from '@/shared/session/session';

/** Default focus refetch cooldown: skips redundant network hits on rapid tab switching while mutations invalidate immediately. */
const DEFAULT_STALE_MS = 15_000;

/**
 * Loads data from the API when the screen comes into view (so progress made in the reader shows up
 * when coming back). Keeps the last data while reloading.
 *
 * 1.11.0: what a key loaded is shared by every screen that asks for that key (cache.ts), so a screen opens
 * on it straight away, and an answer equal to the last one keeps the same objects: nothing draws again.
 * 1.46.0: after a start it opens on what the device kept (kept.ts), also without a connection. `checked`:
 * the server has answered since the screen came up (or could not be reached), for what must not act on an
 * old answer, such as the place a book opens at.
 * 1.47.0: `cutOff`: the last try did not reach the server, so what shows is what the device kept.
 * 1.51.1: `current`: the data is this key's own, not the last key's that shows until this one's arrives.
 */
export function useApi<T>(key: string, load: (client: Client, pull: boolean) => Promise<T>, staleMs = DEFAULT_STALE_MS) {
  const { client, handleError } = useSession();
  const language = useLanguageStamp(); // another one: the server's own texts are asked for again (1.48.0)
  const [held, setHeld] = useState<{ key: string; data: T } | null>(() => {
    const c = cached<T>(client, key);
    return c ? { key, data: c.data } : null;
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [checkedKey, setCheckedKey] = useState<string | null>(null);
  const [cutOffKey, setCutOffKey] = useState<string | null>(null);
  const seq = useRef(0);
  // the last data, of whichever key (a new key shows the old data until its own arrives, as before)
  const data = held?.data ?? null;

  const run = useCallback(
    async (pull = false, respectFresh = false) => {
      if (!client) return;
      // nothing in memory: what the device kept from the last time shows while the server is asked (1.46.0)
      if (!cached(client, key)) await restore(client, key);
      const c = cached<T>(client, key);
      if (c) setHeld((h) => (h && h.key === key && h.data === c.data ? h : { key, data: c.data }));
      if (respectFresh && !pull) {
        // a change still on its way (made on the screen just left): what it changed, not what was kept
        const busy = mutationsSettled(client);
        if (busy) await busy;
      }
      if (respectFresh && !pull && isFresh(client, key, staleMs)) {
        setLoading(false);
        setCheckedKey(key);
        return;
      }
      const mine = ++seq.current;
      if (pull) setRefreshing(true);
      try {
        const result = await loadOnce(client, key, () => load(client, pull));
        if (mine === seq.current) {
          setHeld((h) => (h && h.key === key && h.data === result ? h : { key, data: result }));
          setError(null);
          setCutOffKey(null);
        }
      } catch (e) {
        const gone = e instanceof ApiError && (e.status === 404 || e.status === 403);
        if (gone) forget(client, key);
        if (mine === seq.current) {
          if (gone) setHeld((h) => (h?.key === key ? null : h));
          setError(handleError(e));
          setCutOffKey(e instanceof ApiError && e.status === 0 ? key : null);
        }
      } finally {
        if (mine === seq.current) {
          setLoading(false);
          setRefreshing(false);
          setCheckedKey(key);
        }
      }
    },
    // `key` names what `load` fetches, so a new inline `load` each render doesn't refetch; `language`: see above
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, key, handleError, staleMs, language],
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
      void run(false, true);
    }, [run]),
  );

  // 1.34.0: a screen that mounts during a navigation (Home right after signing in) can miss its first focus
  // event, and a key that never changes would then never load: the screen stayed on its skeleton. With
  // nothing kept for the key yet it loads at once; a focus arriving as well joins the same request.
  useEffect(() => {
    if (!client || !needsFirstLoad(client, key)) return;
    let live = true;
    queueMicrotask(() => {
      if (live && needsFirstLoad(client, key)) void run(false, true);
    });
    return () => {
      live = false;
    };
  }, [client, key, run]);

  const reload = useCallback((pull = false) => run(pull, false), [run]);

  return { data, error, loading: loading && data === null, refreshing, checked: checkedKey === key, cutOff: cutOffKey === key, current: held?.key === key, reload, setData };
}
