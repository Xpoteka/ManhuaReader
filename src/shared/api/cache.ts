/**
 * What screens loaded, kept for the app's session (1.11.0). Screens that load the same list (Home, the
 * Library and the search all need the whole library) share it: a screen opens on what is already here and
 * loads it again behind it, and an answer that is the same as before keeps the very same objects, so
 * nothing on screen draws again for it.
 */
import type { Client } from './client';

type Entry = { data: unknown; at: number; pending?: Promise<unknown> };

// by client: signing out or in elsewhere never shows another account's lists
const store = new WeakMap<Client, Map<string, Entry>>();

function entries(client: Client): Map<string, Entry> {
  let m = store.get(client);
  if (!m) {
    m = new Map();
    store.set(client, m);
  }
  return m;
}

/** What `key` loaded last with this client, and when (ms since epoch). */
export function cached<T>(client: Client | null, key: string): { data: T; at: number } | undefined {
  const e = client ? entries(client).get(key) : undefined;
  return e && e.at > 0 ? { data: e.data as T, at: e.at } : undefined;
}

/** Keeps `data` for `key`, reusing whatever in it is the same as what was kept; returns what it kept. */
export function keep<T>(client: Client, key: string, data: T): T {
  const m = entries(client);
  const old = m.get(key);
  const next = old && old.at > 0 ? sameAs(old.data as T, data) : data;
  m.set(key, { data: next, at: Date.now() });
  return next;
}

/**
 * Loads `key` once at a time: a screen that asks while the same list is on its way gets that answer.
 * The answer is kept (see `keep`).
 */
export function load<T>(client: Client, key: string, fetch: () => Promise<T>): Promise<T> {
  const m = entries(client);
  const e = m.get(key);
  if (e?.pending) return e.pending as Promise<T>;
  const pending = fetch().then(
    (data) => {
      const cur = m.get(key);
      if (cur?.pending === pending) delete cur.pending;
      return keep(client, key, data);
    },
    (err) => {
      const cur = m.get(key);
      if (cur?.pending === pending) delete cur.pending;
      throw err;
    },
  );
  m.set(key, { data: e?.data, at: e?.at ?? 0, pending });
  return pending;
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype;

/**
 * `next`, with every part that equals the same part of `prev` replaced by `prev`'s: when nothing changed
 * it returns `prev` itself, and in a changed list the cards that stayed the same keep their identity.
 * (JSON-shaped data: plain objects, arrays and values.)
 */
export function sameAs<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) return prev;
  const pa = Array.isArray(prev);
  if (pa && Array.isArray(next)) {
    const a = prev as unknown[];
    const b = next as unknown[];
    let same = a.length === b.length;
    const out = b.map((v, i) => {
      const r = i < a.length ? sameAs(a[i], v) : v;
      if (r !== a[i]) same = false;
      return r;
    });
    return (same ? prev : out) as T;
  }
  if (!pa && isPlain(prev) && isPlain(next)) {
    const keys = Object.keys(next);
    let same = keys.length === Object.keys(prev).length;
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const r = sameAs(prev[k], next[k]);
      if (r !== prev[k] || !(k in prev)) same = false;
      out[k] = r;
    }
    return (same ? prev : out) as T;
  }
  return next;
}
