/**
 * Which page pictures are on their way right now (1.52.0): those a page on the screen loads itself
 * (`showing`) and those fetched ahead (`fetchAhead`). Android's picture loader does not notice that the
 * same picture is asked for by both, so without this it was downloaded twice.
 */
import { Image } from 'expo-image';
import { Platform } from 'react-native';

import { again, type PageSource } from './pageSource';

/** A picture fetched ahead that has not arrived by then counts as failed (ms). */
export const AHEAD_LIMIT_MS = 30_000;

const onScreen = new Map<string, number>();
const showingListeners = new Set<(any: boolean) => void>();
/** How often a picture's fetch ahead failed so far. */
const tries = new Map<string, number>();
const fetching = new Map<string, Promise<boolean>>();

/** A page on the screen loads this picture itself, until the returned function is called. */
export function showing(uri: string): () => void {
  const wasEmpty = onScreen.size === 0;
  onScreen.set(uri, (onScreen.get(uri) ?? 0) + 1);
  if (wasEmpty) for (const l of [...showingListeners]) l(true);
  let over = false;
  return () => {
    if (over) return;
    over = true;
    const had = onScreen.get(uri);
    if (had === undefined) return;
    if (had > 1) onScreen.set(uri, had - 1);
    else onScreen.delete(uri);
    if (onScreen.size === 0) for (const l of [...showingListeners]) l(false);
  };
}

export const isShowing = (uri: string): boolean => onScreen.has(uri);
/** Whether any page on the screen still waits for its picture. */
export const anyShowing = (): boolean => onScreen.size > 0;

/** Runs whenever visible pages begin loading or all finish (`anyShowing()` flips). */
export function subscribeShowing(listener: (any: boolean) => void): () => void {
  showingListeners.add(listener);
  return () => void showingListeners.delete(listener);
}

/** The picture's fetch ahead while it is under way (true once it is on the device). */
export const arriving = (uri: string): Promise<boolean> | null => fetching.get(uri) ?? null;

/** Fetches a picture onto the device for later: whether it arrived. Never rejects; one fetch however many ask. */
export function fetchAhead(src: PageSource, onHung?: (settled: Promise<unknown>) => void): Promise<boolean> {
  const had = fetching.get(src.uri);
  if (had) return had;
  const { headers } = again(src, tries.get(src.uri) ?? 0);
  const work = (
    Platform.OS === 'web'
      ? Image.prefetch(src.uri, 'disk')
      : // for later: the server makes it after whatever somebody waits for
        Image.prefetch(src.uri, { cachePolicy: 'disk', headers: { ...headers, Purpose: 'prefetch' } })
  ).catch(() => false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      onHung?.(work);
      resolve(false);
    }, AHEAD_LIMIT_MS);
  });
  const got = Promise.race([work, limit]).then((ok) => {
    clearTimeout(timer);
    fetching.delete(src.uri);
    if (ok) tries.delete(src.uri);
    else tries.set(src.uri, (tries.get(src.uri) ?? 0) + 1);
    return ok;
  });
  fetching.set(src.uri, got);
  return got;
}

/** Tests start with nothing on its way. */
export function forgetLoads(): void {
  onScreen.clear();
  fetching.clear();
  tries.clear();
}
