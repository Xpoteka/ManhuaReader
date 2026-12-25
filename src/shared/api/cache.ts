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

type Entry = { data: unknown; at: number; version: number; pending?: Promise<unknown>; pendingSince?: number };

/** Maximum total cached API keys per signed-in client. */
export const MAX_CACHE_ENTRIES = 64;

/** Tighter caps for heavy detail payloads so they never crowd out core lists or bloat RAM. */
const BUCKET_CAPS: { prefix: string; max: number }[] = [
  { prefix: 'book-text-', max: 2 },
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

// by client: signing out or in elsewhere never shows another account's lists
const store = new WeakMap<Client, Map<string, Entry>>();
// monotonic mutation counter per client so invalidations within the same millisecond are strictly ordered
let seq = 0;
const invalidatedAt = new WeakMap<Client, number>();

function entries(client: Client): Map<string, Entry> {
  let m = store.get(client);
  if (!m) {
    m = new Map();
    store.set(client, m);
  }
  return m;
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
  if (client) invalidatedAt.set(client, ++seq);
}

// changes sent and not answered yet, by client (1.32.0)
const sending = new WeakMap<Client, Set<Promise<unknown>>>();
/** The longest a screen coming back waits for a change still on its way before it decides what to load. */
export const MUTATION_WAIT_MS = 5_000;

/** Keeps track of a change (`done`: its request) until it is answered, or fails. */
export function mutating(client: Client, done: Promise<unknown>): void {
  let set = sending.get(client);
  if (!set) sending.set(client, (set = new Set()));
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
  const set = client ? sending.get(client) : undefined;
  if (!set?.size) return null;
  const all = Promise.allSettled([...set]).then(() => {});
  return Promise.race([all, new Promise<void>((done) => setTimeout(done, MUTATION_WAIT_MS))]);
}

/** True when `key` has a cached value newer than `staleMs` and after the client's last mutation. */
export function isFresh(client: Client | null, key: string, staleMs: number): boolean {
  if (!client || staleMs <= 0) return false;
  const e = entries(client).get(key);
  if (!e || e.at <= 0) return false;
  const cut = invalidatedAt.get(client) ?? 0;
  if (e.version <= cut) return false;
  return Date.now() - e.at < staleMs;
}

/** True when nothing was kept for `key` with this client and nothing is on its way (1.34.0, useApi). */
export function needsFirstLoad(client: Client, key: string): boolean {
  const e = entries(client).get(key);
  return !e || (e.at <= 0 && !e.pending);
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
  const entry: Entry = old?.pending ? { data: next, at: Date.now(), version, pending: old.pending, pendingSince: old.pendingSince } : { data: next, at: Date.now(), version };
  touch(m, key, entry);
  evict(m, key);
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
  if (e?.pending && (e.pendingSince ?? 0) > (invalidatedAt.get(client) ?? 0)) return e.pending as Promise<T>;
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
  touch(m, key, { data: e?.data, at: e?.at ?? 0, version: e?.version ?? 0, pending, pendingSince: since });
  return pending;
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
