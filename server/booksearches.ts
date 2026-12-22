/**
 * Following up on book asks (1.39.0). Chaptarr looks for a release once, under the exact title of one
 * edition, and says nothing when there is none. So for each book asked for that isn't here yet: did
 * Chaptarr start a download? If not, the next edition of the same book in the same language is searched
 * (at most MAX_OTHERS), then the ask says "nothing found yet" and everything is tried again a day later.
 *
 * The state is kept in the ask's `extra` JSON. Fails soft: with Chaptarr away, nothing changes.
 */
import type { Chaptarr } from './chaptarr.ts';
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
};

type Ask = { id: number; indexer: string; title: string; scraper_series_id: number; decided_at: string | null; extra: string | null };

/** How long a search gets before its outcome counts (Chaptarr asks every indexer, which takes up to a minute). */
export const SETTLE_MS = 5 * 60_000;
export const RETRY_MS = 24 * 3600_000;
const REST_MS = 3600_000;
/** Other editions searched per round, and searches started per look: indexers have daily limits. */
export const MAX_OTHERS = 3;
export const MAX_SEARCHES = 3;

export class BookSearches {
  private db: Db;
  private chaptarr: Chaptarr;
  /** Is the book of this ask in the library already? */
  private here: (ask: { indexer: string; title: string; author: string | null; chaptarrId: number }) => boolean;
  private running: Promise<void> | null = null;

  constructor(opts: { db: Db; chaptarr: Chaptarr; here: BookSearches['here'] }) {
    this.db = opts.db;
    this.chaptarr = opts.chaptarr;
    this.here = opts.here;
  }

  /** One look at every open book ask; one at a time. */
  check(now = Date.now()): Promise<void> {
    if (!this.chaptarr.configured) return Promise.resolve();
    this.running ??= this.run(now).finally(() => (this.running = null));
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
}
