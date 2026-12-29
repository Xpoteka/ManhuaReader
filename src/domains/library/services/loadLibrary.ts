/**
 * Loads the whole library list (1.46.0): the small form, and after the first time only what changed since. The
 * version it is at stays with the list, in memory and on the device, so also the first refresh after a start is
 * small. A server before 1.46.0 sends the list as it always did.
 */
import type { SeriesCard } from '@/domains/series/model/types';
import { cached, mark, markOf } from '@/shared/api/cache';
import type { Client } from '@/shared/api/client';

import { fillCard, mergeLibrary, type SlimLibrary } from '../model/slim';

export const libraryKey = (adultKey: string) => `library-${adultKey}`;

export async function loadLibrary(client: Client, key: string): Promise<SeriesCard[]> {
  const since = cached(client, key) ? markOf(client, key) : null;
  const a = await client.librarySlim(since);
  if (Array.isArray(a)) return mark(a, null);
  if (a.since === null) return whole(a);
  // the list may have been reloaded, or thrown away, meanwhile: then the difference fits nothing
  const base = cached<SeriesCard[]>(client, key);
  if (base && markOf(client, key) === a.since) return mark(mergeLibrary(base.data, a), a.version);
  const b = await client.librarySlim(null);
  return Array.isArray(b) ? mark(b, null) : whole(b);
}

const whole = (a: SlimLibrary) => mark(a.series.map((s) => fillCard(s, a.names)), a.version);
