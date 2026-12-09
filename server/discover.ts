/**
 * Asking for a series (1.18.0): one list out of the search results of every metadata site ManhuaScraper
 * uses (MangaUpdates, MangaDex, PornhwaDB, whatever it has turned on).
 *
 * The same series is often on more than one site. It is shown once, under the first site that has it
 * (ManhuaScraper's main one comes first), and remembers its ids on the others: an ask made under one id
 * shows on the row whichever site found it. Two results are the same series when a title of one is a
 * title of the other, their years are no more than one apart (when both give one) and it isn't a novel
 * next to its comic.
 */
import { bestScore, normalize } from './matching.ts';
import type { ScraperFound, ScraperIndexer } from './scraper.ts';

export type FoundSeries = ScraperFound & {
  /** The site it is asked for on, by name. */
  source: string;
  /** The same series on other sites: their ids, and the names to show. */
  others: { indexer: string; indexer_id: string; source: string }[];
  /** How well its titles match what was typed (0 to 1). */
  score: number;
};

const names = (f: ScraperFound) => new Set([f.title, ...f.alt_titles].map(normalize).filter((n) => n.length > 1));
const isNovel = (f: ScraperFound) => /novel/i.test(f.type ?? '');

function sameSeries(a: ScraperFound, an: Set<string>, b: ScraperFound, bn: Set<string>): boolean {
  if (a.indexer === b.indexer) return false;
  if (a.type && b.type && isNovel(a) !== isNovel(b)) return false;
  const ya = Number(a.year);
  const yb = Number(b.year);
  if (a.year && b.year && Number.isFinite(ya) && Number.isFinite(yb) && Math.abs(ya - yb) > 1) return false;
  const [ta, tb] = [normalize(a.title), normalize(b.title)];
  return (!!ta && bn.has(ta)) || (!!tb && an.has(tb));
}

/** One list, best match first; `lists` in the order of the sites (the main one first). */
export function mergeFound(query: string, lists: { indexer: ScraperIndexer; found: ScraperFound[] }[], limit = 40): FoundSeries[] {
  const out: { hit: FoundSeries; names: Set<string>; at: number }[] = [];
  const seen = new Set<string>();
  const link = /^https?:\/\//i.test(query.trim());
  let at = 0;
  for (const { indexer, found } of lists) {
    for (const f of found) {
      const key = `${f.indexer}:${f.indexer_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const fn = names(f);
      const twin = out.find((o) => sameSeries(o.hit, o.names, f, fn) && !o.hit.others.some((x) => x.indexer === f.indexer));
      const source = f.indexer === indexer.key ? indexer.name : f.indexer;
      if (twin) {
        twin.hit.others.push({ indexer: f.indexer, indexer_id: f.indexer_id, source });
        // what the first site didn't say, the next one may
        twin.hit.cover ??= f.cover;
        if (twin.hit.cover === f.cover) twin.hit.cover_proxied ||= f.cover_proxied;
        twin.hit.year ??= f.year;
        twin.hit.type ??= f.type;
        twin.hit.description ??= f.description;
        twin.hit.latest_chapter ??= f.latest_chapter;
        twin.hit.library_id ??= f.library_id;
        twin.hit.adult ||= f.adult;
        for (const n of fn) twin.names.add(n);
        continue;
      }
      out.push({ hit: { ...f, source, others: [], score: link ? 1 : bestScore([query], [f.title, ...f.alt_titles]) }, names: fn, at: at++ });
    }
  }
  // close scores keep the sites' own order: they know better which of two near misses is meant
  return out
    .sort((a, b) => Math.round(b.hit.score * 10) - Math.round(a.hit.score * 10) || a.at - b.at)
    .slice(0, limit)
    .map((o) => o.hit);
}
