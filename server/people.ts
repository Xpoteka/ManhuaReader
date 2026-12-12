/**
 * People and companies behind the series (1.8.0): authors, artists, other staff and publishers.
 *
 * Their credits come from each series' metadata (metadata.ts: AniList staff, MangaUpdates authors,
 * artists and publishers; ComicInfo.xml writer and penciller when there is nothing else) and are kept in
 * `people` and `series_people`, so a person is one row however many series and sites name them. The same
 * name written another way ("Chu-Gong", "Chugong", "DUBU (Redice Studio)") is the same person; an id
 * on AniList or MangaUpdates wins over the name.
 *
 * A person's page shows their details (picture, about, every work they are credited on, from AniList and
 * MangaUpdates), kept for a month. Since 1.13.0 the page never waits for those sites:
 *
 * - Details are fetched ahead of time: for everyone, in the background, writers, artists and publishers
 *   first (the warm-up); for the people of a series as soon as somebody opens it; and at once, ahead of
 *   everything else, for a page somebody opened (pace.ts: "idle", "soon", "now").
 * - One request to AniList brings a person's facts and up to a hundred works (it took up to four, two
 *   seconds apart), and AniList and MangaUpdates are asked at the same time.
 * - Details that are a month old are shown as they are and fetched again behind the page.
 * - Pictures (theirs, and the covers of their works) are fetched with the details and kept in
 *   <data>/artwork/people, in two sizes where the site has a smaller one.
 */
import { join } from 'node:path';

import { type ArtStore, artVersion, type Kept, type PictureSize, sizedUrl, sizesHint } from './artwork.ts';
import { type Db, nowIso, tx } from './db.ts';
import type { Library } from './library.ts';
import { cleanText, type MetaData, type Metadata } from './metadata.ts';
import { moreUrgent, type Ticket, type Urgency } from './pace.ts';

export type PersonKind = 'person' | 'company';
/** The filters of the people list: story, art, everyone else, publishers. */
export type PeopleRole = 'author' | 'artist' | 'staff' | 'publisher';

/** Bumped when credits are worked out differently: every series is indexed again on start. */
const INDEX_VERSION = '1';
const DETAILS_DAYS = 30;
const RETRY_HOURS = 12;
const ADULT_GENRES = new Set(['adult', 'hentai', 'smut', 'pornographic', 'erotica']);

type Credit = {
  name: string;
  native: string | null;
  /** Other names they go by (AniList's alternative names). */
  alt?: string[];
  kind: PersonKind;
  role: string;
  anilist_id: number | null;
  mangaupdates_id: number | null;
  image: string | null;
};

/** A person as kept in memory: everything but their details, which are read when their page is (`details()`). */
type PersonRow = {
  id: number;
  kind: PersonKind;
  name: string;
  native: string | null;
  key: string;
  sorted_key: string;
  anilist_id: number | null;
  mangaupdates_id: number | null;
  image_url: string | null;
  fetched_at: string | null;
  error: string | null;
};
const ROW = 'id, kind, name, native, key, sorted_key, anilist_id, mangaupdates_id, image_url, fetched_at, error';
const P_ROW = ROW.split(', ')
  .map((c) => `p.${c}`)
  .join(', ');

type CreditRow = { series_id: number; person_id: number; role: string; position: number };

/** A work someone is credited on, as AniList or MangaUpdates list it. */
export type OnlineWork = {
  anilist_id: number | null;
  mangaupdates_id: number | null;
  title: string;
  date: string | null;
  roles: string[];
  format: string | null;
  country: string | null;
  status: string | null;
  image: string | null;
  url: string | null;
  adult: boolean;
};

/** What a person's page fetched (people.details). */
export type PersonDetails = {
  alt_names: string[];
  description: string | null;
  born: string | null;
  died: string | null;
  hometown: string | null;
  years_active: string | null;
  occupations: string[];
  company_type: string | null;
  links: { site: string; url: string }[];
  works: OnlineWork[];
  /** How many series MangaUpdates lists for a publisher (their works are too many to list). */
  works_total: number | null;
};

// ---------------------------------------------------------------------- names and roles

/** "DUBU (Redice Studio)" -> "dubu"; "Chu-Gong" -> "chugong"; accents and case don't count. */
export function nameKey(name: string): string {
  const bare = name.replace(/\s*[([][^)\]]*[)\]]\s*$/, '').trim() || name;
  return bare
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** The same with the words in any order: "Jang Seong-Rak" and "Seong-Rak Jang" meet here. */
export function sortedNameKey(name: string): string {
  const bare = name.replace(/\s*[([][^)\]]*[)\]]\s*$/, '').trim() || name;
  return bare
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .sort()
    .join('');
}

/** Every key a name is found by: as written, words in any order. */
export function keysOf(...names: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const n of names) {
    if (!n) continue;
    const k = nameKey(n);
    if (k) out.add(k);
    const s = sortedNameKey(n);
    if (s) out.add(s);
  }
  return [...out];
}

/** "Jang Sung-rak (REDICE Studio)" -> "REDICE Studio": the studio or team in brackets behind a name, or null. */
export function studioIn(name: string): string | null {
  const m = /[(（[]\s*([^)）\]]+?)\s*[)）\]]\s*$/.exec(name);
  return m && name.slice(0, m.index).trim() && nameKey(m[1]) ? m[1] : null;
}

/** A credit that is a studio or a company by its name alone: "REDICE Studio", "Studio Khit", "Kakao Entertainment". */
export function isStudioName(name: string): boolean {
  return /\b(studios?|productions?|entertainment|animation|company|inc|corp|ltd|llc)\b|스튜디오|工作室|スタジオ/i.test(name);
}

/** "Art (chs 1-179)" -> "Art". */
export function cleanRole(role: string): string {
  return role.replace(/\s*\((?:chs?\.?|chapters?|eps?\.?|vols?\.?|volumes?|seasons?|s\d)[^)]*\)/gi, '').trim() || role;
}

const NOT_CREATIVE = /translat|letter|edit|assist|typeset|proofread|touch-?up|clean|produc|supervis|design/i;

/** Wrote it: Story, Original Story, Original Creator, Author, Script ... */
export function isAuthorRole(role: string): boolean {
  return /\b(story|original|creator|author|writer|script|scenario|plot|novel)\b/i.test(role) && !NOT_CREATIVE.test(role);
}

/** Drew it: Art, Artist, Illustration, Drawing, Penciller ... */
export function isArtistRole(role: string): boolean {
  return /\b(art|artist|illustrations?|illustrator|drawing|drawings|penciller|line ?art|colou?rs?|colou?rist)\b/i.test(role) && !NOT_CREATIVE.test(role);
}

function publisherRole(type: string | null | undefined): string {
  if (!type) return 'Publisher';
  if (type === 'Original') return 'Original publisher';
  return `${type} publisher`;
}

function splitNames(s: string | undefined): string[] {
  return (s ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function dateOf(d: { year?: number | null; month?: number | null; day?: number | null } | null | undefined): string | null {
  if (!d?.year) return null;
  let out = String(d.year).padStart(4, '0');
  if (d.month) {
    out += `-${String(d.month).padStart(2, '0')}`;
    if (d.day) out += `-${String(d.day).padStart(2, '0')}`;
  }
  return out;
}

const picture = (url: string | null | undefined): string | null => (!url || /\/default\.(?:jpe?g|png)$/.test(url) ? null : url);

/** The credits of one series, from its metadata, else from its ComicInfo.xml. */
export function creditsOf(d: MetaData | null, comic: { writer?: string; penciller?: string } | null | undefined): Credit[] {
  const out: Credit[] = [];
  const person = (name: string, role: string, extra: Partial<Credit> = {}) =>
    out.push({ name, native: null, kind: 'person', role, anilist_id: null, mangaupdates_id: null, image: null, ...extra });
  if (d) {
    for (const p of d.staff ?? []) {
      if (!p.name) continue;
      person(p.name, p.role ? cleanRole(p.role) : 'Staff', {
        native: p.native ?? null,
        alt: p.alt ?? [],
        anilist_id: p.anilist_id ?? null,
        mangaupdates_id: p.mangaupdates_id ?? null,
        image: p.image ?? null,
      });
    }
    if (d.mu_authors) {
      for (const a of d.mu_authors) person(a.name, a.type === 'Author' ? 'Story' : 'Art', { mangaupdates_id: a.mangaupdates_id });
    } else {
      for (const n of d.authors ?? []) person(n, 'Story');
      for (const n of d.artists ?? []) person(n, 'Art');
    }
    for (const p of d.publishers ?? []) {
      if (!p.name) continue;
      out.push({
        name: p.name,
        native: null,
        kind: 'company',
        role: publisherRole(p.type),
        anilist_id: null,
        mangaupdates_id: p.mangaupdates_id ?? null,
        image: null,
      });
    }
  }
  if (!out.some((c) => c.kind === 'person')) {
    for (const n of splitNames(comic?.writer)) person(n, 'Story');
    for (const n of splitNames(comic?.penciller)) person(n, 'Art');
  }
  return out.filter((c) => nameKey(c.name));
}

// ---------------------------------------------------------------------- the service

export type PersonBrief = {
  id: number;
  name: string;
  native: string | null;
  kind: PersonKind;
  roles: string[];
  author: boolean;
  artist: boolean;
  works: number;
  image: string | null;
};

export type SeriesCredit = PersonBrief & { credited: string[] };

/** One choice of the Library's Staff or Studios filter: a name, and the people rows it stands for (1.14.0). */
export type FilterName = { name: string; ids: number[]; native?: string };

/**
 * The warm-up looks up one person at a time, and starts the next no sooner than two of AniList's gaps
 * after the last (one every five seconds or so): under half of what AniList allows an address, so the
 * series queue, a page somebody opens and ManhuaScraper on the same network keep the rest.
 */
const WARM_GAPS = 2;
/** The covers of this many of their works (the first ones their page shows) are kept ahead for the staff of a series somebody opened. */
const WORKS_AHEAD = 24;
/** The warm-up looks again this often for details that got old. */
const WARM_EVERY_MS = 6 * 3_600_000;
/** Details kept parsed in memory: the pages somebody looked at lately. */
const PARSED_MAX = 400;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.());
const pause = () => new Promise<void>((r) => setImmediate(r));

export class People {
  db: Db;
  library: Library;
  meta: Metadata;
  art: ArtStore;
  /**
   * Fetch ahead of time (1.13.0): the warm-up, the people of a series somebody opened, pictures with the
   * details. On with the background queue; off in tests that count requests.
   */
  ahead: boolean;
  private rows: Map<number, PersonRow> | null = null;
  /** Every key each person is found by (people_names). */
  private names = new Map<number, string[]>();
  private bySeries = new Map<number, CreditRow[]>();
  private byPerson = new Map<number, CreditRow[]>();
  /** Details read lately, parsed. */
  private parsed = new Map<number, PersonDetails | null>();
  /** Look-ups on their way, and how urgent each is. */
  private jobs = new Map<number, { done: Promise<void>; ticket: Ticket }>();
  /** Series looked at by backfill() since the start. */
  private tried = new Set<number>();
  private warming: Promise<void> | null = null;
  private warmTimer: ReturnType<typeof setTimeout> | null = null;
  private picturesChecked = false;
  private stopped = false;

  constructor(opts: { db: Db; library: Library; meta: Metadata; dataDir: string; background?: boolean }) {
    this.db = opts.db;
    this.library = opts.library;
    this.meta = opts.meta;
    this.art = opts.meta.art;
    this.ahead = !!opts.background;
    opts.meta.onStored = (id) => this.index([id]);
    this.scheduleWarm(20_000);
  }

  /**
   * Indexes every series once after an upgrade (or a change to how credits are worked out), and series
   * new to the library that have no credits yet (their ComicInfo.xml, until metadata comes). Runs on
   * start and after each scan that changed something.
   */
  backfill(): void {
    const all = this.library.allSeries();
    const done = this.db.prepare("SELECT value FROM settings WHERE key = 'people_index'").get() as { value: string } | undefined;
    if (done?.value !== INDEX_VERSION && all.length) {
      this.index(all.map((s) => s.id));
      this.db
        .prepare("INSERT INTO settings (key, value) VALUES ('people_index', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(INDEX_VERSION);
      for (const s of all) this.tried.add(s.id);
      return;
    }
    this.load();
    const fresh = all.filter((s) => !this.tried.has(s.id) && !this.bySeries.has(s.id)).map((s) => s.id);
    for (const s of all) this.tried.add(s.id);
    this.index(fresh);
  }

  private load(): Map<number, PersonRow> {
    if (this.rows) return this.rows;
    // without their details: those are read when a page is (a server with thousands of people would hold
    // tens of megabytes of them here, and read them all again after every change)
    this.rows = new Map((this.db.prepare(`SELECT ${ROW} FROM people`).all() as PersonRow[]).map((r) => [r.id, r]));
    this.bySeries.clear();
    this.byPerson.clear();
    this.names.clear();
    for (const n of this.db.prepare('SELECT key, person_id FROM people_names').all() as { key: string; person_id: number }[])
      (this.names.get(n.person_id) ?? this.names.set(n.person_id, []).get(n.person_id)!).push(n.key);
    for (const c of this.db.prepare('SELECT * FROM series_people ORDER BY series_id, position').all() as CreditRow[]) {
      (this.bySeries.get(c.series_id) ?? this.bySeries.set(c.series_id, []).get(c.series_id)!).push(c);
      (this.byPerson.get(c.person_id) ?? this.byPerson.set(c.person_id, []).get(c.person_id)!).push(c);
    }
    return this.rows;
  }

  /** Read again on next use: credits changed under it (a scan gave a series its old id back, 1.23.1). */
  invalidate(): void {
    this.rows = null;
  }

  /** The person row for a credit: by its ids, else by its name; made when there is none. */
  private personFor(c: Credit): number {
    const one = (sql: string, ...args: (string | number)[]) => this.db.prepare(sql).get(...args) as PersonRow | undefined;
    let row: PersonRow | undefined;
    if (c.anilist_id) row = one(`SELECT ${ROW} FROM people WHERE anilist_id = ?`, c.anilist_id);
    if (!row && c.mangaupdates_id) row = one(`SELECT ${ROW} FROM people WHERE kind = ? AND mangaupdates_id = ?`, c.kind, c.mangaupdates_id);
    const key = nameKey(c.name);
    const sorted = sortedNameKey(c.name);
    const keys = keysOf(c.name, c.native, ...(c.alt ?? []));
    if (!row) {
      // by any of their names, unless the ids say it is somebody else of the same name
      const fits = (r: PersonRow) =>
        !(c.anilist_id && r.anilist_id && r.anilist_id !== c.anilist_id) && !(c.mangaupdates_id && r.mangaupdates_id && r.mangaupdates_id !== c.mangaupdates_id);
      const named = this.db
        .prepare(
          `SELECT DISTINCT ${P_ROW} FROM people_names n JOIN people p ON p.id = n.person_id WHERE p.kind = ? AND n.key IN (${keys.map(() => '?').join(', ')}) ORDER BY p.id`,
        )
        .all(c.kind, ...keys) as PersonRow[];
      row = named.find(fits);
    }
    const addNames = this.db.prepare('INSERT OR IGNORE INTO people_names (key, person_id) VALUES (?, ?)');
    if (!row) {
      const r = this.db
        .prepare(
          'INSERT INTO people (kind, name, native, key, sorted_key, anilist_id, mangaupdates_id, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
        )
        .get(c.kind, c.name, c.native, key, sorted, c.anilist_id, c.mangaupdates_id, c.image) as { id: number };
      for (const k of keys) addNames.run(k, r.id);
      return r.id;
    }
    for (const k of keys) addNames.run(k, row.id);
    // fill in what this credit knows and the row doesn't (AniList's spelling wins for the name)
    const taken = (col: 'anilist_id' | 'mangaupdates_id', v: number | null) =>
      !v || !!this.db.prepare(`SELECT 1 FROM people WHERE ${col} = ? AND id != ?${col === 'mangaupdates_id' ? ' AND kind = ?' : ''}`).get(
        ...(col === 'mangaupdates_id' ? [v, row.id, c.kind] : [v, row.id]),
      );
    const anilist = row.anilist_id ?? (taken('anilist_id', c.anilist_id) ? null : c.anilist_id);
    const mu = row.mangaupdates_id ?? (taken('mangaupdates_id', c.mangaupdates_id) ? null : c.mangaupdates_id);
    const name = c.anilist_id && c.anilist_id === anilist ? c.name : row.name;
    this.db
      .prepare(
        'UPDATE people SET name = ?, key = ?, sorted_key = ?, native = COALESCE(native, ?), anilist_id = ?, mangaupdates_id = ?, image_url = COALESCE(image_url, ?) WHERE id = ?',
      )
      .run(name, nameKey(name), sortedNameKey(name), c.native, anilist, mu, c.image, row.id);
    return row.id;
  }

  /** Works out the credits of these series again from their metadata. */
  index(seriesIds: number[]): void {
    if (!seriesIds.length) return;
    tx(this.db, () => {
      const del = this.db.prepare('DELETE FROM series_people WHERE series_id = ?');
      const add = this.db.prepare('INSERT OR IGNORE INTO series_people (series_id, person_id, role, position) VALUES (?, ?, ?, ?)');
      for (const id of seriesIds) {
        if (!this.library.seriesById(id)) continue;
        del.run(id);
        const files = this.library.seriesFiles(id);
        creditsOf(this.meta.data(id), files?.comic).forEach((c, i) => add.run(id, this.personFor(c), c.role, i));
      }
    });
    this.invalidate();
    // people new to the server get their details before anybody asks
    this.scheduleWarm(15_000);
  }

  // ------------------------------------------------------------------ reading

  pictureOf(r: PersonRow): string | null {
    return r.image_url ? `/api/people/${r.id}/picture?v=${artVersion(r.image_url)}${sizesHint(r.image_url)}` : null;
  }

  private brief(r: PersonRow, credits: CreditRow[]): PersonBrief {
    const counts = new Map<string, number>();
    for (const c of credits) counts.set(c.role, (counts.get(c.role) ?? 0) + 1);
    const roles = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
    return {
      id: r.id,
      name: r.name,
      native: r.native,
      kind: r.kind,
      roles,
      author: r.kind === 'person' && roles.some(isAuthorRole),
      artist: r.kind === 'person' && roles.some(isArtistRole),
      works: new Set(credits.map((c) => c.series_id)).size,
      image: this.pictureOf(r),
    };
  }

  /** One person as a list shows them, counting the series this user may see; null when they see none. */
  briefOf(id: number, visible: (id: number) => boolean): PersonBrief | null {
    const r = this.load().get(id);
    if (!r) return null;
    const credits = (this.byPerson.get(id) ?? []).filter((c) => visible(c.series_id));
    return credits.length ? this.brief(r, credits) : null;
  }

  /** The people of a series, merged (one entry per person, with every role), in the order credited. */
  forSeries(seriesId: number, visible: (id: number) => boolean): SeriesCredit[] {
    const rows = this.load();
    const out = new Map<number, SeriesCredit>();
    for (const c of this.bySeries.get(seriesId) ?? []) {
      const r = rows.get(c.person_id);
      if (!r) continue;
      const e = out.get(r.id);
      if (e) {
        if (!e.credited.includes(c.role)) e.credited.push(c.role);
        continue;
      }
      const all = (this.byPerson.get(r.id) ?? []).filter((x) => visible(x.series_id));
      out.set(r.id, { ...this.brief(r, all), credited: [c.role] });
    }
    for (const e of out.values()) {
      if (e.kind === 'person') {
        e.author = e.credited.some(isAuthorRole);
        e.artist = e.credited.some(isArtistRole);
      }
    }
    return [...out.values()];
  }

  /** Everyone credited on a series this user may see; a search and a filter. */
  list(opts: { visible: (id: number) => boolean; q?: string; role?: PeopleRole | null; sort?: 'name' | 'works' }): PersonBrief[] {
    const rows = this.load();
    const q = opts.q ? nameKey(opts.q) : '';
    const words = opts.q
      ? opts.q
          .toLowerCase()
          .split(/\s+/)
          .map((w) => nameKey(w))
          .filter(Boolean)
      : [];
    const out: { p: PersonBrief; rank: number }[] = [];
    for (const r of rows.values()) {
      const credits = (this.byPerson.get(r.id) ?? []).filter((c) => opts.visible(c.series_id));
      if (!credits.length) continue;
      let rank = 0;
      if (q) {
        const hay = this.hay(r);
        if (hay.some((h) => h === q)) rank = 0;
        else if (hay.some((h) => h.startsWith(q))) rank = 1;
        else if (hay.some((h) => h.includes(q)) || (words.length > 1 && words.every((w) => hay.some((h) => h.includes(w))))) rank = 2;
        else continue;
      }
      const p = this.brief(r, credits);
      const role = opts.role;
      if (role === 'publisher' && p.kind !== 'company') continue;
      if (role === 'author' && !p.author) continue;
      if (role === 'artist' && !p.artist) continue;
      if (role === 'staff' && (p.kind !== 'person' || p.author || p.artist)) continue;
      out.push({ p, rank });
    }
    const byName = (a: PersonBrief, b: PersonBrief) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return out
      .sort((a, b) => a.rank - b.rank || (opts.sort === 'works' ? b.p.works - a.p.works : 0) || byName(a.p, b.p))
      .map((x) => x.p);
  }

  /** Series ids credited to people whose name matches (for the library search). */
  seriesByName(q: string): Map<number, string> {
    const rows = this.load();
    const k = nameKey(q);
    const out = new Map<number, string>();
    if (k.length < 2) return out;
    for (const r of rows.values()) {
      if (!this.hay(r).some((h) => h.includes(k))) continue;
      for (const c of this.byPerson.get(r.id) ?? []) if (!out.has(c.series_id)) out.set(c.series_id, r.name);
    }
    return out;
  }

  /** The ids of everyone credited on a series: what the Library's Staff and Studios filters match (1.14.0). */
  idsForSeries(seriesId: number): number[] {
    this.load();
    return [...new Set((this.bySeries.get(seriesId) ?? []).map((c) => c.person_id))];
  }

  /**
   * Who the Library can filter by (1.14.0), on the series this user may see, A to Z. Staff: the people.
   * Studios: the companies (publishers), credits that are a studio by name ("REDICE Studio"), and the studio
   * in brackets behind a person ("Jang Sung-rak (REDICE Studio)"), who then counts for that studio too.
   * Each entry has the ids of the people rows it stands for; a series matches when it credits one of them.
   */
  filterNames(visible: (id: number) => boolean): { staff: FilterName[]; studios: FilterName[] } {
    const rows = this.load();
    const staff: FilterName[] = [];
    const studios = new Map<string, FilterName>();
    const studio = (name: string, id: number) => {
      const key = nameKey(name);
      const e = studios.get(key);
      if (e) e.ids.push(id);
      else studios.set(key, { name, ids: [id] });
    };
    const seen: PersonRow[] = [];
    for (const r of rows.values()) if ((this.byPerson.get(r.id) ?? []).some((c) => visible(c.series_id))) seen.push(r);
    // companies first, so a studio also named in brackets keeps the company's spelling
    for (const r of seen) if (r.kind === 'company') studio(r.name, r.id);
    for (const r of seen) {
      if (r.kind === 'company') continue;
      const inBrackets = studioIn(r.name);
      if (inBrackets) studio(inBrackets, r.id);
      if (!inBrackets && isStudioName(r.name)) studio(r.name, r.id);
      else staff.push({ name: r.name, ids: [r.id], ...(r.native ? { native: r.native } : {}) });
    }
    const byName = (a: FilterName, b: FilterName) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return { staff: staff.sort(byName), studios: [...studios.values()].sort(byName) };
  }

  row(id: number): PersonRow | null {
    return this.load().get(id) ?? null;
  }

  credits(id: number): CreditRow[] {
    this.load();
    return this.byPerson.get(id) ?? [];
  }

  /** What was fetched about them, read from the database when their page is (and kept parsed for a while). */
  details(r: PersonRow): PersonDetails | null {
    if (this.parsed.has(r.id)) {
      const d = this.parsed.get(r.id) ?? null;
      this.remember(r.id, d); // the newest at the end
      return d;
    }
    const raw = (this.db.prepare('SELECT details FROM people WHERE id = ?').get(r.id) as { details: string | null } | undefined)?.details;
    let d: PersonDetails | null = null;
    try {
      d = raw ? (JSON.parse(raw) as PersonDetails) : null;
    } catch {
      d = null;
    }
    this.remember(r.id, d);
    return d;
  }

  private remember(id: number, d: PersonDetails | null): void {
    this.parsed.delete(id);
    this.parsed.set(id, d);
    while (this.parsed.size > PARSED_MAX) this.parsed.delete(this.parsed.keys().next().value!);
  }

  /** The keys a search looks at: every name they go by. */
  private hay(r: PersonRow): string[] {
    return this.names.get(r.id) ?? [r.key, r.sorted_key];
  }

  /** "ready" once details were fetched; "pending" while they are on their way. */
  state(r: PersonRow): 'ready' | 'pending' | 'off' {
    if (!this.meta.enabled()) return 'off';
    return r.fetched_at ? 'ready' : 'pending';
  }

  /** Wrote or drew something here (or is a company): MangaUpdates knows those, and they are warmed first. */
  private main(r: PersonRow): boolean {
    return r.kind === 'company' || (this.byPerson.get(r.id) ?? []).some((c) => isAuthorRole(c.role) || isArtistRole(c.role));
  }

  // ------------------------------------------------------------------ when details are fetched

  /** Never fetched, a month old, or failed twelve hours ago. */
  private due(r: PersonRow, now = Date.now()): boolean {
    if (!r.fetched_at) return true;
    return now - Date.parse(r.fetched_at) >= (r.error ? RETRY_HOURS * 3_600_000 : DETAILS_DAYS * 86_400_000);
  }

  /** Looks a person up, once at a time; a look-up already on its way becomes as urgent as this one. */
  private start(id: number, urgency: Urgency): Promise<void> {
    const had = this.jobs.get(id);
    if (had) {
      if (moreUrgent(urgency, had.ticket.urgency)) {
        had.ticket.urgency = urgency;
        this.meta.nudge();
      }
      return had.done;
    }
    const ticket: Ticket = { urgency };
    const done = this.fetch(id, ticket)
      .catch((e) => console.error(`Details of person ${id}:`, e))
      .finally(() => this.jobs.delete(id));
    this.jobs.set(id, { done, ticket });
    return done;
  }

  /**
   * Fetches a person's details when they are missing or old. Waits at most `waitMs` for the first ones;
   * details fetched before are shown as they are while they are fetched again behind the page.
   */
  async ensure(id: number, waitMs: number, urgency: Urgency = 'now'): Promise<void> {
    const r = this.row(id);
    if (!r || !this.meta.enabled() || !this.due(r)) return;
    const job = this.start(id, urgency);
    if (waitMs > 0 && !r.fetched_at) await Promise.race([job, sleep(waitMs)]);
  }

  /**
   * Somebody opened this series: the details and pictures of its people are fetched now, ahead of the
   * warm-up, the names in Details first (who wrote it, who drew it, who publishes it). By the time the
   * reader taps a name, the page is there.
   */
  prefetch(seriesId: number): void {
    if (!this.ahead || !this.meta.enabled()) return;
    const rows = this.load();
    const order = [...(this.bySeries.get(seriesId) ?? [])].sort((a, b) => {
      const ra = rows.get(a.person_id);
      const rb = rows.get(b.person_id);
      const main = (r: PersonRow | undefined, c: CreditRow) => (r?.kind === 'company' || isAuthorRole(c.role) || isArtistRole(c.role) ? 0 : 1);
      return main(ra, a) - main(rb, b) || a.position - b.position;
    });
    const seen = new Set<number>();
    for (const c of order) {
      const r = rows.get(c.person_id);
      if (!r || seen.has(r.id)) continue;
      seen.add(r.id);
      if (this.due(r)) void this.start(r.id, 'soon');
      else if (r.image_url) this.keepPicture(r.image_url);
    }
  }

  /** People whose details are due, in the order the warm-up takes them: never fetched before old, writers, artists and publishers before the rest, those with the most series first. */
  backlog(): number[] {
    const rows = this.load();
    const now = Date.now();
    const out: { id: number; rank: number; works: number }[] = [];
    for (const r of rows.values()) {
      if (!this.due(r, now)) continue;
      const credits = this.byPerson.get(r.id) ?? [];
      if (!credits.length) continue; // credited on nothing any more
      out.push({ id: r.id, rank: (r.fetched_at ? 2 : 0) + (this.main(r) ? 0 : 1), works: new Set(credits.map((c) => c.series_id)).size });
    }
    return out.sort((a, b) => a.rank - b.rank || b.works - a.works || a.id - b.id).map((x) => x.id);
  }

  scheduleWarm(ms: number): void {
    if (!this.ahead || this.stopped) return;
    if (this.warmTimer) clearTimeout(this.warmTimer);
    this.warmTimer = setTimeout(() => void this.warm(), ms);
    this.warmTimer.unref?.();
  }

  /**
   * The warm-up: fetches the details and pictures of everyone ahead of time, in the background and at the
   * sites' steady pace, so a page is ready before anybody opens it. On a big library the first pass takes
   * a few hours; what somebody opens meanwhile goes first. Then it looks again every few hours for
   * details that got old.
   */
  warm(): Promise<void> {
    if (this.warming) return this.warming;
    this.warming = (async () => {
      try {
        const line = this.backlog();
        const total = line.length;
        const before = this.art.warmed;
        const gap = this.meta.gaps.anilist * WARM_GAPS;
        for (;;) {
          if (this.stopped || !this.meta.enabled()) break;
          const id = line.shift();
          if (id === undefined) break;
          const r = this.row(id);
          if (!r || !this.due(r)) continue;
          const began = Date.now();
          await this.start(id, 'idle');
          const rest = gap - (Date.now() - began);
          if (rest > 0 && line.length) await sleep(rest);
        }
        if (!this.stopped && this.meta.enabled()) await this.checkPictures();
        if (total || this.art.warmed > before) console.log(`People: details of ${total} looked up ahead of time, ${this.art.warmed - before} pictures kept`);
      } catch (e) {
        console.error('People warm-up:', e);
      } finally {
        this.warming = null;
        this.scheduleWarm(WARM_EVERY_MS);
      }
    })();
    return this.warming;
  }

  stop(): void {
    this.stopped = true;
    if (this.warmTimer) clearTimeout(this.warmTimer);
  }

  // ------------------------------------------------------------------ fetching

  private async anilistStaff(r: PersonRow, errors: string[], ticket: Ticket): Promise<{ id: number; staff: Record<string, any>; works: OnlineWork[] } | null> {
    try {
      let id = r.anilist_id;
      if (!id) {
        // only a name that is exactly theirs: a picture of somebody else is worse than none
        const found = await this.meta.anilist(STAFF_SEARCH, { q: r.name }, ticket);
        const want = [r.key, r.sorted_key];
        const hit = ((found?.Page?.staff ?? []) as Record<string, any>[]).find((s) =>
          [s.name?.full, s.name?.native, ...(s.name?.alternative ?? [])].some(
            (n) => typeof n === 'string' && n && (want.includes(nameKey(n)) || want.includes(sortedNameKey(n)) || (r.native && n === r.native)),
          ),
        );
        if (!hit) return null;
        id = hit.id as number;
      }
      // one request: their facts and four pages of works (a hundred), each page under its own name
      const data = await this.meta.anilist(STAFF_QUERY, { id }, ticket);
      const staff = (data?.p1 ?? null) as Record<string, any> | null;
      if (!staff) return null;
      const works = new Map<number, OnlineWork>();
      for (let page = 1; page <= STAFF_PAGES; page++) {
        for (const e of data?.[`p${page}`]?.staffMedia?.edges ?? []) {
          const n = e?.node;
          if (!n?.id) continue;
          const role = e.staffRole ? cleanRole(String(e.staffRole)) : null;
          const had = works.get(n.id);
          if (had) {
            if (role && !had.roles.includes(role)) had.roles.push(role);
            continue;
          }
          works.set(n.id, {
            anilist_id: n.id,
            mangaupdates_id: null,
            title: n.title?.english || n.title?.romaji || String(n.id),
            date: dateOf(n.startDate),
            roles: role ? [role] : [],
            format: n.format ? formatLabel(n.format) : null,
            country: n.countryOfOrigin ?? null,
            status: n.status ? String(n.status).toLowerCase().replace(/_/g, ' ') : null,
            image: picture(n.coverImage?.large),
            url: n.siteUrl ?? `https://anilist.co/manga/${n.id}`,
            adult: !!n.isAdult,
          });
        }
      }
      return { id, staff, works: [...works.values()] };
    } catch (e) {
      errors.push((e as Error).message);
      return null;
    }
  }

  private async muSearch(kind: PersonKind, r: PersonRow, errors: string[], ticket: Ticket): Promise<{ id: number; total: number | null } | null> {
    try {
      const body = await this.meta.call(
        'mangaupdates',
        kind === 'person' ? '/authors/search' : '/publishers/search',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ search: r.name, perpage: 10 }),
        },
        ticket,
      );
      for (const hit of body?.results ?? []) {
        const rec = hit.record ?? {};
        const names = [rec.name, hit.hit_name].filter((n): n is string => typeof n === 'string');
        if (!names.some((n) => nameKey(n) === r.key || sortedNameKey(n) === r.sorted_key)) continue;
        const id = Number(kind === 'person' ? rec.id : rec.publisher_id);
        if (id) return { id, total: Number(rec.stats?.total_series) || null };
      }
    } catch (e) {
      errors.push((e as Error).message);
    }
    return null;
  }

  /** A person on MangaUpdates: who they are and what they made, asked for at the same time. */
  private async muAuthor(r: PersonRow, errors: string[], ticket: Ticket): Promise<{ id: number; author: Record<string, any> | null; series: Record<string, any>[] } | null> {
    const id = r.mangaupdates_id ?? (await this.muSearch('person', r, errors, ticket))?.id ?? null;
    if (!id) return null;
    try {
      const [author, list] = await Promise.all([
        this.meta.call('mangaupdates', `/authors/${id}`, {}, ticket),
        this.meta.call(
          'mangaupdates',
          `/authors/${id}/series`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderby: 'year' }),
          },
          ticket,
        ),
      ]);
      return { id, author, series: (list?.series_list ?? []) as Record<string, any>[] };
    } catch (e) {
      errors.push((e as Error).message);
      return { id, author: null, series: [] };
    }
  }

  private async fetch(id: number, ticket: Ticket): Promise<void> {
    const r = this.row(id);
    if (!r) return;
    const errors: string[] = [];
    const d: PersonDetails = {
      alt_names: [],
      description: null,
      born: null,
      died: null,
      hometown: null,
      years_active: null,
      occupations: [],
      company_type: null,
      links: [],
      works: [],
      works_total: null,
    };
    let anilistId = r.anilist_id;
    let muId = r.mangaupdates_id;
    let image: string | null = null;
    if (r.kind === 'person') {
      // MangaUpdates lists who writes and draws: a translator or an editor AniList knows is not looked for there
      const askMu = !!r.mangaupdates_id || !r.anilist_id || this.main(r);
      // both sites at the same time
      const [al, mu] = await Promise.all([this.anilistStaff(r, errors, ticket), askMu ? this.muAuthor(r, errors, ticket) : null]);
      if (al) {
        anilistId = al.id;
        const s = al.staff;
        image = picture(s.image?.large);
        d.alt_names.push(...[s.name?.full, s.name?.native, ...(s.name?.alternative ?? [])].filter((n): n is string => typeof n === 'string' && !!n));
        d.description = cleanText(s.description);
        d.born = dateOf(s.dateOfBirth);
        d.died = dateOf(s.dateOfDeath);
        d.hometown = s.homeTown || null;
        const years = (s.yearsActive ?? []).filter(Boolean) as number[];
        d.years_active = years.length ? (years[1] ? `${years[0]}–${years[1]}` : `${years[0]}`) : null;
        d.occupations = (s.primaryOccupations ?? []).filter(Boolean);
        d.links.push({ site: 'AniList', url: s.siteUrl ?? `https://anilist.co/staff/${al.id}` });
        d.works.push(...al.works);
      }
      if (mu) {
        muId = mu.id;
        const a = mu.author;
        if (a) {
          image ??= picture(a.image?.url?.original);
          d.alt_names.push(...(a.associated ?? []).map((x: { name?: string }) => x.name).filter(Boolean));
          if (a.actualname && !d.alt_names.includes(a.actualname)) d.alt_names.push(a.actualname);
          d.description ??= cleanText(a.comments);
          d.born ??= dateOf(a.birthday);
          d.hometown ??= a.birthplace || null;
          if (a.url) d.links.push({ site: 'MangaUpdates', url: a.url });
          const site = a.social?.officialsite;
          if (typeof site === 'string' && /^https?:\/\//.test(site)) d.links.push({ site: 'Website', url: site });
        }
        const seen = new Set(d.works.map((w) => nameKey(w.title)));
        for (const w of mu.series) {
          if (!w.series_id || !w.title) continue;
          const title = cleanText(w.title) ?? String(w.title);
          if (seen.has(nameKey(title))) {
            const same = d.works.find((x) => nameKey(x.title) === nameKey(title));
            if (same) same.mangaupdates_id ??= Number(w.series_id);
            continue;
          }
          seen.add(nameKey(title));
          d.works.push({
            anilist_id: null,
            mangaupdates_id: Number(w.series_id),
            title,
            date: w.year ? String(w.year) : null,
            roles: [],
            format: /\(novel\)$/i.test(title) ? 'Novel' : null,
            country: null,
            status: null,
            image: null,
            url: w.url ?? null,
            adult: (w.genres ?? []).some((g: string) => ADULT_GENRES.has(String(g).toLowerCase())),
          });
        }
      }
    } else {
      let total: number | null = null;
      if (!muId) {
        const hit = await this.muSearch('company', r, errors, ticket);
        muId = hit?.id ?? null;
        total = hit?.total ?? null;
      }
      if (muId) {
        try {
          const p = await this.meta.call('mangaupdates', `/publishers/${muId}`, {}, ticket);
          if (p) {
            d.alt_names.push(...(p.associated ?? []).map((x: { name?: string }) => x.name).filter(Boolean));
            d.description = cleanText(p.info);
            d.company_type = p.type || null;
            if (p.url) d.links.push({ site: 'MangaUpdates', url: p.url });
            const site = p.site ?? p.social?.officialsite;
            if (typeof site === 'string' && /^https?:\/\//.test(site)) d.links.push({ site: 'Website', url: site });
            total ??= Number(p.stats?.total_series) || null;
          }
        } catch (e) {
          errors.push((e as Error).message);
        }
      }
      d.works_total = total;
    }
    d.alt_names = [...new Set(d.alt_names)].filter((n) => n !== r.name);
    const newKeys = keysOf(...d.alt_names);
    const addNames = this.db.prepare('INSERT OR IGNORE INTO people_names (key, person_id) VALUES (?, ?)');
    for (const k of newKeys) addNames.run(k, id);
    const failed = errors.length > 0 && !d.links.length;
    const old = this.details(r);
    const keep = failed && old ? old : d;
    const free = (col: 'anilist_id' | 'mangaupdates_id', v: number | null) =>
      v && !this.db.prepare(`SELECT 1 FROM people WHERE ${col} = ? AND id != ?${col === 'mangaupdates_id' ? ' AND kind = ?' : ''}`).get(
        ...(col === 'mangaupdates_id' ? [v, id, r.kind] : [v, id]),
      )
        ? v
        : null;
    this.db
      .prepare(
        `UPDATE people SET anilist_id = COALESCE(anilist_id, ?), mangaupdates_id = COALESCE(mangaupdates_id, ?), image_url = COALESCE(?, image_url),
           details = ?, fetched_at = ?, error = ? WHERE id = ?`,
      )
      .run(free('anilist_id', anilistId), free('mangaupdates_id', muId), image, JSON.stringify(keep), nowIso(), errors.join('; ').slice(0, 1000) || null, id);
    // only this person changed: their row is read again, nobody else's
    const now = this.db.prepare(`SELECT ${ROW} FROM people WHERE id = ?`).get(id) as PersonRow | undefined;
    if (this.rows && now) {
      this.rows.set(id, now);
      const names = this.names.get(id) ?? this.names.set(id, []).get(id)!;
      for (const k of newKeys) if (!names.includes(k)) names.push(k);
    }
    this.remember(id, keep);
    // their pictures now, so their page never waits for another site: their own always; the covers of
    // all their works for those who write, draw or publish; of the first ones their page shows for the
    // other staff of a series somebody is looking at (a letterer may have worked on hundreds)
    if (this.ahead && now) this.keepPictures(now, keep, this.main(now) ? Infinity : ticket.urgency !== 'idle' ? WORKS_AHEAD : 0);
  }

  // ------------------------------------------------------------------ pictures

  /**
   * Where a picture is kept: by its address, not by person (two people on one series share its cover),
   * 256 folders of each kind however many people there are.
   */
  private place(name: string, url: string): { folder: string; name: string } {
    const face = name === 'picture';
    return { folder: join('people', face ? 'faces' : 'works', artVersion(url).slice(0, 2)), name: face ? 'p' : 'w' };
  }

  /** Keeps a picture and the small copy the site has of it. */
  private keepPicture(url: string, name = 'picture'): void {
    for (const u of [sizedUrl(url, 's'), url]) {
      if (!u) continue;
      const at = this.place(name, u);
      void this.art.warm(at.folder, at.name, u);
    }
  }

  /** Keeps their picture and the covers of the first `works` of their works (as their page lists them: oldest first). */
  private keepPictures(r: PersonRow, d: PersonDetails | null, works: number): void {
    if (r.image_url) this.keepPicture(r.image_url);
    if (works > 0) for (const w of (d?.works ?? []).slice(0, works)) if (w.image) this.keepPicture(w.image, 'work');
  }

  /** Once after each start: the pictures of people whose details were fetched before pictures were kept ahead (an upgrade), or lost. */
  private async checkPictures(): Promise<void> {
    if (this.picturesChecked) return;
    this.picturesChecked = true;
    for (const r of [...this.load().values()]) {
      if (this.stopped) return;
      if (!r.fetched_at) continue;
      const main = this.main(r);
      if (!r.image_url && !main) continue;
      this.keepPictures(r, main ? this.details(r) : null, main ? Infinity : 0);
      await pause();
    }
  }

  /**
   * A picture of a person ('picture') or of one of their works online ('work-N'), kept in <data>/artwork/people;
   * `size`: the smaller copy the site has, when it has one.
   */
  async image(id: number, name: string, size: PictureSize | null = null): Promise<Kept | null> {
    const r = this.row(id);
    if (!r) return null;
    let url: string | null = null;
    if (name === 'picture') url = r.image_url;
    else {
      const m = /^work-(\d+)$/.exec(name);
      if (m) url = this.details(r)?.works[Number(m[1])]?.image ?? null;
    }
    if (!url) return null;
    const small = size ? sizedUrl(url, size) : null;
    if (small) {
      const at = this.place(name, small);
      try {
        return await this.art.get(at.folder, at.name, small);
      } catch {
        // the site has no smaller copy of this one after all: the picture itself
      }
    }
    const at = this.place(name, url);
    return this.art.get(at.folder, at.name, url);
  }
}

function formatLabel(f: string): string {
  return ({ MANGA: 'Manga', NOVEL: 'Novel', ONE_SHOT: 'One shot' } as Record<string, string>)[f] ?? f.charAt(0) + f.slice(1).toLowerCase().replace(/_/g, ' ');
}

const STAFF_SEARCH = `query ($q: String) { Page(perPage: 8) { staff(search: $q) { id name { full native alternative } } } }`;
/** AniList gives 25 works a page: four pages in one request, each `Staff` under its own name (p1 with their facts). */
const STAFF_PAGES = 4;
const STAFF_FACTS = `id siteUrl name { full native alternative } image { large } description(asHtml: false)
  primaryOccupations dateOfBirth { year month day } dateOfDeath { year month day } yearsActive homeTown`;
const staffWorks = (page: number) => `staffMedia(type: MANGA, sort: START_DATE, page: ${page}, perPage: 25) {
    edges { staffRole node { id title { english romaji } format countryOfOrigin status startDate { year month day } coverImage { large } isAdult siteUrl } }
  }`;
const STAFF_QUERY = `query ($id: Int) {
  ${Array.from({ length: STAFF_PAGES }, (_x, i) => `p${i + 1}: Staff(id: $id) { ${i === 0 ? STAFF_FACTS : 'id'} ${staffWorks(i + 1)} }`).join('\n  ')}
}`;
