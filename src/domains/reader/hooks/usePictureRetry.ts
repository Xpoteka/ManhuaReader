/**
 * Loads a page picture until it is there (1.52.0): asks again after a failure or a long silence
 * (model/pictureRetry.ts), at once when the connection comes back, and after the last try on a tap.
 * On Android it also waits a moment for a picture that is already being fetched ahead, so that it isn't
 * downloaded twice.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { retryDelay, STALE_MS, STALL_MS } from '../model/pictureRetry';
import { arriving, showing } from '../services/pictureLoads';
import { subscribeReachability } from '@/shared/lib/connection';

/** How long a picture on the screen waits for its fetch ahead before it asks by itself (ms). */
export const ARRIVING_MS = 1_500;

type Load = {
  uri: string;
  /** Changes for every new try: the picture's view is made anew with it, which drops the old request. */
  turn: number;
  /** Being fetched ahead: this one waits for it. */
  waiting: boolean;
  /** Not asked for again by itself any more. */
  gaveUp: boolean;
};

const first = (uri: string): Load => ({ uri, turn: 0, waiting: Platform.OS === 'android' && arriving(uri) !== null, gaveUp: false });

export function usePictureRetry(uri: string, onFailed: () => void) {
  const [load, setLoad] = useState(() => first(uri));
  if (load.uri !== uri) setLoad(first(uri));

  const failures = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heardAt = useRef(0);
  const release = useRef<(() => void) | null>(null);
  const onFailedRef = useRef(onFailed);
  useEffect(() => {
    onFailedRef.current = onFailed;
  }, [onFailed]);

  const quiet = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    if (stallTimer.current) clearTimeout(stallTimer.current);
    retryTimer.current = stallTimer.current = null;
  }, []);

  /** Asks for the picture anew. */
  const again = useCallback(() => {
    quiet();
    release.current ??= showing(uri);
    setLoad((l) => (l.uri === uri ? { ...l, turn: l.turn + 1, waiting: false, gaveUp: false } : l));
  }, [uri, quiet]);

  const failed = useCallback(() => {
    if (retryTimer.current) return; // counted already
    quiet();
    onFailedRef.current();
    const wait = retryDelay(++failures.current);
    if (wait !== null) {
      retryTimer.current = setTimeout(again, wait);
      return;
    }
    release.current?.();
    release.current = null;
    setLoad((l) => (l.uri === uri ? { ...l, gaveUp: true } : l));
  }, [uri, quiet, again]);

  /** Something was heard of the request: its silence is measured from here. */
  const heard = useCallback(() => {
    heardAt.current = Date.now();
    if (Platform.OS === 'web' || !/^https?:/.test(uri)) return; // a browser gives up by itself, and says so
    if (stallTimer.current) clearTimeout(stallTimer.current);
    stallTimer.current = setTimeout(failed, STALL_MS);
  }, [uri, failed]);

  const loaded = useCallback(() => {
    quiet();
    failures.current = 0;
    release.current?.();
    release.current = null;
  }, [quiet]);

  useEffect(() => {
    failures.current = 0;
    release.current = /^https?:/.test(uri) ? showing(uri) : null;
    return () => {
      quiet();
      release.current?.();
      release.current = null;
    };
  }, [uri, quiet]);

  const { waiting, gaveUp, turn } = load;
  // the clock runs from here, not from the picture's "load started": Android can lose that event
  useEffect(() => {
    if (!waiting) heard();
  }, [waiting, turn, heard]);

  useEffect(() => {
    if (!waiting) return;
    let over = false;
    const go = () => {
      if (over) return;
      over = true;
      setLoad((l) => (l.uri === uri ? { ...l, waiting: false } : l));
    };
    const timer = setTimeout(go, ARRIVING_MS);
    void (arriving(uri) ?? Promise.resolve()).then(go);
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [waiting, uri]);

  useEffect(
    () =>
      subscribeReachability((online) => {
        if (!online) return;
        const silent = stallTimer.current !== null && Date.now() - heardAt.current >= STALE_MS;
        if (!retryTimer.current && !gaveUp && !silent) return;
        failures.current = 0;
        again();
      }),
    [again, gaveUp],
  );

  const tapped = useCallback(() => {
    failures.current = 0;
    again();
  }, [again]);

  return { turn, waiting, gaveUp, heard, loaded, failed, tapped };
}
