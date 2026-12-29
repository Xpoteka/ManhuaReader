/**
 * Double series (1.50.0): one title in two folders, from two sites or two libraries, is two series here. This
 * finds them and says why it thinks so; an admin decides. Nothing is ever merged by itself.
 *
 * A merge changes no file: the folder's chapters show under the series it went into (library.ts reads
 * `series_merge`), a chapter both have shows once, and every reader's places, rating, list links and place in My library
 * move along. It can be undone.
 */
import { type Db, nowIso, tx } from './db.ts';
import type { Library, Series, SeriesIds } from './library.ts';
import { normalize } from './matching.ts';

/** Why two series look like one: the same page on a site, the same title, or the title of one among the other's. */
export type Reason = { kind: 'site'; site: string; id: string } | { kind: 'title' } | { kind: 'other-title'; title: string };

const SITES = [
  ['anilist', 'AniList'],
  ['mal', 'MyAnimeList'],
  ['mangaupdates', 'MangaUpdates'],
  ['mangadex', 'MangaDex'],
] as const;

const pair = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);
const pairKey = (a: number, b: number) => pair(a, b).join(':');

/** Two series known to be different pages of the same site (a remake, a second season) are no doubles whatever their titles. */
function toldApart(a: SeriesIds, b: SeriesIds): boolean {
  let differ = false;
  for (const [k] of SITES) {
    const [x, y] = [a.ids[k], b.ids[k]];
    if (!x || !y) continue;
    if (String(x).toLowerCase() === String(y).toLowerCase()) return false;
    differ = true;
  }
  return differ;
}

/** Groups of series that look like one title, each with why. `apart`: pairs an admin said are not the same. */
export function findDoubles(all: SeriesIds[], apart: ReadonlySet<string>): { ids: number[]; reasons: Reason[] }[] {
  const links: { a: number; b: number; why: Reason }[] = [];
  const byId = new Map(all.map((s) => [s.id, s]));
  const linkAll = (buckets: Map<string, { ids: Set<number>; why: Reason }>, weak: boolean) => {
    for (const { ids, why } of buckets.values()) {
      const list = [...ids];
      // (a title a dozen series have says nothing)
      if (list.length < 2 || list.length > 6) continue;
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          if (apart.has(pairKey(list[i], list[j]))) continue;
          if (weak && toldApart(byId.get(list[i])!, byId.get(list[j])!)) continue;
          links.push({ a: list[i], b: list[j], why });
        }
    }
  };
  const into = (m: Map<string, { ids: Set<number>; why: Reason }>, key: string, id: number, why: Reason) => (m.get(key) ?? m.set(key, { ids: new Set(), why }).get(key)!).ids.add(id);

  const sites = new Map<string, { ids: Set<number>; why: Reason }>();
  const titles = new Map<string, { ids: Set<number>; why: Reason }>();
  for (const s of all) {
    for (const [k, site] of SITES) if (s.ids[k]) into(sites, `${k}:${String(s.ids[k]).toLowerCase()}`, s.id, { kind: 'site', site, id: String(s.ids[k]) });
    const t = normalize(s.title);
    if (t) into(titles, t, s.id, { kind: 'title' });
  }
  linkAll(sites, false);
  linkAll(titles, true);
  // the title of one among the other titles of another
  for (const s of all)
    for (const alt of s.alt_titles) {
      const k = normalize(alt);
      const hit = k.length >= 4 ? titles.get(k) : undefined;
      if (!hit || hit.ids.size > 3 || hit.ids.has(s.id)) continue;
      for (const other of hit.ids) if (!apart.has(pairKey(s.id, other)) && !toldApart(s, byId.get(other)!)) links.push({ a: s.id, b: other, why: { kind: 'other-title', title: alt } });
    }

  // what is linked, directly or through another, is one group
  const root = new Map<number, number>();
  const top = (x: number): number => {
    const up = root.get(x) ?? x;
    return up === x ? x : top(up);
  };
  for (const { a, b } of links) root.set(top(b), top(a));
  const groups = new Map<number, { ids: Set<number>; reasons: Map<string, Reason> }>();
  for (const { a, b, why } of links) {
    const g = groups.get(top(a)) ?? groups.set(top(a), { ids: new Set(), reasons: new Map() }).get(top(a))!;
    g.ids.add(a).add(b);
    g.reasons.set(JSON.stringify(why), why);
  }
  return [...groups.values()].map((g) => ({ ids: [...g.ids], reasons: [...g.reasons.values()] }));
}

type ProgressRow = {
  user_id: number;
  chapter_id: number;
  series_id: number;
  page: number;
  page_offset: number | null;
  pages: number | null;
  completed: number;
  updated_at: string;
  completed_at: string | null;
};
type ShelfRow = { user_id: number; series_id: number; added_at: string; status: string | null };
type RatingRow = { user_id: number; series_id: number; score: number; updated_at: string };
/** Shelves and ratings of the folder that went away, and who had none for the other one. */
type Kept = { shelf: ShelfRow[]; ratings: RatingRow[]; newShelf: number[]; newRatings: number[] };

export class Doubles {
  private db: Db;
  private library: Library;

  constructor(db: Db, library: Library) {
    this.db = db;
    this.library = library;
  }

  private apart(): Set<string> {
    return new Set((this.db.prepare('SELECT a, b FROM series_apart').all() as { a: number; b: number }[]).map((r) => pairKey(r.a, r.b)));
  }

  /** What looks double, each with the series it had best go into (`keep`), and what was merged before. */
  list() {
    const readers = new Map(
      (
        this.db
          .prepare('SELECT series_id, COUNT(DISTINCT user_id) AS n FROM (SELECT series_id, user_id FROM progress UNION SELECT series_id, user_id FROM shelf) GROUP BY series_id')
          .all() as { series_id: number; n: number }[]
      ).map((r) => [r.series_id, r.n]),
    );
    const about = (s: Series) => {
      const files = this.library.seriesFiles(s.id);
      const numbers = s.chapter_list.filter((c) => !c.aside).map((c) => c.number);
      return {
        id: s.id,
        title: s.title,
        cover: s.cover,
        poster: s.poster,
        type: s.type,
        year: s.year,
        folder: files?.path ?? null,
        chapters: s.chapter_list.length,
        first: numbers.length ? Math.min(...numbers) : null,
        last: numbers.length ? Math.max(...numbers) : null,
        readers: readers.get(s.id) ?? 0,
        added_at: s.added_at,
      };
    };
    const groups = findDoubles(this.library.seriesIds(), this.apart()).flatMap((g) => {
      const series = g.ids.flatMap((id) => this.library.seriesById(id) ?? []);
      if (series.length < 2) return [];
      const cards = series.map(about).sort((a, b) => b.chapters - a.chapters || b.readers - a.readers || a.id - b.id);
      return [{ reasons: g.reasons, keep: cards[0].id, series: cards }];
    });
    groups.sort((a, b) => a.series[0].title.localeCompare(b.series[0].title));
    const merged = (
      this.db
        .prepare('SELECT m.series_id, m.into_id, m.merged_at, s.title FROM series_merge m JOIN lib_series s ON s.id = m.series_id ORDER BY m.merged_at DESC')
        .all() as { series_id: number; into_id: number; merged_at: string; title: string }[]
    ).map((m) => ({ ...m, into_title: this.library.seriesById(m.into_id)?.title ?? null, folder: this.library.seriesFiles(m.series_id)?.path ?? null }));
    return { groups, merged };
  }

  /** "These are not the same": not suggested again. */
  setApart(ids: number[]): void {
    const add = this.db.prepare('INSERT OR IGNORE INTO series_apart (a, b) VALUES (?, ?)');
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) add.run(...pair(ids[i], ids[j]));
  }

  private rowsOf<T>(table: 'progress' | 'shelf' | 'ratings', seriesId: number): T[] {
    return this.db.prepare(`SELECT * FROM ${table} WHERE series_id = ?`).all(seriesId) as T[];
  }

  /** The reader's place in the same chapter from another folder, which may have more or fewer pages. */
  private placeIn(chapterId: number, seriesId: number, r: ProgressRow): void {
    const old = this.db.prepare('SELECT * FROM progress WHERE user_id = ? AND chapter_id = ?').get(r.user_id, chapterId) as ProgressRow | undefined;
    // the further one: finished before not, else where they were last
    if (old && (old.completed > r.completed || (old.completed === r.completed && old.updated_at >= r.updated_at))) return;
    const pages = this.library.pageCount(chapterId) || r.pages;
    const same = !pages || !r.pages || pages === r.pages;
    const page = r.completed && pages ? pages - 1 : same ? r.page : Math.min(pages - 1, Math.round((r.page / r.pages!) * pages));
    this.db
      .prepare(
        `INSERT INTO progress (user_id, chapter_id, series_id, page, page_offset, pages, completed, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, chapter_id) DO UPDATE SET series_id = excluded.series_id, page = excluded.page, page_offset = excluded.page_offset,
           pages = excluded.pages, completed = excluded.completed, updated_at = excluded.updated_at, completed_at = COALESCE(progress.completed_at, excluded.completed_at)`,
      )
      .run(r.user_id, chapterId, seriesId, page, same ? r.page_offset : null, pages, r.completed, r.updated_at, r.completed_at);
  }

  /** `from` shows as part of `into` from now on, and all readers' places, ratings and shelves with it. */
  merge(from: number, into: number, by: number | null): void {
    if (from === into || !this.library.seriesById(from) || !this.library.seriesById(into)) throw new Error('No such series');
    const { db } = this;
    try {
      tx(db, () => {
        const kept: Kept = { shelf: this.rowsOf<ShelfRow>('shelf', from), ratings: this.rowsOf<RatingRow>('ratings', from), newShelf: [], newRatings: [] };
        const has = (table: 'shelf' | 'ratings', user: number) => !!db.prepare(`SELECT 1 FROM ${table} WHERE user_id = ? AND series_id = ?`).get(user, into);
        for (const r of kept.shelf) {
          if (has('shelf', r.user_id)) db.prepare('UPDATE shelf SET added_at = MIN(added_at, ?), status = COALESCE(status, ?) WHERE user_id = ? AND series_id = ?').run(r.added_at, r.status, r.user_id, into);
          else {
            db.prepare('INSERT INTO shelf (user_id, series_id, added_at, status) VALUES (?, ?, ?, ?)').run(r.user_id, into, r.added_at, r.status);
            kept.newShelf.push(r.user_id);
          }
        }
        for (const r of kept.ratings) {
          if (has('ratings', r.user_id)) continue;
          db.prepare('INSERT INTO ratings (user_id, series_id, score, updated_at) VALUES (?, ?, ?, ?)').run(r.user_id, into, r.score, r.updated_at);
          kept.newRatings.push(r.user_id);
        }
        db.prepare('DELETE FROM shelf WHERE series_id = ?').run(from);
        db.prepare('DELETE FROM ratings WHERE series_id = ?').run(from);
        // a list's entry follows, unless that list has one for the other already
        db.prepare(
          `UPDATE tracker_entries SET series_id = CASE WHEN EXISTS (SELECT 1 FROM tracker_entries o WHERE o.tracker_id = tracker_entries.tracker_id AND o.series_id = ?) THEN NULL ELSE ? END
           WHERE series_id = ?`,
        ).run(into, into, from);
        // what went into `from` before goes on to where it goes
        db.prepare('UPDATE series_merge SET into_id = ? WHERE into_id = ?').run(into, from);
        db.prepare('INSERT INTO series_merge (series_id, into_id, merged_at, merged_by, kept) VALUES (?, ?, ?, ?, ?)').run(from, into, nowIso(), by, JSON.stringify(kept));
        this.library.mergesChanged();
        for (const r of this.rowsOf<ProgressRow>('progress', from)) {
          const shown = this.library.shownChapter(r.chapter_id);
          if (shown === r.chapter_id) db.prepare('UPDATE progress SET series_id = ? WHERE user_id = ? AND chapter_id = ?').run(into, r.user_id, r.chapter_id);
          else {
            this.placeIn(shown, into, r);
            db.prepare('DELETE FROM progress WHERE user_id = ? AND chapter_id = ?').run(r.user_id, r.chapter_id);
          }
        }
      });
    } finally {
      this.library.mergesChanged(); // also after a failure: nothing half read stays
    }
  }

  /** Two series again. Places made since then count for both. */
  undo(from: number): boolean {
    const { db } = this;
    const m = db.prepare('SELECT into_id, kept FROM series_merge WHERE series_id = ?').get(from) as { into_id: number; kept: string } | undefined;
    if (!m) return false;
    const kept = JSON.parse(m.kept) as Kept;
    const own = (db.prepare('SELECT id FROM lib_chapters WHERE series_id = ?').all(from) as { id: number }[]).map((r) => r.id);
    const twins = own.flatMap((id) => (this.library.shownChapter(id) === id ? [] : [[id, this.library.shownChapter(id)] as const]));
    try {
      tx(db, () => {
        db.prepare('DELETE FROM series_merge WHERE series_id = ?').run(from);
        for (const id of own) db.prepare('UPDATE progress SET series_id = ? WHERE chapter_id = ?').run(from, id);
        for (const [id, twin] of twins) for (const r of db.prepare('SELECT * FROM progress WHERE chapter_id = ?').all(twin) as ProgressRow[]) this.placeIn(id, from, r);
        const drop = (table: 'shelf' | 'ratings', users: number[]) => users.forEach((u) => db.prepare(`DELETE FROM ${table} WHERE user_id = ? AND series_id = ?`).run(u, m.into_id));
        drop('shelf', kept.newShelf);
        drop('ratings', kept.newRatings);
        const alive = new Set((db.prepare('SELECT id FROM users').all() as { id: number }[]).map((u) => u.id));
        for (const r of kept.shelf)
          if (alive.has(r.user_id)) db.prepare('INSERT OR IGNORE INTO shelf (user_id, series_id, added_at, status) VALUES (?, ?, ?, ?)').run(r.user_id, from, r.added_at, r.status);
        for (const r of kept.ratings)
          if (alive.has(r.user_id)) db.prepare('INSERT OR IGNORE INTO ratings (user_id, series_id, score, updated_at) VALUES (?, ?, ?, ?)').run(r.user_id, from, r.score, r.updated_at);
      });
    } finally {
      this.library.mergesChanged();
    }
    return true;
  }

  /** For the apps: where a saved chapter of a merged folder belongs now. `sees`: what this reader may see. */
  moved(sees: (seriesId: number) => boolean) {
    const into = this.library.mergedInto();
    return {
      series: [...into].filter(([, to]) => sees(to)).map(([from, to]) => ({ from, to, title: this.library.seriesById(to)!.title })),
      chapters: [...this.library.twins()].map(([from, to]) => ({ from, to })),
    };
  }
}
