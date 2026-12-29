/**
 * The library list, small (1.46.0): the same cards, with names said once, what is empty left out, and, for an
 * app that says which version it has, only what changed since.
 *
 * A version is a snapshot of what one reader was sent: the ids in their order and a fingerprint of each card
 * (12 bytes a series). Only the last few are kept, in memory; an app with an older one gets the whole list.
 */
import { randomBytes } from 'node:crypto';

/** A card as `card()` in reading.ts makes it, with its tags and people. */
export type FullCard = { id: number; cover: string; genres: string[]; tags: string[]; people: number[] } & Record<string, unknown>;
export type SlimAnswer = {
  version: string;
  /** The version this answer is the difference to; null: the whole list. */
  since: string | null;
  /** Genres and tags, by the numbers the cards use. */
  names: string[];
  series: Record<string, unknown>[];
  /** Series that went away (only with `since`). */
  gone?: number[];
  /** All ids in their order, when that changed (only with `since`). */
  order?: number[];
};

type Snapshot = { user: number; lang: string; ids: Int32Array; prints: Float64Array };

/** Versions kept for one reader (a phone, a tablet and a browser each have their own). */
const PER_USER = 4;
const MOST = 100;

/** cyrb53: a 53-bit fingerprint of a text. */
export function fingerprint(text: string): number {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761);
    b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

/** The cards with `names` pulled out and what is empty left out; the app puts it back (loadLibrary.ts). */
function slim(cards: FullCard[]): { names: string[]; series: Record<string, unknown>[] } {
  const index = new Map<string, number>();
  const names: string[] = [];
  const of = (n: string) => {
    let i = index.get(n);
    if (i === undefined) {
      i = names.length;
      names.push(n);
      index.set(n, i);
    }
    return i;
  };
  const series = cards.map((c) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(c)) {
      // (what is missing is null, false, 0 or empty; what can be worked out is not sent)
      if (v === null || v === undefined || v === false || v === 0 || k === 'genres' || k === 'tags') continue;
      if (k === 'unread' && v === Number(c.chapters) - Number(c.read)) continue;
      if (k === 'arrived_chapter' && v === c.released_chapter) continue;
      if (k === 'next') {
        out.next = Object.fromEntries(Object.entries(v as object).filter(([, x]) => x !== null));
        continue;
      }
      if (k === 'cover' && v === `/api/series/${c.id}/cover`) continue;
      if (Array.isArray(v) && !v.length) continue;
      out[k] = v;
    }
    // the one that is not the same as the other, but empty, has to be said
    if (c.arrived_chapter === null && c.released_chapter) out.arrived_chapter = null;
    if (c.genres.length) out.genres = c.genres.map(of);
    if (c.tags.length) out.tags = c.tags.map(of);
    return out;
  });
  return { names, series };
}

export class LibraryVersions {
  private kept = new Map<string, Snapshot>();

  answer(user: number, lang: string, cards: FullCard[], since: string | null): SlimAnswer {
    const ids = Int32Array.from(cards, (c) => c.id);
    const prints = Float64Array.from(cards, (c) => fingerprint(JSON.stringify(c)));
    const had = since ? this.kept.get(since) : undefined;
    const base = had && had.user === user && had.lang === lang ? had : null;
    if (!base) return { version: this.keep({ user, lang, ids, prints }), since: null, ...slim(cards) };

    const before = new Map<number, number>();
    base.ids.forEach((id, i) => before.set(id, base.prints[i]));
    const changed = cards.filter((c, i) => before.get(c.id) !== prints[i]);
    const now = new Set(ids);
    const gone = [...base.ids].filter((id) => !now.has(id));
    const sameOrder = ids.length === base.ids.length && ids.every((id, i) => id === base.ids[i]);
    if (!changed.length && sameOrder) {
      // used again: it stays
      this.kept.delete(since!);
      this.kept.set(since!, base);
      return { version: since!, since, names: [], series: [] };
    }
    return {
      version: this.keep({ user, lang, ids, prints }),
      since,
      ...slim(changed),
      ...(gone.length ? { gone } : {}),
      ...(sameOrder ? {} : { order: [...ids] }),
    };
  }

  private keep(s: Snapshot): string {
    const version = randomBytes(9).toString('base64url');
    this.kept.set(version, s);
    const mine = [...this.kept].filter(([, k]) => k.user === s.user);
    for (const [v] of mine.slice(0, -PER_USER)) this.kept.delete(v);
    while (this.kept.size > MOST) this.kept.delete(this.kept.keys().next().value!);
    return version;
  }
}
