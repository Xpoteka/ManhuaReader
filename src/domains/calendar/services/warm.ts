/**
 * The Calendar's data, made ready before the tab is opened.
 *
 * Local arrivals (`releases`, arrived books) and optional external calendars (ManhuaScraper, Chaptarr)
 * keep separate cache keys so slow or offline external services never block the agenda from opening.
 * Both are warmed quietly once signed in and on touch/hover of the Calendar nav item so switching to
 * Calendar renders straight from cache.
 */
import { Image } from 'expo-image';
import { PixelRatio, Platform } from 'react-native';

import type { Me } from '@/domains/account/model/types';
import type { UpcomingBook } from '@/domains/books/model/types';
import type { ArrivedDay, ReleaseCalendar, ReleasePage } from '../model/types';
import { cached, isFresh, load as loadOnce } from '@/shared/api/cache';
import type { Client } from '@/shared/api/client';
import { pickSize } from '@/shared/lib/pictures';

export type AgendaLocal = { first: ReleasePage; arrived: ArrivedDay[] };
export type AgendaExtras = { cal: ReleaseCalendar | null; upcoming: UpcomingBook[] };

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Warmed this lately: focus and hover reuse the cached data without another request. */
export const CALENDAR_FRESH_MS = 30_000;
/** The days ahead the Calendar opens with (1.46.0); the rest is asked for on the way down. */
const FIRST_DAYS = 14;
/** Row cover width in calendar.tsx (points). */
const COVER_WIDTH = 40;
/** Most covers prefetched on web hover/pressIn (those around Today). */
const MAX_WARM_COVERS = 12;

/** Whose releases the agenda shows: the reader's library, or everything on the server (1.50.0). */
export type AgendaScope = 'mine' | 'server';
/** What the reader picked, else their own library once there is something in it. */
export const agendaScope = (me: Me | null, picked: AgendaScope | null): AgendaScope => picked ?? (me?.on_shelf ? 'mine' : 'server');
const of = (scope: AgendaScope) => (scope === 'mine' ? '-mine' : '');

export const agendaLocalKey = (adultKey: string, hasBooks: boolean, scope: AgendaScope = 'server') => `agenda-local-${adultKey}-${hasBooks}${of(scope)}`;
export const agendaExtrasKey = (adultKey: string, connected: boolean, chaptarr: boolean, scope: AgendaScope = 'server') =>
  `agenda-extras-${adultKey}-${connected}-${chaptarr}${of(scope)}`;

export function calendarFlags(me: Me | null): { adultKey: string; connected: boolean; hasBooks: boolean; chaptarr: boolean } {
  return {
    adultKey: me?.show_adult ? 'adult-on' : 'adult-off',
    connected: !!me?.scraper,
    hasBooks: !!(me?.books && me.books.ebooks + me.books.audiobooks > 0),
    chaptarr: !!me?.chaptarr,
  };
}

export async function fetchAgendaLocal(client: Client, hasBooks: boolean, now = Date.now(), scope: AgendaScope = 'server'): Promise<AgendaLocal> {
  const [first, arrived] = await Promise.all([
    client.releases(undefined, 14, scope),
    // books (1.6.0): what came in the last months; an extra
    hasBooks ? client.arrivedBooks(isoDay(new Date(now - 120 * DAY))).catch(() => []) : Promise.resolve([]),
  ]);
  if (scope === 'server') return { first, arrived };
  return { first, arrived: arrived.map((d) => ({ ...d, items: d.items.filter((b) => b.in_library) })).filter((d) => d.items.length) };
}

export async function fetchAgendaExtras(
  client: Client,
  connected: boolean,
  chaptarr: boolean,
  fresh = false,
  now = Date.now(),
  whole = false,
  scope: AgendaScope = 'server',
): Promise<AgendaExtras> {
  const [cal, upcoming] = await Promise.all([
    // the release calendar is an extra: the agenda goes on without it
    connected
      ? client.calendar(isoDay(new Date(now - 2 * DAY)), isoDay(new Date(now + 36 * DAY)), scope, fresh, whole ? undefined : isoDay(new Date(now + FIRST_DAYS * DAY))).catch(() => null)
      : Promise.resolve(null),
    chaptarr
      ? client
          .upcomingBooks(isoDay(new Date(now - 2 * DAY)), isoDay(new Date(now + 120 * DAY)), fresh)
          .then((r) => r.items)
          .catch(() => [])
      : Promise.resolve([]),
  ]);
  return { cal, upcoming: scope === 'mine' ? upcoming.filter((u) => u.mine !== false) : upcoming };
}

/**
 * Prefetches the cover thumbnails around Today (web only: native apps use custom cacheKeys that
 * Image.prefetch cannot set, see people/services/warm.ts).
 */
function warmAgendaPictures(client: Client, local?: AgendaLocal | null, extras?: AgendaExtras | null): void {
  if (Platform.OS !== 'web') return;
  const scale = PixelRatio.get();
  const seen = new Set<string>();
  const add = (path: string | null | undefined) => {
    if (!path || seen.size >= MAX_WARM_COVERS) return;
    const pick = pickSize(path, COVER_WIDTH, scale);
    seen.add(client.picture(path, pick.size).uri);
  };
  for (const day of (local?.first.days ?? []).slice(0, 2)) {
    for (const g of day.items) add(g.poster ?? `/api/series/${g.series_id}/cover`);
  }
  for (const w of extras?.cal?.watch ?? []) {
    if (w.status === 'delayed' && w.series_id) add(`/api/series/${w.series_id}/cover`);
  }
  for (const e of extras?.cal?.entries ?? []) {
    if ((e.kind === 'known' || e.kind === 'estimate') && e.series_id) add(`/api/series/${e.series_id}/cover`);
  }
  if (seen.size) void Image.prefetch([...seen], 'memory-disk').catch(() => false);
}

/**
 * Warms the Calendar's cache entries if stale, deduplicating in-flight requests with the Calendar screen.
 * Safe to call repeatedly on hover/pressIn or background idle.
 */
export function warmCalendar(client: Client | null, me: Me | null, opts: { pictures?: boolean; scope?: AgendaScope | null } = {}): void {
  if (!client || !me) return;
  const scope = agendaScope(me, opts.scope ?? null);
  const { adultKey, connected, hasBooks, chaptarr } = calendarFlags(me);
  const localKey = agendaLocalKey(adultKey, hasBooks, scope);
  const extrasKey = agendaExtrasKey(adultKey, connected, chaptarr, scope);

  const localPromise = isFresh(client, localKey, CALENDAR_FRESH_MS)
    ? null
    : loadOnce(client, localKey, () => fetchAgendaLocal(client, hasBooks, Date.now(), scope)).catch(() => null);

  const extrasPromise =
    !(connected || chaptarr) || isFresh(client, extrasKey, CALENDAR_FRESH_MS)
      ? null
      : loadOnce(client, extrasKey, () => fetchAgendaExtras(client, connected, chaptarr, false, Date.now(), false, scope)).catch(() => null);

  if (opts.pictures && Platform.OS === 'web') {
    const localWait = localPromise ?? Promise.resolve(cached<AgendaLocal>(client, localKey)?.data ?? null);
    const extrasWait = extrasPromise ?? Promise.resolve(cached<AgendaExtras>(client, extrasKey)?.data ?? null);
    void Promise.all([localWait, extrasWait]).then(([local, extras]) => {
      if (local || extras) warmAgendaPictures(client, local, extras);
    });
  }
}
