/**
 * Covers of the next rows, fetched before they scroll in (1.46.0). A list draws a few screens ahead by itself,
 * a few rows at a time; a quick flick outruns that, and showed blocks of colour. Fetched here they only have to
 * be drawn. Each picture once, never on mobile data or a slow connection, bounded to a few concurrent fetches
 * and paused while the comic reader is open so covers never starve visible pages (1.52.1).
 */
import { Image } from 'expo-image';
import { PixelRatio, Platform } from 'react-native';

import type { Client } from '@/shared/api/client';
import { lite } from './connection';
import { pickSize } from './pictures';

type Queued = {
  cacheKey: string;
  uri: string;
  token: string | null;
};

const asked = new Set<string>();
const MOST = 1_000;
/** Maximum concurrent cover prefetches so visible images always keep OkHttp/Glide headroom. */
export const MAX_CONCURRENT = 3;
/** A cover prefetch that has not settled by then releases its slot so hung Android sockets cannot deadlock the queue (ms). */
export const PREFETCH_TIMEOUT_MS = 15_000;

let queue: Queued[] = [];
let active = 0;
let paused = false;
let epoch = 0;
const timers = new Set<ReturnType<typeof setTimeout>>();

function pump(): void {
  if (paused || lite()) {
    queue = [];
    return;
  }
  while (active < MAX_CONCURRENT && queue.length > 0) {
    const next = queue.shift()!;
    if (asked.has(next.cacheKey)) continue;
    asked.add(next.cacheKey);
    while (asked.size > MOST) asked.delete(asked.keys().next().value!);
    active++;
    const gen = epoch;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      timers.delete(timer);
      if (gen !== epoch) return;
      active = Math.max(0, active - 1);
      if (!paused) pump();
    };
    const timer = setTimeout(done, PREFETCH_TIMEOUT_MS);
    timers.add(timer);
    const got =
      Platform.OS === 'web' || !next.token
        ? Image.prefetch(next.uri, 'disk')
        : Image.prefetch(next.uri, { cachePolicy: 'disk', headers: { Authorization: `Bearer ${next.token}` } });
    void got.catch(() => false).finally(done);
  }
}

/** Pauses (and clears pending) cover prefetches while e.g. the comic reader is open; resumes accepting requests when false. */
export function setAheadPicturesPaused(now: boolean): void {
  paused = now;
  if (now) queue = [];
}

/** `paths`: API paths of pictures shown `width` points wide. Never fails. */
export function fetchPicturesAhead(client: Client | null, paths: (string | null | undefined)[], width: number): void {
  if (!client || paused || lite()) return;
  const next: Queued[] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    if (!path) continue;
    const pic = client.picture(path, pickSize(path, width, PixelRatio.get()).size);
    if (asked.has(pic.cacheKey) || seen.has(pic.cacheKey)) continue;
    seen.add(pic.cacheKey);
    // Kept under the key `Picture` looks for: in the apps that is the address without the token, so there the
    // sign-in goes in a header (a prefetch can't be given a key of its own)
    next.push({
      cacheKey: pic.cacheKey,
      uri: Platform.OS === 'web' ? pic.uri : pic.cacheKey,
      token: client.token ?? null,
    });
  }
  // Drop stale queued covers from earlier scroll positions; keep queue bounded to the latest scroll neighborhood
  queue = next;
  pump();
}

/** Tests start with nothing fetched or queued. */
export function forgetAhead(): void {
  epoch++;
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  asked.clear();
  queue = [];
  active = 0;
  paused = false;
}
