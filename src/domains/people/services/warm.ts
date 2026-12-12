/**
 * People's pages made ready before they are opened (1.13.0).
 *
 * A page is fetched the moment a finger lands on a name (before the tap is over), and for the names in a
 * series' Details and Staff as soon as its About tab shows, one after the other. What was fetched is kept
 * where the page looks first (cache.ts), so it opens on it at once; what a list already knows of somebody
 * (name, picture, roles) is kept too, and the page opens on that when the rest is still on its way.
 *
 * The server looks people up ahead of time as well. When it hasn't got somebody's details yet, its first
 * answer comes at once with what it has ("pending") and a second request waits for the rest
 * (`completePerson`), so nothing ever stands behind a look-up.
 */
import { Image } from 'expo-image';
import { Dimensions, PixelRatio, Platform } from 'react-native';

import type { Client } from '@/shared/api/client';
import type { PersonBrief, PersonPage, PersonWork } from '../model/types';
import { cached, keep, load } from '@/shared/api/cache';
import { timeline } from '../model/people';
import { pickSize } from '@/shared/lib/pictures';

/** The key a person's page is kept under (useApi and the warm-up share it). */
export const personKey = (id: number) => `person-${id}`;
const briefKey = (id: number) => `person-brief-${id}`;
const fullKey = (id: number) => `person-full-${id}`;

/** How long the server may hold the second request while it looks somebody up (seconds). */
const WAIT_S = 20;
/** A page fetched this lately is not fetched again by a touch. */
const FRESH_MS = 60_000;
/** Wide screens show a bigger portrait and bigger covers (people/[id].tsx). */
export const WIDE = 760;
export const personLayout = (width: number) => (width >= WIDE ? { portrait: 168, cover: 64 } : { portrait: 112, cover: 52 });

/** Keeps what a list knows of somebody, for their page to open on. */
export function rememberPerson(client: Client | null, p: PersonBrief): void {
  if (client) keep(client, briefKey(p.id), p);
}

/** What a list knew of them, when their page isn't here yet. */
export function knownPerson(client: Client | null, id: number): PersonBrief | null {
  return cached<PersonBrief>(client, briefKey(id))?.data ?? null;
}

/** A page with nothing but what a list knew: shown until the real one arrives. */
export function pageFromBrief(p: PersonBrief): PersonPage {
  return {
    ...p,
    alt_names: [],
    description: null,
    born: null,
    died: null,
    hometown: null,
    years_active: null,
    occupations: [],
    company_type: null,
    links: [],
    works_total: null,
    details: 'pending',
    works: [],
  };
}

/**
 * Their page with the details the server was still looking up: one request that waits for them, shared by
 * everyone who asks. `ahead`: for later (nobody is on the page), which the server puts behind the look-ups
 * somebody waits for; a page that opens meanwhile asks on its own and so moves it to the front.
 */
export function completePerson(client: Client, id: number, ahead = false): Promise<PersonPage> {
  return load(client, `${fullKey(id)}${ahead ? '-ahead' : ''}`, () => client.person(id, WAIT_S, ahead)).then((page) => keep(client, personKey(id), page));
}

/**
 * The pictures the top of a person's page shows, asked for ahead (web: they are in the browser's cache
 * when the page draws; the apps keep pictures by a key of their own, which a prefetch can't set).
 */
function warmPictures(client: Client, page: PersonPage, covers = 8): void {
  if (Platform.OS !== 'web') return;
  const { portrait, cover } = personLayout(Dimensions.get('window').width);
  const scale = PixelRatio.get();
  const urls: string[] = [];
  const add = (path: string | null | undefined, width: number, preview = false) => {
    if (!path) return;
    const pick = pickSize(path, width, scale);
    if (preview && pick.first) urls.push(client.picture(path, pick.first).uri);
    urls.push(client.picture(path, pick.size).uri);
  };
  add(page.image, portrait, true);
  for (const w of firstWorks(page.works, covers)) add(w.series_id !== null ? (w.poster ?? `/api/series/${w.series_id}/cover`) : w.image, cover);
  if (urls.length) void Image.prefetch(urls, 'memory-disk').catch(() => false);
}

/** The works the page shows first (oldest first, as the timeline starts). */
function firstWorks(works: PersonWork[], most: number): PersonWork[] {
  return timeline(works)
    .flatMap((y) => y.works)
    .slice(0, most);
}

async function warm(client: Client, id: number, ahead: boolean): Promise<PersonPage | null> {
  const had = cached<PersonPage>(client, personKey(id));
  if (had && had.data.details !== 'pending' && Date.now() - had.at < FRESH_MS) return had.data;
  try {
    return await load(client, personKey(id), () => client.person(id, 0, ahead));
  } catch {
    return null; // the page itself will say what is wrong, if somebody opens it
  }
}

/** Fetches somebody's page now (a finger landed on their name), with the pictures its top shows. */
export function warmPerson(client: Client | null, id: number): void {
  if (!client) return;
  void warm(client, id, false).then((page) => {
    if (!page) return;
    warmPictures(client, page);
    if (page.details === 'pending') void completePerson(client, id).then((full) => warmPictures(client, full)).catch(() => null);
  });
}

const lines = new WeakMap<Client, Promise<void>>();

/**
 * Fetches these people's pages one after the other, the first ones first (a series' About tab: who wrote
 * it, who drew it, who publishes it, then its staff). One request at a time, and only what the pages say,
 * not their pictures: the pictures on the screen keep the connections, and most of these pages are never
 * opened (the pictures of the one that is are asked for when a finger lands on the name).
 */
export function warmPeople(client: Client | null, ids: number[], most = 12): void {
  if (!client || !ids.length) return;
  const list = [...new Set(ids)].slice(0, most);
  const after = lines.get(client) ?? Promise.resolve();
  const line = after.then(async () => {
    const waiting: number[] = [];
    for (const id of list) {
      const page = await warm(client, id, true);
      if (page?.details === 'pending') waiting.push(id);
    }
    // those the server was still looking up: each when it is there
    for (const id of waiting) await completePerson(client, id, true).catch(() => null); // (their page asks again when it is opened)
  });
  lines.set(client, line);
}
