/**
 * The library: ManhuaReader reads series folders itself (1.0.0), like Komga or Kavita. Nothing here
 * needs ManhuaScraper.
 *
 *   <library>/<Series folder>/            one series
 *       cover.jpg                         its cover (cover, folder or poster), else the first page
 *       manhua.json                       optional: what ManhuaScraper knew (ids, titles, chapter names)
 *       <anything>.cbz | .zip             a chapter (ComicInfo.xml inside is read when there)
 *       <sub folder of images>/           a chapter
 *       loose images                      one chapter, when there is nothing else
 *
 * A scan only reads what changed since the last one (folder listings, sizes and times). ZIP indexes
 * and ComicInfo.xml are read when a file is new or changed; page sizes when a chapter is first opened.
 *
 * Ids are ManhuaReader's own and stay put: a renamed or moved file keeps its chapter id (same pages),
 * and a file that disappears is only hidden, for 30 days, so a remount never loses reading state.
 * Before 1.0.0 reading state was keyed by ManhuaScraper's ids: a folder whose manhua.json carries
 * them takes those same ids (when no newer series has them), so nothing needs rewriting.
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, type Stats } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { type Db, nowIso, Settings, tx } from './db.ts';
import { IMAGE_EXT, imageSize } from './images.ts';
import { placeSideStories } from './sidestories.ts';
import { readEntry, readFromZipAsync, withZip, withZipAsync, type ZipEntry } from './zip.ts';

// ---------------------------------------------------------------------- the shapes the API serves

export type Chapter = {
  id: number;
  number: number;
  title: string | null;
  volume: string | null;
  label: string;
  pages: number | null;
  published_at: string | null;
  /** A side story set after the main story, against its number in the files (1.47.0). */
  aside?: boolean;
};

export type Series = {
  id: number;
  title: string;
  cover: string;
  poster: string | null;
  type: string | null;
  status: string;
  year: string | null;
  genres: string[];
  adult: boolean;
  latest_chapter: number | null;
  /** When the series folder was first found. */
  added_at: string;
  /** When its newest chapter arrived (null without chapters). */
  updated_at: string | null;
  /**
   * When its newest chapter came out: the latest `published_at` of its chapters (manhua.json, ComicInfo.xml),
   * "2025-11-30" or a full time. Null when no chapter says (1.14.0).
   */
  released_at: string | null;
  /** The chapter that came out last and the one that arrived last, as labels ("Chapter 12"), for Home's rows (1.17.0). */
  released_chapter: string | null;
  arrived_chapter: string | null;
  chapter_list: Chapter[];
};

export type PageInfo = { index: number; width: number | null; height: number | null; url: string };

export type ChapterAccess = {
  id: number;
  series_id: number;
  adult: boolean;
  pages: number | null;
};

export type ChapterDetail = Chapter & {
  series_id: number;
  series_title: string;
  /** "Manga", "Manhwa", "Manhua" ...: the app starts the reader by it (1.36.0). */
  series_type: string | null;
  adult: boolean;
  version: string;
  page_list: PageInfo[];
  prev: Chapter | null;
  next: Chapter | null;
};

export type Update = Chapter & { series_id: number; series_title: string; adult: boolean; cover: string; poster: string | null; downloaded_at: string | null };
/** The chapters of one series that arrived on one day. */
export type ReleaseGroup = { series: Series; chapters: Chapter[]; at: string };
export type ReleaseDay = { day: string; items: ReleaseGroup[] };

/** A series' ids on the list sites and its other titles: what list sync matches with. */
export type SeriesIds = {
  id: number;
  title: string;
  alt_titles: string[];
  adult: boolean;
  ids: { anilist: number | null; mal: number | null; mangadex: string | null; mangaupdates: number | null };
};

// ---------------------------------------------------------------------- files

/** manhua.json as ManhuaScraper writes it (every field optional). */
export type Sidecar = {
  format?: string;
  title?: string;
  alt_titles?: string[];
  ids?: { anilist?: number | null; mal?: number | null; mangadex?: string | null; mangaupdates?: number | null };
  adult?: boolean;
  status?: string | null;
  type?: string | null;
  year?: string | null;
  latest_chapter?: number | null;
  scraper?: { series_id?: number };
  chapters?: { file?: string; number?: number; title?: string | null; volume?: string | null; published_at?: string | null; scraper_chapter_id?: number }[];
};

export const SIDECAR = 'manhua.json';
export const ARCHIVE_EXT = /\.(cbz|zip)$/i;
const COVER = /^(cover|folder|poster)\.(jpe?g|png|webp|gif|avif)$/i;
/** Folders that are never series: NAS and OS litter. */
const SKIP_DIR = /^(\.|@eaDir$|#recycle$|#snapshot$|\$RECYCLE\.BIN$|System Volume Information$|lost\+found$)/i;
/** How long a missing file or folder keeps its id (and stays hidden). */
const KEEP_GONE_DAYS = 30;

export type ComicInfo = {
  series?: string;
  localized?: string;
  title?: string;
  number?: string;
  volume?: string;
  year?: string;
  month?: string;
  day?: string;
  summary?: string;
  writer?: string;
  penciller?: string;
  genre?: string;
  age?: string;
  web?: string;
};

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return XML_ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function parseComicInfo(xml: string): ComicInfo {
  const tag = (name: string) => {
    const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i').exec(xml);
    const v = m ? unescapeXml(m[1]).trim() : '';
    return v || undefined;
  };
  return {
    series: tag('Series'),
    localized: tag('LocalizedSeries'),
    title: tag('Title'),
    number: tag('Number'),
    volume: tag('Volume'),
    year: tag('Year'),
    month: tag('Month'),
    day: tag('Day'),
    summary: tag('Summary'),
    writer: tag('Writer'),
    penciller: tag('Penciller'),
    genre: tag('Genre'),
    age: tag('AgeRating'),
    web: tag('Web'),
  };
}

/** ComicInfo AgeRating values that mean 18+. */
export function adultAge(age: string | undefined): boolean {
  return !!age && /(adults only|18\+|x18|r18|mature 17\+ \(sexual\))/i.test(age);
}

/** Genres that mean 18+, for files that name them without an age rating (1.47.0; the metadata sites' are read in metadata.ts). */
const adultGenre = (g: string) => /^(adult|hentai|pornographic|erotica|18\+|r-?18)$/i.test(g.trim());

/** Natural order: "2.jpg" before "10.jpg". */
/** Is the date `a` after `b`? Dates as the files give them: "2018", "2018-03-04" or a full time; one that is no date never is. */
export function laterDate(a: string, b: string | undefined): boolean {
  const x = Date.parse(a);
  if (Number.isNaN(x)) return false;
  return !b || x > Date.parse(b);
}

/**
 * Are a series' chapter dates the days somebody uploaded them, not the days they came out (1.50.0)? So it is
 * for a series that has ended when even its earliest chapter is dated years after the series began: a manga of
 * 1992 scanned last week is not "Just released". One that still runs is believed: its newest chapter is new.
 */
export function datesAreUploads(status: string, year: number | string | null, first: string | null): boolean {
  if (!first || !year || status.toLowerCase() === 'ongoing') return false;
  return Number(first.slice(0, 4)) - Number(year) >= (status === 'unknown' ? 10 : 3);
}

export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/** A title as A to Z files it: without the quote marks, brackets and dots it may open with (1.47.0). */
export function titleKey(title: string): string {
  const c = title.charCodeAt(0);
  if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57)) return title;
  return title.replace(/^[^\p{L}\p{N}]+/u, '') || title;
}

export const compareTitles = (a: string, b: string): number => naturalCompare(titleKey(a), titleKey(b)) || naturalCompare(a, b);

/** The chapter number in a file name: "Solo Leveling - Ch. 0012.5.cbz" -> 12.5. */
export function numberFromName(name: string): number | null {
  const stem = name.replace(/\.(cbz|zip|cbr|cb7|rar|7z)$/i, ''); // only known endings: "Ch.7" is a folder
  const word = /(?:chapter|chap|ch|episode|ep|#|c)[\s._-]*(\d+(?:\.\d+)?)/i.exec(stem);
  if (word) return Number(word[1]);
  const nums = [...stem.matchAll(/(?<![a-z])(\d+(?:\.\d+)?)/gi)].filter((m) => !/(?:vol|v|season|s)[\s._-]*$/i.test(stem.slice(0, m.index)));
  return nums.length ? Number(nums[nums.length - 1][1]) : null;
}

/** "Chapter 12", "Ch. 12", "Episode 12", "12": a title that is only the number. */
function bareTitle(title: string, n: number | null): boolean {
  const m = /^\s*(?:chapter|chap|ch|episode|ep|#)?\.?\s*(\d+(?:\.\d+)?)\s*$/i.exec(title);
  return !!m && (n === null || Number(m[1]) === n);
}

type Found = {
  file: string;
  kind: 'zip' | 'dir' | 'loose';
  size: number;
  mtime: number;
};

type ScannedPages = { pages: [string, number | null, number | null][]; fingerprint: string; comic: ComicInfo | null };

/** Lets the server answer requests between two pieces of a long scan. */
const breather = () => new Promise<void>((r) => setImmediate(r));

function readHead(path: string, bytes = 262_144): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function imagesOf(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && IMAGE_EXT.test(e.name) && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort(naturalCompare);
}

async function imagesOfAsync(dir: string): Promise<string[]> {
  return (await readdir(dir, { withFileTypes: true }))
    .filter((e) => e.isFile() && IMAGE_EXT.test(e.name) && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort(naturalCompare);
}

function zipImages(entries: ZipEntry[]): ZipEntry[] {
  return entries.filter((e) => IMAGE_EXT.test(e.name) && !/(^|\/)(__MACOSX|\.)/.test(e.name)).sort((a, b) => naturalCompare(a.name, b.name));
}

/** Async version of scanPages(): reads CBZ central directory / ComicInfo.xml and image folders off the event loop (1.52.2). */
async function scanPagesAsync(seriesDir: string, f: Found): Promise<ScannedPages> {
  if (f.kind === 'zip') {
    return await withZipAsync(join(seriesDir, f.file), async (fh, entries) => {
      const imgs = zipImages(entries);
      const ci = entries.find((e) => e.name.toLowerCase() === 'comicinfo.xml' || e.name.toLowerCase().endsWith('/comicinfo.xml'));
      let comic: ComicInfo | null = null;
      if (ci && ci.size < 1_000_000) {
        try {
          comic = parseComicInfo((await readFromZipAsync(fh, ci)).toString('utf8'));
        } catch {
          comic = null;
        }
      }
      const first = imgs[0];
      const last = imgs[imgs.length - 1];
      return {
        pages: imgs.map((e) => [e.name, null, null] as [string, null, null]),
        fingerprint: first ? `${imgs.length}:${first.crc.toString(16)}:${last.crc.toString(16)}:${first.size}` : `0:${f.size}`,
        comic,
      };
    });
  }
  const dir = f.kind === 'dir' ? join(seriesDir, f.file) : seriesDir;
  const imgs = (await imagesOfAsync(dir)).filter((n) => f.kind === 'dir' || !COVER.test(n));
  const sizes = imgs.length ? [(await stat(join(dir, imgs[0]))).size, (await stat(join(dir, imgs[imgs.length - 1]))).size] : [0, 0];
  let comic: ComicInfo | null = null;
  if (f.kind === 'dir') {
    try {
      comic = parseComicInfo(await readFile(join(dir, 'ComicInfo.xml'), 'utf8'));
    } catch {
      comic = null;
    }
  }
  return {
    pages: imgs.map((n) => [n, null, null] as [string, null, null]),
    fingerprint: `${imgs.length}:dir:${sizes[0]}:${sizes[1]}`,
    comic,
  };
}

/** Pages (names only: sizes come when the chapter is opened), a fingerprint and ComicInfo of one chapter. */
function scanPages(seriesDir: string, f: Found): ScannedPages {
  if (f.kind === 'zip') {
    return withZip(join(seriesDir, f.file), (fd, entries) => {
      const imgs = zipImages(entries);
      const ci = entries.find((e) => e.name.toLowerCase() === 'comicinfo.xml' || e.name.toLowerCase().endsWith('/comicinfo.xml'));
      let comic: ComicInfo | null = null;
      if (ci && ci.size < 1_000_000) {
        try {
          comic = parseComicInfo(readEntry(fd, ci).toString('utf8'));
        } catch {
          comic = null;
        }
      }
      const first = imgs[0];
      const last = imgs[imgs.length - 1];
      return {
        pages: imgs.map((e) => [e.name, null, null] as [string, null, null]),
        fingerprint: first ? `${imgs.length}:${first.crc.toString(16)}:${last.crc.toString(16)}:${first.size}` : `0:${f.size}`,
        comic,
      };
    });
  }
  const dir = f.kind === 'dir' ? join(seriesDir, f.file) : seriesDir;
  const imgs = imagesOf(dir).filter((n) => f.kind === 'dir' || !COVER.test(n));
  const sizes = imgs.length ? [statSync(join(dir, imgs[0])).size, statSync(join(dir, imgs[imgs.length - 1])).size] : [0, 0];
  let comic: ComicInfo | null = null;
  const ciPath = join(dir, 'ComicInfo.xml');
  if (f.kind === 'dir' && existsSync(ciPath)) {
    try {
      comic = parseComicInfo(readFileSync(ciPath, 'utf8'));
    } catch {
      comic = null;
    }
  }
  return {
    pages: imgs.map((n) => [n, null, null] as [string, null, null]),
    fingerprint: `${imgs.length}:dir:${sizes[0]}:${sizes[1]}`,
    comic,
  };
}

// ---------------------------------------------------------------------- rows

type SeriesRow = {
  id: number;
  library_id: number;
  folder: string;
  title: string;
  sidecar: string | null;
  comic: string | null;
  cover: string | null;
  signature: string | null;
  added_at: string;
  gone_at: string | null;
};

type ChapterRow = {
  id: number;
  series_id: number;
  file: string;
  kind: 'zip' | 'dir' | 'loose';
  size: number;
  mtime: number;
  number: number | null;
  title: string | null;
  volume: string | null;
  published_at: string | null;
  comic: string | null;
  pages: string;
  page_count: number;
  sized: number;
  fingerprint: string | null;
  added_at: string;
  gone_at: string | null;
};

/** What a library folder holds: manhua (series of chapters, this file) or books and audiobooks (books.ts). */
export type LibraryKind = 'comics' | 'books';
export const LIBRARY_KINDS: LibraryKind[] = ['comics', 'books'];

export type LibraryRow = { id: number; path: string; kind: LibraryKind; added_at: string };

export type ScanStatus = {
  running: boolean;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  folders: number;
  changed: number;
};

/** What the metadata layer knows about a series (see metadata.ts). */
export type MetaFacts = {
  ids: SeriesIds['ids'];
  adult: boolean | null;
  adult_override: boolean | null;
  poster: string | null;
  status: string | null;
  type: string | null;
  year: string | null;
  genres: string[];
  alt_titles: string[];
  latest_chapter: number | null;
  title: string | null;
};

export type MetaSource = { facts(seriesId: number): MetaFacts | null; version(): number };

const BLANK_IDS = { anilist: null, mal: null, mangadex: null, mangaupdates: null };

function json<T>(s: string | null): T | null {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

function intOrNull(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
}

export function sidecarIds(s: Sidecar | null): SeriesIds['ids'] {
  const ids = s?.ids ?? {};
  const md = typeof ids.mangadex === 'string' && /^[0-9a-f-]{36}$/i.test(ids.mangadex) ? ids.mangadex.toLowerCase() : null;
  return { anilist: intOrNull(ids.anilist), mal: intOrNull(ids.mal), mangadex: md, mangaupdates: intOrNull(ids.mangaupdates) };
}

function cleanFolderTitle(folder: string): string {
  return folder.replace(/\s*[[(](?:manhwa|manhua|manga|webtoon|digital|complete|ongoing)[\])]\s*$/i, '').trim() || folder;
}

function signatureOf(entries: { name: string; size: number; mtime: number }[]): string {
  const h = createHash('sha1');
  for (const e of entries) h.update(`${e.name}\0${e.size}\0${e.mtime}\n`);
  return h.digest('hex');
}

export type LibraryOptions = {
  db: Db;
  /** Library folders from the environment (MANHUAREADER_LIBRARY), added once when there are none. */
  defaultPaths?: string[];
  /** Called after a scan changed something (new chapters, removed ones). */
  onChange?: (seriesIds: number[]) => void;
};

/** Minimal sidecar fields retained in memory (drops bulky chapters[] list after scan). */
type SidecarLite = {
  adult: boolean;
  type: string | null;
  status: string | null;
  year: string | null;
  latest_chapter: number | null;
  alt_titles: string[];
  ids: Record<string, string | number>;
  parsedIds: SeriesIds['ids'];
  scraper_series_id: number | null;
};

/** Minimal ComicInfo fields retained in memory (drops summary/writer/penciller/web). */
type ComicLite = {
  adult: boolean;
  year: string | null;
  genres: string[];
};

function compactSidecar(s: Sidecar | null): SidecarLite | null {
  if (!s) return null;
  const rawIds: Record<string, string | number> = {};
  for (const [site, id] of Object.entries((s.ids ?? {}) as Record<string, unknown>)) {
    if ((typeof id === 'string' && id !== '') || typeof id === 'number') rawIds[site] = id;
  }
  return {
    adult: !!s.adult,
    type: typeof s.type === 'string' ? s.type : null,
    status: typeof s.status === 'string' ? s.status : null,
    year: s.year ? String(s.year) : null,
    latest_chapter: typeof s.latest_chapter === 'number' ? s.latest_chapter : null,
    alt_titles: (s.alt_titles ?? []).filter((x): x is string => typeof x === 'string'),
    ids: rawIds,
    parsedIds: sidecarIds(s),
    scraper_series_id: typeof s.scraper?.series_id === 'number' ? s.scraper.series_id : null,
  };
}

function compactComic(c: ComicInfo | null): ComicLite | null {
  if (!c) return null;
  return {
    adult: adultAge(c.age),
    year: c.year ?? null,
    genres: (c.genre ?? '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean),
  };
}

/** A folder that shows as part of another series (doubles.ts). */
type MergedFolder = { id: number; into: number; side: SidecarLite | null; comic: ComicLite | null };

/** One series as its folder has it, before the looked up details are laid over it. */
type BaseSeries = {
  id: number;
  title: string;
  added_at: string;
  side: SidecarLite | null;
  comic: ComicLite | null;
  chapters: Chapter[];
  updated_at: string | null;
  released_at: string | null;
  /** The earliest date among its chapters. */
  first_released: string | null;
  released_chapter: string | null;
  arrived_chapter: string | null;
};

export class Library {
  db: Db;
  settings: Settings;
  meta: MetaSource | null = null;
  status: ScanStatus = { running: false, started_at: null, finished_at: null, error: null, folders: 0, changed: 0 };
  private onChange?: (ids: number[]) => void;
  private cache: {
    key: string;
    series: Series[];
    byId: Map<number, Series>;
    chapterSeries: Map<number, number>;
    scraperIds: Map<number, number>;
    siteIds: Map<string, number>;
    seriesIds: SeriesIds[];
  } | null = null;
  /** What the folders say, kept until a scan changes it: details looked up for one series must not reread every chapter. */
  private base: { generation: number; series: BaseSeries[]; chapterSeries: Map<number, number>; scraperIds: Map<number, number>; mergedInto: Map<number, number>; twins: Map<number, number>; merged: MergedFolder[] } | null = null;
  private generation = 0;
  private scanning: Promise<ScanStatus> | null = null;
  private again: Set<string> | 'all' | null = null;

  constructor(opts: LibraryOptions) {
    this.db = opts.db;
    this.settings = new Settings(opts.db);
    this.onChange = opts.onChange;
    if (!this.libraries().length && !this.settings.get('libraries_seeded')) {
      for (const p of opts.defaultPaths ?? []) if (p.trim()) this.addLibrary(p.trim(), false);
      this.settings.set('libraries_seeded', '1');
    }
  }

  // ------------------------------------------------------------------ library folders

  libraries(): LibraryRow[] {
    return this.db.prepare('SELECT id, path, kind, added_at FROM libraries WHERE removed_at IS NULL ORDER BY id').all() as LibraryRow[];
  }

  /** The manhua libraries: what this file scans. */
  comicLibraries(): LibraryRow[] {
    return this.libraries().filter((l) => l.kind !== 'books');
  }

  addLibrary(path: string, check = true, kind: LibraryKind = 'comics'): LibraryRow {
    const p = resolve(path.trim());
    if (check) {
      let st: Stats;
      try {
        st = statSync(p);
      } catch {
        throw new Error(`There is no folder at ${p} on the server`);
      }
      if (!st.isDirectory()) throw new Error(`${p} is a file, not a folder`);
    }
    this.db
      .prepare('INSERT INTO libraries (path, kind, added_at) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET removed_at = NULL, kind = excluded.kind')
      .run(p, kind, nowIso());
    this.touch();
    return this.db.prepare('SELECT id, path, kind, added_at FROM libraries WHERE path = ?').get(p) as LibraryRow;
  }

  removeLibrary(id: number): void {
    // Its series are hidden, not forgotten: added back (or under a new path) within 30 days, they keep their ids.
    const now = nowIso();
    tx(this.db, () => {
      this.db.prepare('UPDATE libraries SET removed_at = ? WHERE id = ?').run(now, id);
      this.db.prepare('UPDATE lib_series SET gone_at = COALESCE(gone_at, ?), signature = NULL WHERE library_id = ?').run(now, id);
      this.db
        .prepare('UPDATE lib_chapters SET gone_at = COALESCE(gone_at, ?) WHERE series_id IN (SELECT id FROM lib_series WHERE library_id = ?)')
        .run(now, id);
      this.db.prepare('UPDATE books SET gone_at = COALESCE(gone_at, ?), signature = NULL WHERE library_id = ?').run(now, id);
    });
    this.touch();
  }

  // ------------------------------------------------------------------ ids

  private floor(kind: 'series' | 'chapter'): number {
    return Number(this.settings.get(`legacy_${kind}_floor`) ?? 0) || 0;
  }

  private nextId(kind: 'series' | 'chapter'): number {
    const table = kind === 'series' ? 'lib_series' : 'lib_chapters';
    const max = Number((this.db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM ${table}`).get() as { m: number }).m);
    return Math.max(max, this.floor(kind)) + 1;
  }

  /** ManhuaScraper's id from before 1.0.0, when it is still free and old reading state may use it. */
  private legacyId(kind: 'series' | 'chapter', id: unknown): number | null {
    const n = intOrNull(id);
    if (n === null || n > this.floor(kind)) return null;
    const table = kind === 'series' ? 'lib_series' : 'lib_chapters';
    return this.db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(n) ? null : n;
  }

  // ------------------------------------------------------------------ scanning

  /** Scan every library (or only these series folders, as "<library id>/<folder>"). One scan at a time. */
  scan(only?: string[]): Promise<ScanStatus> {
    if (this.scanning) {
      if (!only || this.again === 'all') this.again = 'all';
      else {
        this.again ??= new Set();
        for (const o of only) this.again.add(o);
      }
      return this.scanning;
    }
    this.scanning = (async () => {
      let next: string[] | undefined = only;
      for (;;) {
        await this.runScan(next);
        if (!this.again) break;
        next = this.again === 'all' ? undefined : [...this.again];
        this.again = null;
      }
      return this.status;
    })().finally(() => (this.scanning = null));
    return this.scanning;
  }

  get busy(): boolean {
    return !!this.scanning;
  }

  /** Resolves once no scan is running (for shutting down). */
  async idle(): Promise<void> {
    while (this.scanning) await this.scanning.catch(() => undefined);
  }

  /** Folders a webhook named ("Solo Leveling", or a file path in it) as scan targets. */
  targetsFor(folder: string): string[] {
    const parts = folder.replace(/\\/g, '/').split('/').filter(Boolean);
    // ManhuaScraper names folders of its second (latest releases) folder "@latest/<series>"
    if (parts.length > 1 && parts[0].startsWith('@')) parts.shift();
    const top = parts[0];
    if (!top || top === '.' || top === '..' || top.startsWith('.') || SKIP_DIR.test(top)) return [];
    return this.comicLibraries()
      .filter((l) => existsSync(join(l.path, top)))
      .map((l) => `${l.id}/${top}`);
  }

  private async runScan(only?: string[]): Promise<void> {
    const st = this.status;
    st.running = true;
    st.started_at = nowIso();
    st.error = null;
    st.folders = 0;
    st.changed = 0;
    const changed: number[] = [];
    try {
      for (const lib of this.comicLibraries()) {
        let folders: string[];
        const wanted = only?.filter((o) => o.startsWith(`${lib.id}/`)).map((o) => o.slice(String(lib.id).length + 1));
        if (only && !wanted?.length) continue;
        try {
          folders =
            wanted ??
            (await readdir(lib.path, { withFileTypes: true }))
              .filter((e) => e.isDirectory() && !SKIP_DIR.test(e.name))
              .map((e) => e.name);
        } catch (e) {
          st.error = `Can't read ${lib.path}: ${(e as Error).message}`;
          continue; // an unreachable library hides nothing: a remount must not lose anything
        }
        if (!wanted) {
          // Folders that went away first, so a renamed folder finds its old series (and ids) below.
          const now = nowIso();
          const here = new Set(folders);
          const rows = this.db.prepare('SELECT id, folder FROM lib_series WHERE library_id = ? AND gone_at IS NULL').all(lib.id) as {
            id: number;
            folder: string;
          }[];
          for (const g of rows) {
            if (here.has(g.folder)) continue;
            this.db.prepare('UPDATE lib_series SET gone_at = ?, signature = NULL WHERE id = ?').run(now, g.id);
            this.db.prepare('UPDATE lib_chapters SET gone_at = COALESCE(gone_at, ?) WHERE series_id = ?').run(now, g.id);
            changed.push(g.id);
          }
        }
        for (const folder of folders) {
          st.folders++;
          try {
            const id = await this.scanFolder(lib, folder);
            if (id !== null) changed.push(id);
          } catch (e) {
            console.error(`Scan of ${join(lib.path, folder)} failed:`, e);
          }
          await breather();
        }
      }
      this.purgeGone();
    } catch (e) {
      st.error = (e as Error).message;
    } finally {
      st.running = false;
      st.finished_at = nowIso();
      st.changed = changed.length;
      if (changed.length) {
        this.touch();
        this.onChange?.(changed);
      }
    }
  }

  private purgeGone(): void {
    const before = new Date(Date.now() - KEEP_GONE_DAYS * 86_400_000).toISOString();
    this.db.prepare('DELETE FROM lib_chapters WHERE gone_at IS NOT NULL AND gone_at < ?').run(before);
    this.db.prepare('DELETE FROM lib_series WHERE gone_at IS NOT NULL AND gone_at < ?').run(before);
    this.db
      .prepare(
        'DELETE FROM libraries WHERE removed_at IS NOT NULL AND removed_at < ? AND id NOT IN (SELECT library_id FROM lib_series UNION SELECT library_id FROM books)',
      )
      .run(before);
  }

  /**
   * Reads one series folder when it changed. Returns the series id when something changed, else null.
   * The chapter files are read first, one at a time with a breather in between, so the server keeps
   * answering during a long first scan; only the database writes happen in one go.
   */
  async scanFolder(lib: LibraryRow, folder: string): Promise<number | null> {
    const dir = join(lib.path, folder);
    let listing;
    try {
      listing = await readdir(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    const found: Found[] = [];
    const sigParts: { name: string; size: number; mtime: number }[] = [];
    const loose: string[] = [];
    let cover: string | null = null;
    let hasSidecar = false;
    const sorted = listing.sort((a, b) => naturalCompare(a.name, b.name));
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && i % 64 === 0) await breather();
      const e = sorted[i];
      if (e.name.startsWith('.') || e.name.endsWith('.part')) continue;
      const p = join(dir, e.name);
      let st: Stats;
      try {
        st = await stat(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (SKIP_DIR.test(e.name)) continue;
        let imgs: string[];
        try {
          imgs = await imagesOfAsync(p);
        } catch {
          continue;
        }
        if (!imgs.length) continue;
        found.push({ file: e.name, kind: 'dir', size: imgs.length, mtime: Math.floor(st.mtimeMs) });
        sigParts.push({ name: `${e.name}/`, size: imgs.length, mtime: Math.floor(st.mtimeMs) });
      } else if (st.isFile()) {
        sigParts.push({ name: e.name, size: st.size, mtime: Math.floor(st.mtimeMs) });
        if (ARCHIVE_EXT.test(e.name)) found.push({ file: e.name, kind: 'zip', size: st.size, mtime: Math.floor(st.mtimeMs) });
        else if (e.name === SIDECAR) hasSidecar = true;
        else if (COVER.test(e.name)) cover ??= e.name;
        else if (IMAGE_EXT.test(e.name)) loose.push(e.name);
      }
    }
    if (!found.length && loose.length) {
      const newest = Math.max(...sigParts.filter((s) => loose.includes(s.name)).map((s) => s.mtime));
      found.push({ file: '.', kind: 'loose', size: loose.length, mtime: newest });
    }
    const signature = signatureOf(sigParts);
    let row = this.db.prepare('SELECT * FROM lib_series WHERE library_id = ? AND folder = ?').get(lib.id, folder) as SeriesRow | undefined;
    if (row && row.signature === signature && !row.gone_at) return null;
    if (!found.length && !hasSidecar && !cover) {
      // Not (or no longer) a series: other tools' folders, empty folders.
      if (row && !row.gone_at) {
        this.db.prepare('UPDATE lib_series SET gone_at = ?, signature = ? WHERE id = ?').run(nowIso(), signature, row.id);
        this.db.prepare('UPDATE lib_chapters SET gone_at = COALESCE(gone_at, ?) WHERE series_id = ?').run(nowIso(), row.id);
        return row.id;
      }
      return null;
    }
    let sidecar: Sidecar | null = null;
    if (hasSidecar) {
      try {
        sidecar = JSON.parse(await readFile(join(dir, SIDECAR), 'utf8')) as Sidecar;
        if (!sidecar || typeof sidecar !== 'object') sidecar = null;
      } catch {
        sidecar = null;
      }
    }
    const known = new Map(
      row
        ? (
            this.db.prepare('SELECT file, kind, size, mtime FROM lib_chapters WHERE series_id = ?').all(row.id) as Pick<
              ChapterRow,
              'file' | 'kind' | 'size' | 'mtime'
            >[]
          ).map((c) => [c.file, c])
        : [],
    );
    const read = new Map<string, ScannedPages | Error>();
    for (const f of found) {
      const c = known.get(f.file);
      if (c && c.size === f.size && c.mtime === f.mtime && c.kind === f.kind) continue;
      try {
        read.set(f.file, await scanPagesAsync(dir, f));
      } catch (e) {
        read.set(f.file, e as Error);
      }
      await breather();
    }
    const now = nowIso();
    return tx(this.db, () => {
      if (!row) {
        row = this.reviveSeries(lib.id, folder, sidecar);
      }
      if (!row) {
        const id = this.legacyId('series', sidecar?.scraper?.series_id) ?? this.nextId('series');
        this.db
          .prepare('INSERT INTO lib_series (id, library_id, folder, title, added_at) VALUES (?, ?, ?, ?, ?)')
          .run(id, lib.id, folder, cleanFolderTitle(folder), now);
        row = this.db.prepare('SELECT * FROM lib_series WHERE id = ?').get(id) as SeriesRow;
      }
      const seriesId = row.id;
      const byFile = new Map((this.db.prepare('SELECT * FROM lib_chapters WHERE series_id = ?').all(seriesId) as ChapterRow[]).map((c) => [c.file, c]));
      const sideChapters = new Map((sidecar?.chapters ?? []).filter((c) => c && typeof c.file === 'string').map((c) => [c.file!, c]));
      let firstComic: ComicInfo | null = json<ComicInfo>(row.comic);
      const seen = new Set<string>();
      for (const f of found) {
        seen.add(f.file);
        let c = byFile.get(f.file);
        let scanned: ScannedPages | null = null;
        if (!c || c.size !== f.size || c.mtime !== f.mtime || c.kind !== f.kind) {
          let got = read.get(f.file);
          if (!got) {
            try {
              got = scanPages(dir, f); // a revived series' chapter that changed: rare
            } catch (e) {
              got = e as Error;
            }
          }
          if (got instanceof Error) {
            console.error(`Can't read ${join(dir, f.file)}: ${got.message}`);
            continue;
          }
          scanned = got;
          if (!scanned.pages.length) continue;
        }
        const side = sideChapters.get(f.file);
        const comic = scanned ? scanned.comic : json<ComicInfo>(c!.comic);
        if (!firstComic && comic) firstComic = comic;
        const derived = deriveChapter(f.file, side, comic);
        if (!c) {
          // A file seen before under another name or folder (same pages): keep its id.
          const moved = this.db
            .prepare('SELECT * FROM lib_chapters WHERE fingerprint = ? AND (gone_at IS NOT NULL OR series_id = ?) ORDER BY gone_at DESC LIMIT 1')
            .get(scanned!.fingerprint, seriesId) as ChapterRow | undefined;
          if (moved && !seen.has(moved.file) && !(moved.series_id === seriesId && found.some((x) => x.file === moved.file))) {
            this.db.prepare('UPDATE lib_chapters SET series_id = ?, file = ?, gone_at = NULL WHERE id = ?').run(seriesId, f.file, moved.id);
            if (moved.series_id === seriesId) byFile.delete(moved.file);
            c = { ...moved, series_id: seriesId, file: f.file, gone_at: null };
          }
        }
        if (!c) {
          const id = this.legacyId('chapter', side?.scraper_chapter_id) ?? this.nextId('chapter');
          const added = new Date(Math.min(f.mtime || Date.now(), Date.now())).toISOString();
          this.db
            .prepare(
              `INSERT INTO lib_chapters (id, series_id, file, kind, size, mtime, number, title, volume, published_at, comic, pages, page_count, sized, fingerprint, added_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
            )
            .run(
              id,
              seriesId,
              f.file,
              f.kind,
              f.size,
              f.mtime,
              derived.number,
              derived.title,
              derived.volume,
              derived.published_at,
              comic ? JSON.stringify(comic) : null,
              JSON.stringify(scanned!.pages),
              scanned!.pages.length,
              scanned!.fingerprint,
              added,
            );
          continue;
        }
        if (scanned) {
          this.db
            .prepare(
              `UPDATE lib_chapters SET kind = ?, size = ?, mtime = ?, comic = ?, pages = ?, page_count = ?, sized = 0, fingerprint = ?, gone_at = NULL,
                 number = ?, title = ?, volume = ?, published_at = ? WHERE id = ?`,
            )
            .run(
              f.kind,
              f.size,
              f.mtime,
              comic ? JSON.stringify(comic) : null,
              JSON.stringify(scanned.pages),
              scanned.pages.length,
              scanned.fingerprint,
              derived.number,
              derived.title,
              derived.volume,
              derived.published_at,
              c.id,
            );
        } else {
          this.db
            .prepare('UPDATE lib_chapters SET gone_at = NULL, number = ?, title = ?, volume = ?, published_at = ? WHERE id = ?')
            .run(derived.number, derived.title, derived.volume, derived.published_at, c.id);
        }
      }
      for (const [file, c] of byFile) {
        if (!seen.has(file) && !c.gone_at) this.db.prepare('UPDATE lib_chapters SET gone_at = ? WHERE id = ?').run(now, c.id);
      }
      const title = (typeof sidecar?.title === 'string' && sidecar.title.trim()) || firstComic?.localized || firstComic?.series || cleanFolderTitle(folder);
      this.db
        .prepare('UPDATE lib_series SET title = ?, sidecar = ?, comic = ?, cover = ?, signature = ?, gone_at = NULL WHERE id = ?')
        .run(title, sidecar ? JSON.stringify(sidecar) : null, firstComic ? JSON.stringify(firstComic) : null, cover, signature, seriesId);
      this.rekey(seriesId, sidecar);
      return seriesId;
    });
  }

  /** A folder that was renamed: the gone series with the same ManhuaScraper id, or most of the same chapters. */
  private reviveSeries(libraryId: number, folder: string, sidecar: Sidecar | null): SeriesRow | undefined {
    const sid = intOrNull(sidecar?.scraper?.series_id);
    if (sid === null) return undefined;
    const gone = this.db.prepare('SELECT * FROM lib_series WHERE gone_at IS NOT NULL AND sidecar IS NOT NULL').all() as SeriesRow[];
    const hit = gone.find((g) => intOrNull(json<Sidecar>(g.sidecar)?.scraper?.series_id) === sid);
    if (!hit) return undefined;
    this.db.prepare('UPDATE lib_series SET library_id = ?, folder = ?, gone_at = NULL, signature = NULL WHERE id = ?').run(libraryId, folder, hit.id);
    return { ...hit, library_id: libraryId, folder, gone_at: null, signature: null };
  }

  /**
   * Safety net for an upgrade done in the other order (ManhuaReader 1.0.0 scanned before ManhuaScraper
   * wrote manhua.json): give a series and its chapters their old ids when nobody used the new ones yet.
   */
  private rekey(seriesId: number, sidecar: Sidecar | null): void {
    const want = intOrNull(sidecar?.scraper?.series_id);
    let id = seriesId;
    if (want !== null && want !== seriesId && seriesId > this.floor('series') && this.legacyId('series', want) !== null && !this.usedSeries(seriesId)) {
      this.db.exec('PRAGMA defer_foreign_keys = ON');
      this.db.prepare('UPDATE lib_series SET id = ? WHERE id = ?').run(want, seriesId);
      this.db.prepare('UPDATE lib_chapters SET series_id = ? WHERE series_id = ?').run(want, seriesId);
      this.db.prepare('UPDATE series_meta SET series_id = ? WHERE series_id = ?').run(want, seriesId);
      // everything else keyed on the series goes along, or the foreign keys fail the whole folder's scan (1.23.1)
      this.db.prepare('UPDATE series_people SET series_id = ? WHERE series_id = ?').run(want, seriesId);
      this.db.prepare("UPDATE discover_signals SET item_id = ? WHERE item = 'series' AND item_id = ?").run(want, seriesId);
      id = want;
    }
    for (const c of sidecar?.chapters ?? []) {
      const old = intOrNull(c?.scraper_chapter_id);
      if (old === null || typeof c.file !== 'string') continue;
      const row = this.db.prepare('SELECT id FROM lib_chapters WHERE series_id = ? AND file = ?').get(id, c.file) as { id: number } | undefined;
      if (!row || row.id === old || row.id <= this.floor('chapter') || this.legacyId('chapter', old) === null) continue;
      if (this.db.prepare('SELECT 1 FROM progress WHERE chapter_id = ?').get(row.id)) continue;
      this.db.prepare('UPDATE lib_chapters SET id = ? WHERE id = ?').run(old, row.id);
    }
  }

  private usedSeries(id: number): boolean {
    return ['progress', 'shelf', 'ratings', 'tracker_entries'].some((t) => !!this.db.prepare(`SELECT 1 FROM ${t} WHERE series_id = ? LIMIT 1`).get(id));
  }

  // ------------------------------------------------------------------ reading the library

  /**
   * Something changed: lists are built again on next use. The old ones are let go of here, before that: with
   * half a million chapters, the old list and the new one side by side do not fit in the server's memory (1.51.1).
   */
  touch(): void {
    this.generation++;
    this.base = null;
    this.cache = null;
  }

  /** Goes up when a scan or an edit changed the folders' side. */
  version(): number {
    return this.generation;
  }

  /** The slow half: every chapter read and sorted (seconds for a big library on a NAS). Only after a scan or an edit. */
  private readBase() {
    if (this.base?.generation === this.generation) return this.base;
    type SeriesChapters = {
      chapters: Chapter[];
      updated_at: string | null;
      released_at: string | null;
      first_released: string | null;
      released_chapter: string | null;
      arrived_chapter: string | null;
    };
    const bySeries = new Map<number, SeriesChapters>();
    const chapterSeries = new Map<number, number>();
    // Uses the UNIQUE(series_id, file) index so chapters stream grouped by series without allocating
    // library-wide temporary Maps for file names and arrival timestamps.
    const chapIter = this.db
      .prepare('SELECT id, series_id, file, number, title, volume, published_at, page_count, added_at FROM lib_chapters WHERE gone_at IS NULL ORDER BY series_id')
      .iterate() as Iterable<Pick<ChapterRow, 'id' | 'series_id' | 'file' | 'number' | 'title' | 'volume' | 'published_at' | 'page_count' | 'added_at'>>;
    const byHand = new Map((this.db.prepare('SELECT chapter_id, side FROM chapter_side').all() as { chapter_id: number; side: number }[]).map((r) => [r.chapter_id, !!r.side]));
    // folders an admin said are one title (doubles.ts): the chapters of both under the one they went into
    const live = new Set((this.db.prepare('SELECT id FROM lib_series WHERE gone_at IS NULL').all() as { id: number }[]).map((r) => r.id));
    const mergedInto = new Map(
      (this.db.prepare('SELECT series_id, into_id FROM series_merge ORDER BY series_id').all() as { series_id: number; into_id: number }[])
        .filter((r) => live.has(r.into_id))
        .map((r) => [r.series_id, r.into_id]),
    );
    const together = new Set([...mergedInto.keys(), ...mergedInto.values()]);
    /** A chapter that is in both folders → the one that shows. */
    const twins = new Map<number, number>();
    type Found = { chapter: Chapter; file: string; added_at: string; key: string };
    const held = new Map<number, Found[]>();
    let curSid: number | null = null;
    let curRows: Found[] = [];
    const put = (sid: number, rows: Found[]) => {
      placeSideStories(
        rows.map((x) => x.chapter),
        byHand,
      );
      rows.sort((a, b) => a.chapter.number - b.chapter.number || naturalCompare(a.file, b.file));
      let newest: string | null = null;
      let released: string | null = null;
      let first: string | null = null;
      for (const { chapter, added_at } of rows) {
        const out = chapter.published_at;
        if (!newest || added_at > newest) newest = added_at;
        if (out && laterDate(out, released ?? undefined)) released = out;
        if (out && (!first || out < first)) first = out;
      }
      const last = (is: (x: Found) => boolean) => {
        for (let i = rows.length - 1; i >= 0; i--) if (is(rows[i])) return rows[i].chapter.label;
        return null;
      };
      bySeries.set(sid, {
        chapters: rows.map((x) => x.chapter),
        updated_at: newest,
        released_at: released,
        first_released: first,
        released_chapter: released ? last((x) => x.chapter.published_at === released) : null,
        arrived_chapter: newest ? last((x) => x.added_at === newest) : null,
      });
    };
    const flushSeries = () => {
      if (curSid === null) return;
      if (together.has(curSid)) held.set(curSid, curRows);
      else put(curSid, curRows);
      curRows = [];
    };
    for (const c of chapIter) {
      if (c.series_id !== curSid) {
        flushSeries();
        curSid = c.series_id;
      }
      const chapter: Chapter = {
        id: c.id,
        number: c.number ?? 0,
        title: c.title,
        volume: c.volume,
        label: c.number !== null ? `Chapter ${formatNumber(c.number)}` : c.file.replace(/\.[a-z0-9]+$/i, ''),
        pages: c.page_count,
        published_at: c.published_at,
      };
      curRows.push({ chapter, file: c.file, added_at: c.added_at, key: Library.chapterKey(c) });
      chapterSeries.set(c.id, mergedInto.get(c.series_id) ?? c.series_id);
    }
    flushSeries();
    for (const into of new Set(mergedInto.values())) {
      const rows = held.get(into) ?? [];
      const have = new Map(rows.map((x) => [x.key, x.chapter.id]));
      for (const [from, to] of mergedInto) {
        if (to !== into) continue;
        const more = (held.get(from) ?? []).filter((x) => {
          const twin = have.get(x.key);
          if (twin !== undefined) twins.set(x.chapter.id, twin);
          return twin === undefined;
        });
        for (const x of more) have.set(x.key, x.chapter.id);
        rows.push(...more);
      }
      put(into, rows);
    }
    const scraperIds = new Map<number, number>();
    const series: BaseSeries[] = [];
    const merged: MergedFolder[] = [];
    const seriesIter = this.db
      .prepare('SELECT id, title, sidecar, comic, added_at FROM lib_series WHERE gone_at IS NULL')
      .iterate() as Iterable<Pick<SeriesRow, 'id' | 'title' | 'sidecar' | 'comic' | 'added_at'>>;
    for (const row of seriesIter) {
      const ch = bySeries.get(row.id);
      const side = compactSidecar(json<Sidecar>(row.sidecar));
      if (side?.scraper_series_id !== null && side?.scraper_series_id !== undefined) scraperIds.set(side.scraper_series_id, mergedInto.get(row.id) ?? row.id);
      if (mergedInto.has(row.id)) {
        merged.push({ id: row.id, into: mergedInto.get(row.id)!, side, comic: compactComic(json<ComicInfo>(row.comic)) });
        continue;
      }
      series.push({
        id: row.id,
        title: row.title,
        added_at: row.added_at,
        side,
        comic: compactComic(json<ComicInfo>(row.comic)),
        chapters: ch?.chapters ?? [],
        updated_at: ch?.updated_at ?? null,
        released_at: ch?.released_at ?? null,
        first_released: ch?.first_released ?? null,
        released_chapter: ch?.released_chapter ?? null,
        arrived_chapter: ch?.arrived_chapter ?? null,
      });
    }
    series.sort((a, b) => compareTitles(a.title, b.title));
    this.base = { generation: this.generation, series, chapterSeries, scraperIds, mergedInto, twins, merged };
    return this.base;
  }

  private static chapterKey(c: { number: number | null; file: string }): string {
    return c.number === null ? c.file.replace(/\.[a-z0-9]+$/i, '').toLowerCase() : `#${c.number}`;
  }

  private isFolderAdult(id: number, side: SidecarLite | null, comic: ComicLite | null): boolean {
    const facts = this.meta?.facts(id) ?? null;
    return facts?.adult_override ?? (!!side?.adult || !!facts?.adult || !!comic?.adult || (comic?.genres ?? []).some(adultGenre));
  }

  /**
   * Resolves a chapter in a merged-in folder (`row.series_id` merged into live `intoId`) to the
   * chapter that shows (either its twin in `intoId`/an earlier merged folder, or itself).
   * Mirrors `readBase()`'s twin deduplication without reading any other series.
   */
  private resolveMergedTwin(
    row: { id: number; series_id: number; file: string; number: number | null; page_count: number },
    intoId: number,
  ): { id: number; page_count: number } {
    type ChapBrief = { id: number; file: string; number: number | null; page_count: number };
    const chapsOf = this.db.prepare('SELECT id, file, number, page_count FROM lib_chapters WHERE series_id = ? AND gone_at IS NULL ORDER BY file');
    const have = new Map<string, { id: number; page_count: number }>();
    for (const c of chapsOf.all(intoId) as ChapBrief[]) {
      have.set(Library.chapterKey(c), { id: c.id, page_count: c.page_count });
    }
    const sources = this.db
      .prepare('SELECT series_id FROM series_merge WHERE into_id = ? AND series_id < ? ORDER BY series_id')
      .all(intoId, row.series_id) as { series_id: number }[];
    for (const { series_id } of sources) {
      const more: { key: string; id: number; page_count: number }[] = [];
      for (const c of chapsOf.all(series_id) as ChapBrief[]) {
        const key = Library.chapterKey(c);
        if (!have.has(key)) more.push({ key, id: c.id, page_count: c.page_count });
      }
      for (const c of more) have.set(c.key, { id: c.id, page_count: c.page_count });
    }
    return have.get(Library.chapterKey(row)) ?? { id: row.id, page_count: row.page_count };
  }

  /** The quick half: the looked up details over what the folders say. Runs again each time a look-up is stored. */
  private build() {
    const key = `${this.generation}:${this.meta?.version() ?? 0}`;
    if (this.cache?.key === key) return this.cache;
    const base = this.readBase();
    // what an 18+ folder went into is 18+ too, unless an admin says otherwise
    const adultInside = new Set(base.merged.filter((m) => this.isFolderAdult(m.id, m.side, m.comic)).map((m) => m.into));
    const series: Series[] = base.series.map(({ side, comic, first_released, ...b }) => {
      const facts = this.meta?.facts(b.id) ?? null;
      const adult = this.isFolderAdult(b.id, side, comic) || (adultInside.has(b.id) && (facts?.adult_override ?? null) === null);
      const status = facts?.status ?? side?.status ?? 'unknown';
      const year = facts?.year ?? side?.year ?? comic?.year ?? null;
      const dated = !datesAreUploads(status, year, first_released);
      return {
        id: b.id,
        title: b.title,
        cover: `/api/series/${b.id}/cover`,
        poster: facts?.poster ?? null,
        type: facts?.type ?? side?.type ?? null,
        status,
        year,
        genres: facts?.genres?.length ? facts.genres : (comic?.genres ?? []),
        adult,
        latest_chapter: facts?.latest_chapter ?? side?.latest_chapter ?? null,
        added_at: b.added_at,
        updated_at: b.updated_at,
        released_at: dated ? b.released_at : null,
        released_chapter: dated ? b.released_chapter : null,
        arrived_chapter: b.arrived_chapter,
        chapter_list: b.chapters,
      };
    });
    const siteIds = new Map<string, number>();
    const seriesIds: SeriesIds[] = series.map((s, i) => {
      const side = base.series[i].side;
      const facts = this.meta?.facts(s.id) ?? null;
      const fromSide = side?.parsedIds ?? BLANK_IDS;
      const ids = facts?.ids ?? BLANK_IDS;
      const alt = new Set<string>([...(facts?.alt_titles ?? []), ...(side?.alt_titles ?? [])]);
      alt.delete(s.title);
      const merged = {
        anilist: ids.anilist ?? fromSide.anilist,
        mal: ids.mal ?? fromSide.mal,
        mangadex: ids.mangadex ?? fromSide.mangadex,
        mangaupdates: ids.mangaupdates ?? fromSide.mangaupdates,
      };
      if (merged.mangaupdates) siteIds.set(`mangaupdates:${String(merged.mangaupdates).toLowerCase()}`, s.id);
      if (merged.mangadex) siteIds.set(`mangadex:${String(merged.mangadex).toLowerCase()}`, s.id);
      return { id: s.id, title: s.title, alt_titles: [...alt], adult: s.adult, ids: merged };
    });
    // (the ids of a folder that went into another one lead there)
    for (const { id: sid, side } of [...base.series, ...base.merged.map((m) => ({ id: m.into, side: m.side }))]) {
      if (!side) continue;
      for (const [site, id] of Object.entries(side.ids)) {
        const k = `${site}:${String(id).toLowerCase()}`;
        if (!siteIds.has(k)) siteIds.set(k, sid);
      }
    }
    this.cache = {
      key,
      series,
      byId: new Map(series.map((s) => [s.id, s])),
      chapterSeries: base.chapterSeries,
      scraperIds: base.scraperIds,
      siteIds,
      seriesIds,
    };
    return this.cache;
  }

  /** Every series (also those without chapters), A to Z, each with its chapters, oldest first. */
  allSeries(): Series[] {
    return this.build().series;
  }

  /** Every visible series' id straight from SQLite without rebuilding the full chapter cache (1.52.2). */
  allSeriesIds(): number[] {
    return (
      this.db
        .prepare(
          `SELECT s.id FROM lib_series s
           WHERE s.gone_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM series_merge m
               JOIN lib_series t ON t.id = m.into_id AND t.gone_at IS NULL
               WHERE m.series_id = s.id
             )
           ORDER BY s.id`,
        )
        .all() as { id: number }[]
    ).map((r) => r.id);
  }

  seriesById(id: number): Series | null {
    return this.build().byId.get(id) ?? null;
  }

  /** Series that went into another one (doubles.ts) → that one. */
  mergedInto(): ReadonlyMap<number, number> {
    return this.readBase().mergedInto;
  }

  /** The chapter that shows for this one: itself, or its twin where two folders were merged. */
  shownChapter(chapterId: number): number {
    if (this.base?.generation === this.generation) return this.base.twins.get(chapterId) ?? chapterId;
    const row = this.db
      .prepare(
        `SELECT c.id, c.series_id, c.file, c.number, c.page_count, m.into_id
         FROM lib_chapters c
         JOIN series_merge m ON m.series_id = c.series_id
         JOIN lib_series target ON target.id = m.into_id AND target.gone_at IS NULL
         WHERE c.id = ? AND c.gone_at IS NULL`,
      )
      .get(chapterId) as { id: number; series_id: number; file: string; number: number | null; page_count: number; into_id: number } | undefined;
    if (!row) return chapterId;
    return this.resolveMergedTwin(row, row.into_id).id;
  }

  /**
   * Fast per-chapter access check (shown chapter id, effective series id, 18+ flag, page count)
   * without rebuilding the full library index after `touch()` (1.52.1).
   */
  chapterAccess(chapterId: number): ChapterAccess | null {
    const key = `${this.generation}:${this.meta?.version() ?? 0}`;
    if (this.cache?.key === key && this.base?.generation === this.generation) {
      const shownId = this.base.twins.get(chapterId) ?? chapterId;
      const sid = this.cache.chapterSeries.get(shownId);
      if (sid === undefined) return null;
      const s = this.cache.byId.get(sid);
      if (!s) return null;
      const ch = s.chapter_list.find((c) => c.id === shownId);
      if (!ch) return null;
      return { id: shownId, series_id: s.id, adult: s.adult, pages: ch.pages };
    }
    const row = this.db
      .prepare(
        `SELECT c.id, c.series_id, c.file, c.number, c.page_count, s.sidecar, s.comic
         FROM lib_chapters c
         JOIN lib_series s ON s.id = c.series_id
         WHERE c.id = ? AND c.gone_at IS NULL AND s.gone_at IS NULL`,
      )
      .get(chapterId) as
      | { id: number; series_id: number; file: string; number: number | null; page_count: number; sidecar: string | null; comic: string | null }
      | undefined;
    if (!row) return null;

    const into = this.db
      .prepare(
        `SELECT s.id, s.sidecar, s.comic
         FROM series_merge m
         JOIN lib_series s ON s.id = m.into_id AND s.gone_at IS NULL
         WHERE m.series_id = ?`,
      )
      .get(row.series_id) as { id: number; sidecar: string | null; comic: string | null } | undefined;

    const target = into ?? { id: row.series_id, sidecar: row.sidecar, comic: row.comic };
    const shown = into ? this.resolveMergedTwin(row, into.id) : { id: row.id, page_count: row.page_count };

    const targetFacts = this.meta?.facts(target.id) ?? null;
    let adult = this.isFolderAdult(target.id, compactSidecar(json<Sidecar>(target.sidecar)), compactComic(json<ComicInfo>(target.comic)));
    if (!adult && (targetFacts?.adult_override ?? null) === null) {
      const mergedIn = this.db
        .prepare(
          `SELECT s.id, s.sidecar, s.comic
           FROM series_merge m
           JOIN lib_series s ON s.id = m.series_id AND s.gone_at IS NULL
           WHERE m.into_id = ?`,
        )
        .all(target.id) as { id: number; sidecar: string | null; comic: string | null }[];
      for (const m of mergedIn) {
        if (this.isFolderAdult(m.id, compactSidecar(json<Sidecar>(m.sidecar)), compactComic(json<ComicInfo>(m.comic)))) {
          adult = true;
          break;
        }
      }
    }
    return { id: shown.id, series_id: target.id, adult, pages: shown.page_count };
  }

  /** Every chapter that is behind another one since its folder was merged → that one. */
  twins(): ReadonlyMap<number, number> {
    return this.readBase().twins;
  }

  /** Two folders became one series, or came apart again. */
  mergesChanged(): void {
    this.touch();
  }

  /** The folders behind these series: themselves, and what went into them. */
  private withMerged(ids: number[]): number[] {
    const into = this.readBase().mergedInto;
    if (!into.size) return ids;
    const want = new Set(ids);
    return [...ids, ...[...into].filter(([, to]) => want.has(to)).map(([from]) => from)];
  }

  seriesOfChapter(chapterId: number): Series | null {
    const c = this.build();
    const sid = c.chapterSeries.get(chapterId);
    return sid === undefined ? null : (c.byId.get(sid) ?? null);
  }

  /** The folder, manhua.json and ComicInfo.xml of a series (for metadata and admin pages). */
  seriesFiles(id: number): { folder: string; path: string; sidecar: Sidecar | null; comic: ComicInfo | null; cover: string | null } | null {
    const r = this.db
      .prepare('SELECT s.folder, s.sidecar, s.comic, s.cover, l.path FROM lib_series s JOIN libraries l ON l.id = s.library_id WHERE s.id = ?')
      .get(id) as { folder: string; sidecar: string | null; comic: string | null; cover: string | null; path: string } | undefined;
    if (!r) return null;
    return { folder: r.folder, path: join(r.path, r.folder), sidecar: json<Sidecar>(r.sidecar), comic: json<ComicInfo>(r.comic), cover: r.cover };
  }

  /** Ids on the list sites, from metadata, else from manhua.json. */
  seriesIds(): SeriesIds[] {
    return this.build().seriesIds;
  }

  /** ManhuaScraper's series id → this library's series id (cached per library generation). */
  scraperIds(): ReadonlyMap<number, number> {
    return this.build().scraperIds;
  }

  /** "<site>:<id>" (metadata sites and manhua.json ids) → this library's series id (cached per library generation). */
  siteIds(): ReadonlyMap<string, number> {
    return this.build().siteIds;
  }

  /** Chapters added most recently, newest first. */
  updates(limit: number, ofSeries?: number[]): Update[] {
    const seriesIds = ofSeries && this.withMerged(ofSeries);
    const where = seriesIds ? `AND c.series_id IN (${seriesIds.map(() => '?').join(',') || 'NULL'})` : '';
    const rows = this.db
      .prepare(
        `SELECT c.id, c.series_id, c.added_at FROM lib_chapters c JOIN lib_series s ON s.id = c.series_id
         WHERE c.gone_at IS NULL AND s.gone_at IS NULL ${where} ORDER BY c.added_at DESC, c.id DESC LIMIT ?`,
      )
      .all(...(seriesIds ?? []), limit) as { id: number; series_id: number; added_at: string }[];
    const out: Update[] = [];
    for (const r of rows) {
      const s = this.seriesOfChapter(r.id);
      const c = s?.chapter_list.find((x) => x.id === r.id);
      if (!s || !c) continue;
      out.push({ ...c, series_id: s.id, series_title: s.title, adult: s.adult, cover: s.cover, poster: s.poster, downloaded_at: r.added_at });
    }
    return out;
  }

  /**
   * The newest chapter of each series, the series whose chapters arrived last first. A series that got
   * fifty chapters at once is one entry, so a big download doesn't crowd out the rest.
   */
  latestPerSeries(limit: number, ofSeries?: number[]): Update[] {
    const seriesIds = ofSeries && this.withMerged(ofSeries);
    const into = this.mergedInto();
    const seen = new Set<number>();
    const where = seriesIds ? `AND c.series_id IN (${seriesIds.map(() => '?').join(',') || 'NULL'})` : '';
    const rows = this.db
      .prepare(
        `SELECT c.series_id, MAX(c.added_at) AS at FROM lib_chapters c JOIN lib_series s ON s.id = c.series_id
         WHERE c.gone_at IS NULL AND s.gone_at IS NULL ${where} GROUP BY c.series_id ORDER BY at DESC, c.series_id DESC LIMIT ?`,
      )
      .all(...(seriesIds ?? []), limit) as { series_id: number; at: string }[];
    const out: Update[] = [];
    for (const r of rows) {
      const s = this.seriesById(into.get(r.series_id) ?? r.series_id);
      if (s && seen.has(s.id)) continue;
      const ids = new Set(
        (
          this.db.prepare('SELECT id FROM lib_chapters WHERE series_id = ? AND added_at = ? AND gone_at IS NULL').all(r.series_id, r.at) as { id: number }[]
        ).map((x) => x.id),
      );
      // the highest numbered of the chapters that came last
      const c = s ? [...s.chapter_list].reverse().find((x) => ids.has(x.id)) : undefined;
      if (!s || !c) continue;
      seen.add(s.id);
      out.push({ ...c, series_id: s.id, series_title: s.title, adult: s.adult, cover: s.cover, poster: s.poster, downloaded_at: r.at });
    }
    return out;
  }

  /**
   * What arrived, day by day (in the reader's time zone, `tz` minutes east of UTC), one entry per series a
   * day however many chapters it got: the `days` days with chapters before `before` (YYYY-MM-DD), newest
   * first. `more` says whether there are older days.
   *
   * Uses UTC ISO bounds on `lib_chapters.added_at` so SQLite seeks `lib_chapters_added` directly instead of
   * scanning every chapter with `date(c.added_at, ...)`.
   */
  releases(before: string, days: number, tz: number, ofSeries?: number[]): { days: ReleaseDay[]; more: boolean } {
    const seriesIds = ofSeries && this.withMerged(ofSeries);
    const into = this.mergedInto();
    if (seriesIds && !seriesIds.length) return { days: [], more: false };
    const utcStartOfDay = (day: string): string => {
      const [y, m, d] = day.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d) - tz * 60_000).toISOString();
    };
    const localDay = (iso: string): string | null => {
      const ms = Date.parse(iso);
      return Number.isNaN(ms) ? null : new Date(ms + tz * 60_000).toISOString().slice(0, 10);
    };
    const where = seriesIds ? `AND c.series_id IN (${seriesIds.map(() => '?').join(',')})` : '';
    const live = 'c.gone_at IS NULL AND s.gone_at IS NULL';
    const beforeUtc = utcStartOfDay(before);
    const prevStmt = this.db.prepare(
      `SELECT c.added_at FROM lib_chapters c JOIN lib_series s ON s.id = c.series_id
       WHERE ${live} ${where} AND c.added_at < ? ORDER BY c.added_at DESC LIMIT 1`,
    );
    const picked: string[] = [];
    let cursorUtc = beforeUtc;
    for (let i = 0; i < days; i++) {
      const hit = prevStmt.get(...(seriesIds ?? []), cursorUtc) as { added_at: string } | undefined;
      if (!hit) break;
      const day = localDay(hit.added_at);
      if (!day) break;
      const nextUtc = utcStartOfDay(day);
      if (nextUtc >= cursorUtc) break;
      picked.push(day);
      cursorUtc = nextUtc;
    }
    if (!picked.length) return { days: [], more: false };
    const oldestUtc = cursorUtc;
    const rows = this.db
      .prepare(
        `SELECT c.id, c.series_id, c.added_at FROM lib_chapters c JOIN lib_series s ON s.id = c.series_id
         WHERE ${live} ${where} AND c.added_at >= ? AND c.added_at < ?`,
      )
      .all(...(seriesIds ?? []), oldestUtc, beforeUtc) as { id: number; series_id: number; added_at: string }[];
    const byDay = new Map<string, Map<number, { ids: Set<number>; at: string }>>();
    for (const r of rows) {
      const d = localDay(r.added_at);
      if (!d) continue;
      const day = byDay.get(d) ?? new Map();
      byDay.set(d, day);
      const sid = into.get(r.series_id) ?? r.series_id;
      const g = day.get(sid) ?? { ids: new Set<number>(), at: r.added_at };
      g.ids.add(r.id);
      if (r.added_at > g.at) g.at = r.added_at;
      day.set(sid, g);
    }
    const out: ReleaseDay[] = [];
    for (const day of picked) {
      const items: ReleaseGroup[] = [];
      for (const [seriesId, g] of byDay.get(day) ?? []) {
        const s = this.seriesById(seriesId);
        if (!s) continue;
        const chapters = s.chapter_list.filter((c) => g.ids.has(c.id));
        if (!chapters.length) continue;
        items.push({ series: s, chapters, at: g.at });
      }
      items.sort((a, b) => b.at.localeCompare(a.at) || a.series.title.localeCompare(b.series.title));
      out.push({ day, items });
    }
    const more = !!prevStmt.get(...(seriesIds ?? []), oldestUtc);
    return { days: out, more };
  }

  private chapterRow(id: number): (ChapterRow & { dir: string }) | null {
    const r = this.db
      .prepare(
        `SELECT c.*, l.path AS lib_path, s.folder AS folder FROM lib_chapters c JOIN lib_series s ON s.id = c.series_id
         JOIN libraries l ON l.id = s.library_id WHERE c.id = ? AND c.gone_at IS NULL AND s.gone_at IS NULL`,
      )
      .get(id) as (ChapterRow & { lib_path: string; folder: string }) | undefined;
    return r ? { ...r, dir: join(r.lib_path, r.folder) } : null;
  }

  /** An admin's word on whether a chapter is a side story; null: as its title and number say (1.47.0). */
  setSide(chapterId: number, side: boolean | null): void {
    if (side === null) this.db.prepare('DELETE FROM chapter_side WHERE chapter_id = ?').run(chapterId);
    else this.db.prepare('INSERT INTO chapter_side (chapter_id, side) VALUES (?, ?) ON CONFLICT(chapter_id) DO UPDATE SET side = excluded.side').run(chapterId, side ? 1 : 0);
    this.touch();
  }

  /** A chapter with its pages (their sizes are read now if they never were) and its neighbours. */
  chapter(asked: number): ChapterDetail | null {
    const id = this.shownChapter(asked);
    const row = this.chapterRow(id);
    const series = this.seriesOfChapter(id);
    if (!row || !series) return null;
    let pages = JSON.parse(row.pages) as [string, number | null, number | null][];
    if (!row.sized) {
      const measured = this.measure(row, pages);
      pages = measured.pages;
      if (measured.ok) {
        this.db.prepare('UPDATE lib_chapters SET pages = ?, sized = 1 WHERE id = ?').run(JSON.stringify(pages), id);
      }
    }
    const version = Library.versionOf(row);
    const list = series.chapter_list;
    const i = list.findIndex((c) => c.id === id);
    const c = list[i];
    return {
      ...c,
      series_id: series.id,
      series_title: series.title,
      series_type: series.type,
      adult: series.adult,
      version,
      page_list: pages.map(([, w, h], index) => ({ index, width: w, height: h, url: `/api/chapters/${id}/pages/${index}?v=${version}` })),
      prev: i > 0 ? list[i - 1] : null,
      next: i >= 0 && i < list.length - 1 ? list[i + 1] : null,
    };
  }

  private measure(
    row: ChapterRow & { dir: string },
    pages: [string, number | null, number | null][],
  ): { pages: [string, number | null, number | null][]; ok: boolean } {
    if (!pages.length) return { pages, ok: true };
    try {
      let measured: [string, number | null, number | null][];
      if (row.kind === 'zip') {
        measured = withZip(join(row.dir, row.file), (fd, entries) => {
          const byName = new Map(entries.map((e) => [e.name, e]));
          return pages.map(([name]) => {
            const e = byName.get(name);
            if (!e) return [name, null, null];
            let size = imageSize(readEntry(fd, e, 65_536));
            if (!size && e.size > 65_536) size = imageSize(readEntry(fd, e));
            return [name, size?.width ?? null, size?.height ?? null];
          });
        });
      } else {
        const base = row.kind === 'dir' ? join(row.dir, row.file) : row.dir;
        measured = pages.map(([name]) => {
          const fullPath = join(base, name);
          const head = readHead(fullPath);
          let size = imageSize(head);
          if (!size && statSync(fullPath).size > head.length) size = imageSize(readFileSync(fullPath));
          return [name, size?.width ?? null, size?.height ?? null];
        });
      }
      return { pages: measured, ok: measured.some(([, w, h]) => w !== null && h !== null) };
    } catch {
      return { pages, ok: false };
    }
  }

  /** What changes when a chapter's file does: the `?v=` of its page addresses. */
  private static versionOf(row: Pick<ChapterRow, 'size' | 'mtime' | 'fingerprint'>): string {
    return createHash('sha1').update(`${row.size}:${row.mtime}:${row.fingerprint}`).digest('hex').slice(0, 12);
  }

  /** The chapter's version (see chapter()), without reading its pages; null: no such chapter. */
  chapterVersion(id: number): string | null {
    const row = this.chapterRow(id);
    return row ? Library.versionOf(row) : null;
  }

  /** Version and parsed `[name, width, height]` tuples for a chapter in one DB read. */
  chapterPages(id: number): { version: string; pages: [string, number | null, number | null][] } | null {
    const row = this.chapterRow(id);
    if (!row) return null;
    return { version: Library.versionOf(row), pages: JSON.parse(row.pages) as [string, number | null, number | null][] };
  }

  /** One page's bytes and its file name (for the content type). */
  /** A page's file name (its type), without reading it; null when there is no such page. */
  pageName(id: number, index: number): string | null {
    const row = this.chapterRow(id);
    if (!row) return null;
    return (JSON.parse(row.pages) as [string][])[index]?.[0] ?? null;
  }

  /**
   * The first chapter of a series (for fallback covers when the folder has no cover image),
   * querying only this series' chapters from SQLite when the full cache is cold (1.52.2).
   */
  private firstChapterId(seriesId: number): number | null {
    const key = `${this.generation}:${this.meta?.version() ?? 0}`;
    if (this.cache?.key === key) return this.cache.byId.get(seriesId)?.chapter_list[0]?.id ?? null;
    if (this.base?.generation === this.generation) return this.base.series.find((x) => x.id === seriesId)?.chapters[0]?.id ?? null;
    const liveSelf = this.db.prepare('SELECT 1 FROM lib_series WHERE id = ? AND gone_at IS NULL').get(seriesId);
    if (!liveSelf) return null;
    const mergedAway = this.db
      .prepare(
        `SELECT 1 FROM series_merge m
         JOIN lib_series t ON t.id = m.into_id AND t.gone_at IS NULL
         WHERE m.series_id = ?`,
      )
      .get(seriesId);
    if (mergedAway) return null;
    const mergedFrom = (
      this.db
        .prepare(
          `SELECT m.series_id FROM series_merge m
           JOIN lib_series s ON s.id = m.series_id AND s.gone_at IS NULL
           WHERE m.into_id = ? ORDER BY m.series_id`,
        )
        .all(seriesId) as { series_id: number }[]
    ).map((r) => r.series_id);
    type Row = { id: number; series_id: number; file: string; number: number | null; title: string | null; published_at: string | null; side: number | null };
    const ids = [seriesId, ...mergedFrom];
    const chapsStmt = this.db.prepare(
      `SELECT c.id, c.series_id, c.file, c.number, c.title, c.published_at, cs.side
       FROM lib_chapters c
       LEFT JOIN chapter_side cs ON cs.chapter_id = c.id
       WHERE c.series_id = ? AND c.gone_at IS NULL`,
    );
    const rows: { id: number; number: number; title: string | null; label: string; published_at: string | null; file: string; aside?: boolean }[] = [];
    const byHand = new Map<number, boolean>();
    const have = new Set<string>();
    for (const sid of ids) {
      const batch: { key: string; item: (typeof rows)[number] }[] = [];
      for (const c of chapsStmt.all(sid) as Row[]) {
        const ck = Library.chapterKey(c);
        if (sid !== seriesId && have.has(ck)) continue;
        if (c.side !== null) byHand.set(c.id, !!c.side);
        batch.push({
          key: ck,
          item: {
            id: c.id,
            number: c.number ?? 0,
            title: c.title,
            label: c.number !== null ? `Chapter ${formatNumber(c.number)}` : c.file.replace(/\.[a-z0-9]+$/i, ''),
            published_at: c.published_at,
            file: c.file,
          },
        });
      }
      for (const b of batch) {
        have.add(b.key);
        rows.push(b.item);
      }
    }
    if (!rows.length) return null;
    placeSideStories(rows, byHand);
    rows.sort((a, b) => a.number - b.number || naturalCompare(a.file, b.file));
    return rows[0].id;
  }

  /**
   * What names the cover without reading it (1.25.0): its file, or the first chapter's first page and that
   * chapter's file stamp. `key` changes when the cover does.
   */
  coverStamp(seriesId: number): { key: string; name: string } | null {
    const f = this.seriesFiles(seriesId);
    if (!f) return null;
    if (f.cover) {
      try {
        const st = statSync(join(f.path, f.cover));
        return { key: `cover:${join(f.path, f.cover)}:${st.size}:${Math.floor(st.mtimeMs)}`, name: f.cover };
      } catch {
        return null;
      }
    }
    const first = this.firstChapterId(seriesId);
    const row = first !== null ? this.chapterRow(first) : null;
    const name = row ? (JSON.parse(row.pages) as [string][])[0]?.[0] : undefined;
    return row && name ? { key: `cover:p${row.id}:${row.size}:${row.mtime}:${row.fingerprint}:${name}`, name } : null;
  }

  /** Async coverStamp(): stats folder cover via fs/promises or queries first chapter without rebuilding readBase() (1.52.2). */
  async coverStampAsync(seriesId: number): Promise<{ key: string; name: string } | null> {
    const f = this.seriesFiles(seriesId);
    if (!f) return null;
    if (f.cover) {
      try {
        const st = await stat(join(f.path, f.cover));
        return { key: `cover:${join(f.path, f.cover)}:${st.size}:${Math.floor(st.mtimeMs)}`, name: f.cover };
      } catch {
        return null;
      }
    }
    const first = this.firstChapterId(seriesId);
    const row = first !== null ? this.chapterRow(first) : null;
    const name = row ? (JSON.parse(row.pages) as [string][])[0]?.[0] : undefined;
    return row && name ? { key: `cover:p${row.id}:${row.size}:${row.mtime}:${row.fingerprint}:${name}`, name } : null;
  }

  /** How many pages a chapter has (0: no such chapter). */
  pageCount(id: number): number {
    const row = this.chapterRow(id);
    return row ? (JSON.parse(row.pages) as unknown[]).length : 0;
  }

  page(id: number, index: number): { name: string; data: Buffer } | null {
    const row = this.chapterRow(id);
    if (!row) return null;
    const pages = JSON.parse(row.pages) as [string][];
    const name = pages[index]?.[0];
    if (!name) return null;
    if (row.kind === 'zip') {
      return withZip(join(row.dir, row.file), (fd, entries) => {
        const e = entries.find((x) => x.name === name);
        return e ? { name, data: readEntry(fd, e) } : null;
      });
    }
    const base = row.kind === 'dir' ? join(row.dir, row.file) : row.dir;
    return { name, data: readFileSync(join(base, name)) };
  }

  /** page(), read without holding the server up: what the reader's page requests use (1.34.0). */
  async pageAsync(id: number, index: number): Promise<{ name: string; data: Buffer } | null> {
    const row = this.chapterRow(id);
    if (!row) return null;
    const name = (JSON.parse(row.pages) as [string][])[index]?.[0];
    if (!name) return null;
    if (row.kind === 'zip') {
      return await withZipAsync(join(row.dir, row.file), async (fh, entries) => {
        const e = entries.find((x) => x.name === name);
        return e ? { name, data: await readFromZipAsync(fh, e) } : null;
      });
    }
    const base = row.kind === 'dir' ? join(row.dir, row.file) : row.dir;
    return { name, data: await readFile(join(base, name)) };
  }

  /** The chapter's CBZ file on disk, or null for chapters that are image folders. */
  chapterFile(id: number): string | null {
    const row = this.chapterRow(id);
    return row && row.kind === 'zip' ? join(row.dir, row.file) : null;
  }

  /** The cover: the folder's cover image, else the first page of the first chapter. */
  cover(seriesId: number): { name: string; data: Buffer } | { path: string; name: string } | null {
    const f = this.seriesFiles(seriesId);
    if (!f) return null;
    if (f.cover) return { path: join(f.path, f.cover), name: f.cover };
    const first = this.firstChapterId(seriesId);
    return first !== null ? this.page(first, 0) : null;
  }

  /** Async cover bytes: reads folder cover via fs/promises or first chapter's page 0 via pageAsync, without rebuilding readBase() (1.52.2). */
  async coverAsync(seriesId: number): Promise<{ name: string; data: Buffer } | null> {
    const f = this.seriesFiles(seriesId);
    if (!f) return null;
    if (f.cover) {
      try {
        return { name: f.cover, data: await readFile(join(f.path, f.cover)) };
      } catch {
        return null;
      }
    }
    const first = this.firstChapterId(seriesId);
    if (first === null) return null;
    try {
      return await this.pageAsync(first, 0);
    } catch {
      return null;
    }
  }

  /** Counts for the admin page. */
  counts(): { series: number; chapters: number; with_sidecar: number; orphan_progress: number } {
    const one = (sql: string) => Number((this.db.prepare(sql).get() as { n: number }).n);
    return {
      series: one('SELECT COUNT(*) AS n FROM lib_series WHERE gone_at IS NULL'),
      chapters: one('SELECT COUNT(*) AS n FROM lib_chapters WHERE gone_at IS NULL'),
      with_sidecar: one('SELECT COUNT(*) AS n FROM lib_series WHERE gone_at IS NULL AND sidecar IS NOT NULL'),
      orphan_progress: one('SELECT COUNT(*) AS n FROM progress WHERE chapter_id NOT IN (SELECT id FROM lib_chapters WHERE gone_at IS NULL)'),
    };
  }
}

export function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

/** Number, name, volume and date of a chapter: manhua.json first, then ComicInfo.xml, then the file name. */
export function deriveChapter(
  file: string,
  side: { number?: number; title?: string | null; volume?: string | null; published_at?: string | null } | undefined,
  comic: ComicInfo | null,
): { number: number | null; title: string | null; volume: string | null; published_at: string | null } {
  let number: number | null = typeof side?.number === 'number' && Number.isFinite(side.number) ? side.number : null;
  if (number === null && comic?.number && Number.isFinite(Number(comic.number))) number = Number(comic.number);
  if (number === null) number = numberFromName(file);
  let title: string | null = typeof side?.title === 'string' && side.title.trim() ? side.title.trim() : null;
  if (!title && comic?.title && !bareTitle(comic.title, number)) title = comic.title;
  const volume = (typeof side?.volume === 'string' && side.volume) || comic?.volume || null;
  let published: string | null = typeof side?.published_at === 'string' ? side.published_at : null;
  if (!published && comic?.year && /^\d{4}$/.test(comic.year)) {
    published = [comic.year, comic.month?.padStart(2, '0'), comic.day?.padStart(2, '0')].filter(Boolean).join('-');
  }
  return { number, title, volume, published_at: published };
}
