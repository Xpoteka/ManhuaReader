/**
 * Loads a page picture until it is there (1.52.0+): asks again after a failure or a long silence
 * (model/pictureRetry.ts), at once when the connection comes back, and after the last try on a tap.
 *
 * - Never arms `STALL_MS` or claims `showing(uri)` until the image view has laid out with non-zero
 *   dimensions or reported load start (`heard`), so unmeasured/clipped off-screen cells never time out.
 * - Differentiates ordinary HTTP errors (`failed`, which keep `stalls` unchanged so Android Glide
 *   request coalescing stays intact) from silent stalls (`stalls++`, which adds `X-MR-Try` on Android).
 * - Handles poisoned/wrong-aspect-ratio slice loads (`rejected`) by retrying immediately once with a
 *   fresh cache-bypassing turn (`fresh++`), then hiding the bad image and backing off if it persists.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { retryDelay, STALE_MS, STALL_MS } from '../model/pictureRetry';
import { showing } from '../services/pictureLoads';
import { subscribeReachability } from '@/shared/lib/connection';

type Load = {
  uri: string;
  /** Changes for every new try: the picture's view is made anew with it, which drops the old request. */
  turn: number;
  /** Silent stall (or stale-connection) retries so far: adds `X-MR-Try` on Android to escape wedged loads. */
  stalls: number;
  /** Cache-bypassing retries after a rejected/poisoned slice load. */
  fresh: number;
  /** Current turn loaded a rejected/poisoned image and should not stay visible while backing off/given up. */
  poisoned: boolean;
  /** Not asked for again by itself any more. */
  gaveUp: boolean;
};

const first = (uri: string): Load => ({ uri, turn: 0, stalls: 0, fresh: 0, poisoned: false, gaveUp: false });

export function usePictureRetry(uri: string, onFailed: () => void) {
  const [load, setLoad] = useState(() => first(uri));
  if (load.uri !== uri) setLoad(first(uri));
  const current = load.uri === uri ? load : first(uri);

  const failures = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heardAt = useRef(0);
  const release = useRef<(() => void) | null>(null);
  const measured = useRef(false);
  const done = useRef(false);
  const gaveUpRef = useRef(false);
  const pendingStall = useRef(false);
  const pendingFresh = useRef(false);
  const freshRef = useRef(0);
  const onFailedRef = useRef(onFailed);
  useEffect(() => {
    onFailedRef.current = onFailed;
  }, [onFailed]);

  const quiet = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    if (stallTimer.current) clearTimeout(stallTimer.current);
    retryTimer.current = stallTimer.current = null;
  }, []);

  const claim = useCallback(() => {
    if (!release.current && /^https?:/.test(uri)) release.current = showing(uri);
  }, [uri]);

  const drop = useCallback(() => {
    release.current?.();
    release.current = null;
  }, []);

  /** Asks for the picture anew. */
  const again = useCallback(() => {
    quiet();
    done.current = false;
    gaveUpRef.current = false;
    const addStall = pendingStall.current ? 1 : 0;
    const addFresh = pendingFresh.current ? 1 : 0;
    pendingStall.current = false;
    pendingFresh.current = false;
    if (addFresh) freshRef.current += addFresh;
    setLoad((l) =>
      l.uri === uri
        ? {
            ...l,
            turn: l.turn + 1,
            stalls: l.stalls + addStall,
            fresh: l.fresh + addFresh,
            poisoned: false,
            gaveUp: false,
          }
        : l,
    );
  }, [uri, quiet]);

  const recordFailure = useCallback(
    (kind: 'error' | 'stall' | 'poisoned') => {
      if (retryTimer.current) return; // counted already
      quiet();
      onFailedRef.current();
      if (kind === 'stall') pendingStall.current = true;
      else if (kind === 'error') pendingStall.current = false;
      if (kind === 'poisoned') pendingFresh.current = true;
      const wait = retryDelay(++failures.current);
      if (wait !== null) {
        if (kind === 'poisoned') setLoad((l) => (l.uri === uri ? { ...l, poisoned: true } : l));
        retryTimer.current = setTimeout(again, wait);
        return;
      }
      drop();
      gaveUpRef.current = true;
      setLoad((l) => (l.uri === uri ? { ...l, gaveUp: true, ...(kind === 'poisoned' ? { poisoned: true } : null) } : l));
    },
    [uri, quiet, again, drop],
  );

  /** Ordinary load/HTTP error (e.g. 503): retries cleanly without bumping `stalls`. */
  const failed = useCallback(() => recordFailure('error'), [recordFailure]);
  const stalled = useCallback(() => recordFailure('stall'), [recordFailure]);

  const armStall = useCallback(() => {
    heardAt.current = Date.now();
    if (Platform.OS === 'web' || !/^https?:/.test(uri)) return; // a browser gives up by itself, and says so
    if (stallTimer.current) clearTimeout(stallTimer.current);
    stallTimer.current = setTimeout(stalled, STALL_MS);
  }, [uri, stalled]);

  /** Something was heard of the request (`onLoadStart` / `onProgress`): its silence is measured from here. */
  const heard = useCallback(() => {
    if (done.current || gaveUpRef.current || retryTimer.current) return;
    claim();
    armStall();
  }, [claim, armStall]);

  /**
   * View layout reported: arms `STALL_MS` and `showing(uri)` once non-zero so lost Android `onLoadStart`
   * events on visible laid-out views are still caught, while unmeasured/zero-size views never time out.
   */
  const laidOut = useCallback(
    (width: number, height: number) => {
      const visible = width > 0 && height > 0;
      measured.current = visible;
      if (done.current || gaveUpRef.current || retryTimer.current) return;
      if (!visible) {
        if (stallTimer.current) {
          clearTimeout(stallTimer.current);
          stallTimer.current = null;
        }
        drop();
        return;
      }
      claim();
      if (!stallTimer.current) armStall();
    },
    [claim, armStall, drop],
  );

  const loaded = useCallback(() => {
    quiet();
    done.current = true;
    failures.current = 0;
    pendingStall.current = false;
    pendingFresh.current = false;
    gaveUpRef.current = false;
    drop();
    setLoad((l) => (l.uri === uri && (l.gaveUp || l.poisoned) ? { ...l, gaveUp: false, poisoned: false } : l));
  }, [uri, quiet, drop]);

  /** Loaded image failed validation (e.g. whole tall page loaded into a slice box): retry uncached. */
  const rejected = useCallback(() => {
    if (retryTimer.current) return;
    if (freshRef.current === 0) {
      quiet();
      onFailedRef.current();
      failures.current++;
      freshRef.current = 1;
      done.current = false;
      gaveUpRef.current = false;
      setLoad((l) => (l.uri === uri ? { ...l, turn: l.turn + 1, fresh: l.fresh + 1, poisoned: false, gaveUp: false } : l));
      return;
    }
    recordFailure('poisoned');
  }, [uri, quiet, recordFailure]);

  useEffect(() => {
    failures.current = 0;
    done.current = false;
    gaveUpRef.current = false;
    pendingStall.current = false;
    pendingFresh.current = false;
    freshRef.current = 0;
    heardAt.current = 0;
    return () => {
      quiet();
      drop();
    };
  }, [uri, quiet, drop]);

  const { turn, stalls, fresh, poisoned, gaveUp } = current;
  // Once laid out with non-zero size, re-arm after each retry turn (or URI swap) in case Android loses onLoadStart.
  useEffect(() => {
    if (done.current || gaveUpRef.current || retryTimer.current || !measured.current) return;
    claim();
    armStall();
  }, [turn, uri, claim, armStall]);

  useEffect(
    () =>
      subscribeReachability((online) => {
        if (!online) return;
        const silent = stallTimer.current !== null && Date.now() - heardAt.current >= STALE_MS;
        if (!retryTimer.current && !gaveUp && !silent) return;
        if (silent) pendingStall.current = true;
        failures.current = 0;
        again();
      }),
    [again, gaveUp],
  );

  const tapped = useCallback(() => {
    failures.current = 0;
    again();
  }, [again]);

  return { turn, stalls, fresh, poisoned, gaveUp, laidOut, heard, loaded, failed, rejected, tapped };
}
