/**
 * What screens loaded, kept for the app's session (1.11.0). Screens that load the same list (Home, the
 * Library and the search all need the whole library) share it: a screen opens on what is already here and
 * loads it again behind it, and an answer that is the same as before keeps the very same objects, so
 * nothing on screen draws again for it.
 *
 * Bounded by LRU + per-prefix ceilings so long browsing sessions (series details, warmed people, full
 * audiobook EPUB texts) cannot grow session RAM without limit.
 */
import type { Client } from './client';
import type { Kept } from './kept';

type Entry = { data: unknown; at: number; version: number; pending?: Promise<unknown>; pendingSince?: number; mark?: string | null };

// what version of the list on the server an answer is (see `mark`), until it is kept
const marks = new WeakMap<object, string | null>();

/** Says which version `data` is: kept with it, on the device too, so only what changed since is asked for (1.46.0). */
export function mark<T extends object>(data: T, version: string | null): T {
  marks.set(data, version);
  return data;
}

/** Maximum total cached API keys per signed-in client. */
export const MAX_CACHE_ENTRIES = 64;

/** Tighter caps for heavy detail payloads so they never crowd out core lists or bloat RAM. */
const BUCKET_CAPS: { prefix: string; max: number }[] = [
  { prefix: 'book-text-', max: 2 },
  { prefix: 'chapter-', max: 6 },
  { prefix: 'series-', max: 12 },
  { prefix: 'person-full-', max: 8 },
  { prefix: 'person-brief-', max: 24 },
  { prefix: 'person-', max: 20 },
  { prefix: 'book-', max: 10 },
];

function bucketFor(key: string): { prefix: string; max: number } | undefined {
  for (const b of BUCKET_CAPS) if (key.startsWith(b.prefix)) return b;
  return undefined;
}

/**
 * Whose lists these are. Normally the client itself: signing out or in elsewhere never shows another
 * account's lists. A signed-in account has a store on the device (kept.ts, 1.46.0), and every client of that
 * account (a renewed picture token makes a new one) shares it.
 */
const owners = new WeakMap<Client, Kept>();
type Owner = Client | Kept;
const ownerOf = (client: Client): Owner => owners.get(client) ?? client;

const store = new WeakMap<Owner, Map<string, Entry>>();
// monotonic mutation counter per client so invalidations within the same millisecond are strictly ordered
let seq = 0;
const invalidatedAt = new WeakMap<Owner, number>();

function entries(client: Client): Map<string, Entry> {
  const owner = ownerOf(client);
  let m = store.get(owner);
  if (!m) {
    m = new Map();
    store.set(owner, m);
  }
  return m;
}

/** This client's account keeps its lists on the device. */
export function openOwner(client: Client, kept: Kept): void {
  owners.set(client, kept);
}

/** The account signed out: nothing of it stays, in memory or on the device. */
export function dropOwner(client: Client): Promise<void> {
  store.get(ownerOf(client))?.clear();
  return owners.get(client)?.erase(true) ?? Promise.resolve();
}

/** Everything kept is thrown away, but the account stays (the 18+ choice changed). */
export function emptyOwner(client: Client): Promise<void> {
  store.get(ownerOf(client))?.clear();
  invalidate(client);
  return owners.get(client)?.erase() ?? Promise.resolve();
}

/** Puts what the device kept for `key` where screens look, unless something newer is there. True when it did. */
export async function restore(client: Client, key: string): Promise<boolean> {
  const kept = owners.get(client);
  if (!kept || cached(client, key)) return false;
  const got = await kept.read(key);
  const m = entries(client);
  const now = m.get(key);
  if (!got || (now && now.at > 0)) return false;
  // version 0: never fresh, so it is asked for again
  touch(m, key, { ...now, data: got.data, at: got.at || 1, version: 0, mark: got.mark ?? null });
  return true;
}

/** The version of the server's list that is here for `key`, if it said one. */
export const markOf = (client: Client, key: string): string | null => entries(client).get(key)?.mark ?? null;

/** The server has no such thing (any more): it is not shown from here either. */
export function forget(client: Client, key: string): void {
  entries(client).delete(key);
  void owners.get(client)?.forget(key);
}

function touch(m: Map<string, Entry>, key: string, entry: Entry) {
  m.delete(key);
  m.set(key, entry);
}

function evict(m: Map<string, Entry>, addedKey: string) {
  const bucket = bucketFor(addedKey);
  if (bucket) {
    let count = 0;
    for (const k of m.keys()) if (k.startsWith(bucket.prefix)) count++;
    if (count > bucket.max) {
      for (const [k, v] of m) {
        if (count <= bucket.max) break;
        if (k === addedKey || v.pending || !k.startsWith(bucket.prefix)) continue;
        m.delete(k);
        count--;
      }
    }
  }
  if (m.size > MAX_CACHE_ENTRIES) {
    for (const [k, v] of m) {
      if (m.size <= MAX_CACHE_ENTRIES) break;
      if (k === addedKey || v.pending) continue;
      m.delete(k);
    }
  }
}

/** Marks all currently cached entries for `client` stale so the next screen focus refetches immediately. */
export function invalidate(client: Client | null): void {
  if (client) invalidatedAt.set(ownerOf(client), ++seq);
}

// the app changed language (1.48.0): what the server wrote ("Like Solo Leveling") is asked for again
let languageCut = 0;
export function languageChanged(): void {
  languageCut = ++seq;
}
const cutOf = (client: Client) => Math.max(languageCut, invalidatedAt.get(ownerOf(client)) ?? 0);

// changes sent and not answered yet, by client (1.32.0)
const sending = new WeakMap<Owner, Set<Promise<unknown>>>();
/** The longest a screen coming back waits for a change still on its way before it decides what to load. */
export const MUTATION_WAIT_MS = 5_000;

/** Keeps track of a change (`done`: its request) until it is answered, or fails. */
export function mutating(client: Client, done: Promise<unknown>): void {
  let set = sending.get(ownerOf(client));
  if (!set) sending.set(ownerOf(client), (set = new Set()));
  set.add(done);
  const off = () => set.delete(done);
  done.then(off, off);
}

/**
 * When a change is still on its way (1.32.0): a promise that settles once every change sent so far is
 * answered (or after MUTATION_WAIT_MS); null when none is. A screen that comes back while a change is on its
 * way (a status set, then straight back to the Library) waits for it, so it loads what the change did
 * instead of keeping what it had.
 */
export function mutationsSettled(client: Client | null): Promise<void> | null {
  const set = client ? sending.get(ownerOf(client)) : undefined;
  if (!set?.size) return null;
  const all = Promise.allSettled([...set]).then(() => {});
  return Promise.race([all, new Promise<void>((done) => setTimeout(done, MUTATION_WAIT_MS))]);
}

/** True when `key` has a cached value newer than `staleMs` and after the client's last mutation. */
export function isFresh(client: Client | null, key: string, staleMs: number): boolean {
  if (!client || staleMs <= 0) return false;
  const e = entries(client).get(key);
  if (!e || e.at <= 0) return false;
  if (e.version <= cutOf(client)) return false;
  return Date.now() - e.at < staleMs;
}

/** True when this start has not loaded `key` (what the device kept does not count) and nothing is on its way (1.34.0, useApi). */
export function needsFirstLoad(client: Client, key: string): boolean {
  const e = entries(client).get(key);
  return !e || ((e.at <= 0 || e.version === 0) && !e.pending);
}

/** What `key` loaded last with this client, and when (ms since epoch). */
export function cached<T>(client: Client | null, key: string): { data: T; at: number } | undefined {
  if (!client) return undefined;
  const m = entries(client);
  const e = m.get(key);
  if (!e || e.at <= 0) return undefined;
  touch(m, key, e);
  return { data: e.data as T, at: e.at };
}

/**
 * Keeps `data` for `key`, reusing whatever in it is the same as what was kept; returns what it kept.
 * `asOf`: when it was asked for (a change answered since then makes it stale).
 */
export function keep<T>(client: Client, key: string, data: T, asOf?: number): T {
  const m = entries(client);
  const old = m.get(key);
  const next = old && old.at > 0 ? sameAs(old.data as T, data) : data;
  const version = asOf ?? ++seq;
  // a change made here on the screen (a series put on the shelf) leaves it the same version of the server's list
  const said = typeof data === 'object' && data !== null ? marks.get(data) : undefined;
  const mark = said === undefined ? (old?.mark ?? null) : said;
  const entry: Entry = old?.pending ? { data: next, at: Date.now(), version, pending: old.pending, pendingSince: old.pendingSince } : { data: next, at: Date.now(), version };
  entry.mark = mark;
  touch(m, key, entry);
  evict(m, key);
  // the same answer as before is on the device already (each language has its own)
  if (!old || old.version <= languageCut || old.data !== next || (old.mark ?? null) !== mark) owners.get(client)?.write(key, next, entry.at, mark);
  return next;
}

/**
 * Loads `key` once at a time: a screen that asks while the same list is on its way gets that answer.
 * One asked for before a change was answered may not have the change in it, so it is not joined (1.43.2).
 * The answer is kept (see `keep`).
 */
export function load<T>(client: Client, key: string, fetch: () => Promise<T>): Promise<T> {
  const m = entries(client);
  const e = m.get(key);
  if (e?.pending && (e.pendingSince ?? 0) > cutOf(client)) return e.pending as Promise<T>;
  const since = ++seq;
  const pending = fetch().then(
    (data) => {
      const cur = m.get(key);
      // a newer load of the same key is on its way, or has answered already: its answer is the one to keep
      if (cur && cur.pending !== pending && (cur.pending || cur.version > since)) return data;
      if (cur) delete cur.pending;
      return keep(client, key, data, since);
    },
    (err) => {
      const cur = m.get(key);
      if (cur?.pending === pending) delete cur.pending;
      throw err;
    },
  );
  touch(m, key, { data: e?.data, at: e?.at ?? 0, version: e?.version ?? 0, pending, pendingSince: since, mark: e?.mark });
  return pending;
}

/** Every answer in memory whose key starts with `prefix`, without counting as a use of it (a page looking for its card in the lists, known.ts). */
export function answersOf<T>(client: Client | null, prefix: string): T[] {
  if (!client) return [];
  return [...entries(client)].flatMap(([k, e]) => (e.at > 0 && k.startsWith(prefix) ? [e.data as T] : []));
}

/** Number of cached entries held for a client (for tests). */
export function cacheSize(client: Client): number {
  return entries(client).size;
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype;

/**
 * `next`, with every part that equals the same part of `prev` replaced by `prev`'s: when nothing changed
 * it returns `prev` itself with zero intermediate array/object allocations, and in a changed list the
 * cards that stayed the same keep their identity. (JSON-shaped data: plain objects, arrays and values.)
 */
export function sameAs<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) return prev;
  const pa = Array.isArray(prev);
  if (pa && Array.isArray(next)) {
    const a = prev as unknown[];
    const b = next as unknown[];
    let out: unknown[] | null = a.length === b.length ? null : new Array<unknown>(b.length);
    for (let i = 0; i < b.length; i++) {
      const v = b[i];
      const r = i < a.length ? sameAs(a[i], v) : v;
      if (out === null) {
        if (!Object.is(r, a[i])) {
          out = a.slice(0, i);
          out.push(r);
        }
      } else {
        out[i] = r;
      }
    }
    return (out ?? prev) as T;
  }
  if (!pa && isPlain(prev) && isPlain(next)) {
    const keys = Object.keys(next);
    const prevKeyCount = Object.keys(prev).length;
    let out: Record<string, unknown> | null = keys.length === prevKeyCount ? null : {};
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const r = sameAs(prev[k], next[k]);
      if (out === null) {
        if (!Object.is(r, prev[k]) || !(k in prev)) {
          out = {};
          for (let j = 0; j < i; j++) out[keys[j]] = prev[keys[j]];
          out[k] = r;
        }
      } else {
        out[k] = r;
      }
    }
    return (out ?? prev) as T;
  }
  return next;
}
