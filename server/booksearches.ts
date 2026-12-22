/**
 * Following up on book asks (1.39.0). Chaptarr looks for a release once, under the exact title of one
 * edition, and says nothing when there is none. So for each book asked for that isn't here yet: did
 * Chaptarr start a download? If not, the next edition of the same book in the same language is searched
 * (at most MAX_OTHERS), then the ask says "nothing found yet" and everything is tried again a day later.
 *
 * The author's other books (1.40.0, when an admin turned that on): some minutes after an ask was added, and
 * once more a day later (Chaptarr needs a while for a new author's catalogue), the author's books in the
 * same language go into `author_books`, ebooks and audiobooks. Each is searched once, one per look, and
 * stays monitored, so Chaptarr takes a release that appears later. Taking the ask back, or turning the
 * setting off, stops what wasn't searched yet.
 *
 * The state is kept in the ask's `extra` JSON. Fails soft: with Chaptarr away, nothing changes.
 */
import type { AuthorBook, Chaptarr } from './chaptarr.ts';
import type { Db } from './db.ts';

/** What an ask for a book keeps in `requests.extra`. */
export type BookAskExtra = {
  author?: string | null;
  foreign_author_id?: string | null;
  /** Chaptarr's ids searched in this round, the first ask's first. */
  tried?: number[];
  searched_at?: string;
  checked_at?: string;
  /** Nothing to do for this one for a while (downloading, or every edition tried). */
  resting?: boolean;
  /** Chaptarr looked and found nothing (yet). */
  missing?: boolean;
  /** Looks still to take at the author's other books, and when the last one was (1.40.0). */
  author_looks?: number;
  author_looked_at?: string;
};

type Ask = { id: number; indexer: string; title: string; scraper_series_id: number; decided_at: string | null; extra: string | null };

/** How long a search gets before its outcome counts (Chaptarr asks every indexer, which takes up to a minute). */
export const SETTLE_MS = 5 * 60_000;
export const RETRY_MS = 24 * 3600_000;
const REST_MS = 3600_000;
/** Other editions searched per round, and searches started per look: indexers have daily limits. */
export const MAX_OTHERS = 3;
export const MAX_SEARCHES = 3;
/** How often an author's catalogue is read for one ask, a day apart. */
export const AUTHOR_LOOKS = 2;
const AUTHOR_TRIES = 3;

export class BookSearches {
  private db: Db;
  private chaptarr: Chaptarr;
  /** Is the book of this ask in the library already? */
  private here: (ask: { indexer: string; title: string; author: string | null; chaptarrId: number }) => boolean;
  /** Are the author's other books looked for too? */
  private wholeAuthor: () => boolean;
  private running: Promise<void> | null = null;

  constructor(opts: { db: Db; chaptarr: Chaptarr; here: BookSearches['here']; wholeAuthor: () => boolean }) {
    this.wholeAuthor = opts.wholeAuthor;
    this.db = opts.db;
    this.chaptarr = opts.chaptarr;
    this.here = opts.here;
  }

  /** One look at every open book ask; one at a time. */
  check(now = Date.now()): Promise<void> {
    if (!this.chaptarr.configured) return Promise.resolve();
    this.running ??= this.run(now)
      .then(() => (this.wholeAuthor() ? this.authors(now) : undefined))
      .finally(() => (this.running = null));
    return this.running;
  }

  private save(id: number, extra: BookAskExtra, chaptarrId: number): void {
    this.db.prepare("UPDATE requests SET extra = ?, scraper_series_id = ? WHERE id = ? AND status = 'approved'").run(JSON.stringify(extra), chaptarrId, id);
  }

  private async run(now: number): Promise<void> {
    const asks = this.db
      .prepare(
        "SELECT id, indexer, title, scraper_series_id, decided_at, extra FROM requests WHERE status = 'approved' AND indexer LIKE 'chaptarr-%' AND scraper_series_id IS NOT NULL ORDER BY id",
      )
      .all() as Ask[];
    const due = asks.flatMap((ask) => {
      const extra = JSON.parse(ask.extra ?? '{}') as BookAskExtra;
      const searched = Date.parse(extra.searched_at ?? ask.decided_at ?? '') || 0;
      if (now - searched < SETTLE_MS) return [];
      if (extra.resting && now - (Date.parse(extra.checked_at ?? '') || 0) < REST_MS) return [];
      if (this.here({ indexer: ask.indexer, title: ask.title, author: extra.author ?? null, chaptarrId: ask.scraper_series_id })) return [];
      return [{ ask, extra, searched }];
    });
    if (!due.length) return;
    let queued: Set<number>;
    try {
      queued = await this.chaptarr.queued();
    } catch {
      return; // Chaptarr is away: another time
    }
    const at = new Date(now).toISOString();
    let searches = 0;
    for (const { ask, extra, searched } of due) {
      const id = ask.scraper_series_id;
      const next: BookAskExtra = { ...extra, checked_at: at, resting: true };
      try {
        const got = queued.has(id) ? { coming: true, at: null } : await this.chaptarr.outcome(id);
        if (got.coming) {
          this.save(ask.id, { ...next, missing: false }, id);
          continue;
        }
        // a download that just failed: Chaptarr looks for another one itself first
        if (got.at !== null && now - got.at < SETTLE_MS) continue;
        next.missing = true;
        const tried = extra.tried ?? [id];
        if (searches >= MAX_SEARCHES) {
          this.save(ask.id, { ...next, resting: false }, id);
          continue;
        }
        // a Chaptarr that can't name other editions still gets the daily retry
        const others = tried.length <= MAX_OTHERS ? await this.chaptarr.otherEditions(id, ask.indexer === 'chaptarr-audiobook' ? 'audiobook' : 'ebook').catch(() => []) : [];
        const other = others.find((x) => !tried.includes(x));
        const again = other ?? (now - searched >= RETRY_MS ? tried[0] : undefined);
        if (again === undefined) {
          this.save(ask.id, next, id);
          continue;
        }
        searches++;
        await this.chaptarr.searchEdition(again, id);
        this.save(ask.id, { ...next, resting: false, searched_at: at, tried: other === undefined ? [again] : [...tried, again] }, again);
      } catch {
        this.save(ask.id, next, id); // this one again in an hour
      }
    }
  }

  /** How many of the authors' other books wait for their search. */
  waiting(): number {
    const row = this.db.prepare(`SELECT count(*) AS n FROM author_books b JOIN requests r ON r.id = b.request_id WHERE b.searched_at IS NULL AND r.status = 'approved'`).get();
    return Number((row as { n: number }).n);
  }

  private async authors(now: number): Promise<void> {
    const at = new Date(now).toISOString();
    const asks = this.db
      .prepare(
        "SELECT id, indexer, title, scraper_series_id, decided_at, extra FROM requests WHERE status = 'approved' AND indexer LIKE 'chaptarr-%' AND scraper_series_id IS NOT NULL AND json_extract(extra, '$.author_looks') > 0 ORDER BY id",
      )
      .all() as Ask[];
    for (const ask of asks) {
      const extra = JSON.parse(ask.extra ?? '{}') as BookAskExtra;
      const looked = Date.parse(extra.author_looked_at ?? '');
      if (now - (looked || Date.parse(ask.decided_at ?? '') || 0) < (looked ? RETRY_MS : SETTLE_MS)) continue;
      try {
        for (const b of await this.chaptarr.booksByAuthorOf(ask.scraper_series_id, now)) this.add(b, ask.id, extra.author ?? null);
      } catch {
        continue; // Chaptarr is away: another time
      }
      this.save(ask.id, { ...extra, author_looks: extra.author_looks! - 1, author_looked_at: at }, ask.scraper_series_id);
    }

    // one a look: a whole catalogue at once uses up the indexers' daily limits
    for (;;) {
      const next = this.db
        .prepare(
          `SELECT b.author_id, b.kind, b.key, b.chaptarr_id, b.title, b.tries FROM author_books b JOIN requests r ON r.id = b.request_id
           WHERE b.searched_at IS NULL AND r.status = 'approved' ORDER BY b.tries, b.votes DESC, b.chaptarr_id LIMIT 1`,
        )
        .get() as { author_id: number; kind: AuthorBook['kind']; key: string; chaptarr_id: number; title: string; tries: number } | undefined;
      if (!next) return;
      const mark = (tries: number, searched: string | null) =>
        this.db.prepare('UPDATE author_books SET tries = ?, searched_at = ? WHERE author_id = ? AND kind = ? AND key = ?').run(tries, searched, next.author_id, next.kind, next.key);
      try {
        await this.chaptarr.queued();
      } catch {
        return; // away: this doesn't count as a try
      }
      try {
        const searched = await this.chaptarr.searchAuthorBook({ id: next.chaptarr_id, authorId: next.author_id, kind: next.kind });
        mark(next.tries + 1, at);
        if (searched) return;
      } catch {
        mark(next.tries + 1, next.tries + 1 >= AUTHOR_TRIES ? at : null);
        return;
      }
    }
  }

  private add(b: AuthorBook, ask: number, author: string | null): void {
    if (this.here({ indexer: `chaptarr-${b.kind}`, title: b.title, author, chaptarrId: b.id })) return;
    this.db
      .prepare('INSERT OR IGNORE INTO author_books (author_id, kind, key, chaptarr_id, title, votes, request_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(b.authorId, b.kind, b.key, b.id, b.title, b.votes, ask);
  }
}
