/**
 * Chaptarr, optional (1.6.0). ManhuaReader reads book folders itself and needs nothing from Chaptarr.
 * When an admin connects it (address and API key, Settings › Admin › Books), it adds what a folder
 * can't say: descriptions, series, narrators and covers of the books it imported (matched by file path
 * inside the root folder), and upcoming releases for the Calendar. Everything here fails soft.
 *
 * Chaptarr is a Readarr fork: /api/v1 with an X-Api-Key header. It keeps one book record per format
 * (mediaType "ebook" or "audiobook") and file paths as its container sees them (/books/<Author>/…).
 *
 * Asking for a book (1.10.0): lookup() searches Chaptarr's metadata sources; request() adds the book the
 * way Chaptarr wants it, which is not obvious (learned from DoplarrChaptarr's notes on its API):
 * - Chaptarr is author-centric: POST /book creates the author with its whole catalogue, all unmonitored,
 *   and needs all four per-format profile ids and both root folders on the body.
 * - Per-book monitoring needs the author's `ebookMonitorFuture` / `audiobookMonitorFuture` on, or it is
 *   dropped without an error; only the bulk PUT /book/monitor really changes the flag.
 * - The book rows come a moment after the POST, one per edition and format; placeholders (foreignEditionId
 *   "default-…") can't be monitored. The row's title is what Chaptarr searches for, so the best row has
 *   the requested title and no marketing around it.
 * Then a BookSearch command looks for a release at once. What came of it is in the book's history and the
 * queue; booksearches.ts follows up with other editions (1.39.0).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ADULT_GENRE, type Books, type Extra } from './books.ts';
import { HttpError } from './http.ts';
import { msg } from './i18n.ts';

export type ChaptarrConfig = { url: string; apiKey: string };

type CBook = {
  id: number;
  title?: string;
  authorTitle?: string;
  seriesTitle?: string;
  seriesLabels?: string[];
  overview?: string;
  releaseDate?: string;
  genres?: string[];
  narratorNames?: string[];
  narrators?: ({ name?: string } | string)[];
  mediaType?: string;
  pageCount?: number;
  author?: { authorName?: string };
  images?: { url?: string; coverType?: string; remoteUrl?: string }[];
  hasFiles?: boolean;
  monitored?: boolean;
  audiobookMonitored?: boolean;
  ebookMonitored?: boolean;
};
type CFile = { id: number; bookId: number; path: string; mediaType?: string };
type CRoot = { id: number; path: string; name?: string; mediaType?: string; defaultMediaType?: string };
type CProfile = { id: number; name?: string; profileType?: string | number; allowedLanguages?: string };
type CEdition = { id?: number; bookId?: number; language?: string; monitored?: boolean; format?: string; releaseDate?: string; ratings?: { votes?: number } };
type CAuthor = {
  id: number;
  authorName?: string;
  foreignAuthorId?: string;
  ebookMonitorFuture?: boolean;
  audiobookMonitorFuture?: boolean;
  monitored?: boolean;
};
type CLookup = CBook & {
  authorId?: number;
  isOmnibus?: boolean;
  ratings?: { votes?: number };
  foreignBookId?: string;
  foreignEditionId?: string;
  remoteCover?: string;
  author?: { id?: number; authorName?: string; foreignAuthorId?: string };
};

/** A book Chaptarr's lookup found, to ask for. */
export type BookCandidate = {
  foreign_book_id: string;
  title: string;
  author: string | null;
  foreign_author_id: string | null;
  year: string | null;
  overview: string | null;
  /** Several books in one (a box set, "A / B"): rarely found under that title, so listed last (1.39.0). */
  bundle: boolean;
  /** A picture on the web (Chaptarr's own proxy paths are left out: phones can't reach it). */
  cover: string | null;
};

/** What to ask Chaptarr for. */
export type BookAsk = { foreignBookId: string; title: string; author: string | null; foreignAuthorId: string | null; kind: 'ebook' | 'audiobook' };

/** Study guides and summaries that crowd the lookup (DoplarrChaptarr's list, the safest phrases). */
const JUNK = ['study guide', 'sparknotes', 'cliffsnotes', 'supersummary', 'summary and analysis', 'summary of', 'conversation starters', 'unofficial summary'];

/** Titles that are several books in one: "Momo / Die unendliche Geschichte", "Books 1-3", "8-Book Collection Set". */
const BUNDLE =
  /\S\s+\/\s+\S|\bbox(?:ed)?[ -]?sets?\b|\bcollection set\b|\bbooks? set\b|\bomnibus\b|\bpublisher['’]s pack\b|\bsammelb[aä]nd|\b\d+[ -]books?\b|\b(?:books?|vol(?:ume)?s?\.?|b[aä]nde?)\s*#?\d+\s*(?:-|–|to|bis|&)\s*(?:vol\.?\s*)?#?\d+/i;
export const isBundle = (title: string) => BUNDLE.test(title);

/** Not the author's books themselves: comics of them, radio plays, single parts, school and colouring books. */
const SPIN_OFF =
  /graphic novel|webtoon|\b(?:comics?|manga)\b|h[öo]rspiel|filmbuch|liederbuch|malbuch|sch[üu]lerbuch|lehrerbegleit|colou?ring book|activity book|workbook|study guide|teacher['’]s guide|cassette|\bcds?\b|h[íi]brida|\b(?:teil|folge|staffel|season|episode)\s*\d/i;

/** A book by the author of one asked for, to look for too (1.40.0). `key`: the same for every edition of it. */
export type AuthorBook = { id: number; authorId: number; kind: 'ebook' | 'audiobook'; title: string; key: string; votes: number };

/** Fewer votes than this and a row is mostly a catalogue's mistake, unless nobody knows the author's books at all. */
const MIN_VOTES = 5;
const KNOWN_VOTES = 50;

/**
 * An author's books worth looking for, out of Chaptarr's rows (one per edition and format): one row per
 * book and format in `language`, the best known first. "Momo: Ein Bilderbuch" or "Momo - Die Lesung" is an edition of "Momo" when
 * there is a plain "Momo"; "Star Wars: Thrawn" stays its own book. Left out: several books in one, comics
 * and radio plays of a book, what isn't out yet, and books Chaptarr has or looks for already.
 */
export function authorBooks(rows: CLookup[], languageOf: (id: number) => string, language: string, now: number): AuthorBook[] {
  const plain = (r: CLookup) => (r.title ?? '').replace(/\([^)]*\)/g, ' ').trim();
  const titles = new Set(rows.map((r) => fold(plain(r))));
  const keyOf = (r: CLookup) => {
    const main = fold(plain(r).split(/[:.]\s|\s[-–]\s/)[0]);
    return main && titles.has(main) ? main : fold(plain(r));
  };
  const votes = (r: CLookup) => r.ratings?.votes ?? 0;
  const least = Math.max(0, ...rows.map(votes)) >= KNOWN_VOTES ? MIN_VOTES : 0;
  const wanted = rows.filter((r) => r.mediaType && fold(languageOf(r.id)) === language);
  const taken = new Set(wanted.filter((r) => r.hasFiles || r.monitored).map((r) => `${r.mediaType} ${keyOf(r)}`));
  const best = new Map<string, CLookup>();
  for (const r of wanted) {
    const title = r.title ?? '';
    const key = keyOf(r);
    const slot = `${r.mediaType} ${key}`;
    if (!key || taken.has(slot) || votes(r) < least) continue;
    if (r.isOmnibus || isBundle(title) || SPIN_OFF.test([title, r.seriesTitle, ...(r.seriesLabels ?? [])].join(' ')) || JUNK.some((j) => title.toLowerCase().includes(j))) continue;
    if (!r.foreignEditionId || r.foreignEditionId.startsWith('default-') || Date.parse(r.releaseDate ?? '') > now) continue;
    const old = best.get(slot);
    if (!old || votes(r) > votes(old) || (votes(r) === votes(old) && title.length < (old.title ?? '').length)) best.set(slot, r);
  }
  return [...best.values()]
    .map((r) => ({ id: r.id, authorId: r.authorId!, kind: r.mediaType as AuthorBook['kind'], title: r.title!, key: keyOf(r), votes: votes(r) }))
    .sort((a, b) => b.votes - a.votes || a.id - b.id);
}

const fold = (s: string | null | undefined) =>
  (s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The languages books can be wanted in (1.41.0): our codes, and Chaptarr's names and codes for them. */
const BOOK_LANGUAGES: Record<string, { name: string; codes: string[] }> = {
  en: { name: 'English', codes: ['en', 'eng'] },
  de: { name: 'German', codes: ['de', 'deu', 'ger'] },
  es: { name: 'Spanish', codes: ['es', 'spa'] },
  fr: { name: 'French', codes: ['fr', 'fra', 'fre'] },
  it: { name: 'Italian', codes: ['it', 'ita'] },
  pt: { name: 'Portuguese', codes: ['pt', 'por'] },
  ru: { name: 'Russian', codes: ['ru', 'rus'] },
};
/** The languages a metadata profile allows; none: all of them. */
const allowed = (p: CProfile | undefined) => (p?.allowedLanguages ?? '').split(',').map((x) => x.trim()).filter(Boolean);
export const isBookLanguage = (code: string) => Object.hasOwn(BOOK_LANGUAGES, code);
const inLanguage = (language: string | undefined, code: string) => {
  const l = fold(language);
  return l === fold(BOOK_LANGUAGES[code].name) || BOOK_LANGUAGES[code].codes.includes(l);
};

/**
 * Were an author's books first written in English? Chaptarr doesn't say; the oldest edition of a book is
 * nearly always the original, and translations are few among them. Null: no edition has a date and language.
 */
export function englishOriginals(editions: CEdition[]): boolean | null {
  const oldest = new Map<number, CEdition>();
  for (const e of editions) {
    if (typeof e.bookId !== 'number' || !e.language || !e.releaseDate) continue;
    const old = oldest.get(e.bookId);
    if (!old || e.releaseDate < old.releaseDate!) oldest.set(e.bookId, e);
  }
  if (!oldest.size) return null;
  const english = [...oldest.values()].filter((e) => inLanguage(e.language, 'en')).length;
  return english * 2 >= oldest.size;
}

export type Upcoming = {
  id: number;
  title: string;
  author: string | null;
  series: string | null;
  kind: 'ebook' | 'audiobook';
  release_date: string;
  overview: string | null;
  narrators: string[];
  has_file: boolean;
  /** Our own address for its cover (Chaptarr may not be reachable from phones). */
  cover: string | null;
  /** An 18+ genre (erotica, smut...): hidden from readers who don't see 18+ (1.34.0). */
  adult: boolean;
};

const asString = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** "Dungeon Crawler Carl #8", or seriesLabels like "Dungeon Crawler Carl (Book 8)". */
function seriesOf(b: CBook): { series?: string; index?: number } {
  const label = (b.seriesLabels ?? []).find((x) => typeof x === 'string' && x.trim()) ?? b.seriesTitle;
  if (!label) return {};
  const m = /^(.*?)\s*(?:#|\(?\b(?:book|vol(?:ume)?|part)\s*)([\d.]+)\)?\s*$/i.exec(label);
  if (m && m[1].trim()) return { series: m[1].trim(), index: Number(m[2]) };
  return { series: label.trim() };
}

function namesOf(b: CBook): string[] {
  const n = (b.narratorNames ?? []).filter((x) => typeof x === 'string' && x.trim());
  if (n.length) return n;
  return (b.narrators ?? []).map((x) => (typeof x === 'string' ? x : (x?.name ?? ''))).filter(Boolean);
}

const DAY_MS = 86_400_000;
const UPCOMING_CACHE_MAX = 16;
const COVER_CACHE_MAX_ENTRIES = 40;
const COVER_CACHE_MAX_BYTES = 12 * 1024 * 1024;

type UpcomingCache = { data: Upcoming[]; at: number; pending?: Promise<Upcoming[]> };

export class Chaptarr {
  private config: () => ChaptarrConfig;
  /** Books not written in English are wanted in this language (a code), English ones in English; '' leaves it to Chaptarr (1.41.0). */
  private language: () => string;
  private books: Books;
  private coverDir: string;
  private fetchImpl: typeof fetch;
  /** The last sync: when, how many books matched, and the error if it failed. */
  last: { at: string | null; matched: number; error: string | null } = { at: null, matched: 0, error: null };
  /** How long cached upcoming books answer without a background refresh (ms). */
  upcomingFreshMs = 300_000;
  /** How long stale upcoming books still answer immediately while refreshing in the background (ms). */
  upcomingStaleMs = 1_800_000;
  private syncing: Promise<void> | null = null;
  /** Upcoming books seen: Chaptarr's id → 18+. Their covers are only passed on for ids seen here. */
  private seen = new Map<number, boolean>();
  /** Covers of upcoming books passed on lately (a calendar asks for the same few again and again). */
  private covers = new Map<number, { data: Buffer | null; at: number }>();
  private coversBytes = 0;
  private upcomingCache = new Map<string, UpcomingCache>();

  constructor(opts: { config: () => ChaptarrConfig; language?: () => string; books: Books; dataDir: string; fetchImpl?: typeof fetch }) {
    this.config = opts.config;
    this.language = opts.language ?? (() => '');
    this.books = opts.books;
    this.coverDir = join(opts.dataDir, 'book-covers');
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** Standard date range the apps ask for (2 days back, 120 days ahead, UTC). */
  static upcomingWindow(now = Date.now()): [string, string] {
    return [new Date(now - 2 * DAY_MS).toISOString().slice(0, 10), new Date(now + 120 * DAY_MS).toISOString().slice(0, 10)];
  }

  get configured(): boolean {
    const c = this.config();
    return !!c.url && !!c.apiKey;
  }

  forget(): void {
    this.upcomingCache.clear();
    this.covers.clear();
    this.coversBytes = 0;
  }

  private get<T>(path: string, timeoutMs = 20_000): Promise<T> {
    return this.call<T>('GET', path, undefined, timeoutMs);
  }

  private async call<T>(method: string, path: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
    const c = this.config();
    if (!c.url || !c.apiKey) throw new HttpError(400, msg('Chaptarr is not connected'));
    let res: Response;
    try {
      res = await this.fetchImpl(`${c.url}${path}`, {
        method,
        headers: { 'X-Api-Key': c.apiKey, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new HttpError(502, msg('Can\'t reach Chaptarr at {url}', { url: c.url }));
    }
    if (res.status === 401 || res.status === 403) throw new HttpError(502, msg('Chaptarr refused the API key (Settings › General in Chaptarr shows it)'));
    if (!res.ok) {
      let why = '';
      try {
        const j = (await res.json()) as { message?: string } | { errorMessage?: string }[];
        why = Array.isArray(j) ? (j[0]?.errorMessage ?? '') : (j.message ?? '');
      } catch {
        // no details
      }
      throw new HttpError(502, `Chaptarr answered ${res.status} for ${method} ${path.split('?')[0]}${why ? `: ${why}` : ''}`);
    }
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  /** Checks the address and key. */
  async test(): Promise<{ app: string; version: string }> {
    const s = await this.get<{ appName?: string; version?: string }>('/api/v1/system/status', 10_000);
    return { app: s.appName ?? 'Chaptarr', version: s.version ?? '' };
  }

  /** Looks up every book Chaptarr imported and gives the matching books its details. Runs one at a time. */
  sync(): Promise<void> {
    if (!this.configured) return Promise.resolve();
    this.syncing ??= this.runSync().finally(() => (this.syncing = null));
    return this.syncing;
  }

  private async runSync(): Promise<void> {
    try {
      const [roots, authors, all] = await Promise.all([
        this.get<CRoot[]>('/api/v1/rootfolder'),
        this.get<{ id: number }[]>('/api/v1/author'),
        this.get<CBook[]>('/api/v1/book'),
      ]);
      const files: CFile[] = [];
      for (const a of authors) files.push(...(await this.get<CFile[]>(`/api/v1/bookfile?authorId=${a.id}`)));
      const byId = new Map(all.map((b) => [b.id, b]));
      // Chaptarr's paths start with its root folder; ours with our library folder: compare what follows
      const rel = (p: string) => {
        const root = roots.map((r) => r.path.replace(/\/+$/, '')).find((r) => p.startsWith(`${r}/`));
        return root ? p.slice(root.length + 1) : null;
      };
      const exact = new Map<string, CFile>();
      const tail = new Map<string, CFile>();
      for (const f of files) {
        const r = rel(f.path);
        if (r) exact.set(r, f);
        tail.set(f.path.split('/').slice(-2).join('/'), f);
      }
      let matched = 0;
      for (const b of this.books.relativeFiles()) {
        let hit: CFile | undefined;
        for (const r of b.rel) hit ??= exact.get(r) ?? tail.get(r.split('/').slice(-2).join('/'));
        const cb = hit ? byId.get(hit.bookId) : undefined;
        if (!cb) continue;
        matched++;
        const s = seriesOf(cb);
        const extra: Extra = {
          chaptarr_id: cb.id,
          title: asString(cb.title),
          authors: cb.author?.authorName ? [cb.author.authorName] : cb.authorTitle ? [cb.authorTitle.replace(/^(.*), (.*)$/, '$2 $1')] : undefined,
          series: s.series,
          series_index: s.index,
          description: asString(cb.overview),
          genres: (cb.genres ?? []).filter((g) => typeof g === 'string').slice(0, 12),
          narrators: namesOf(cb),
          release_date: asString(cb.releaseDate)?.slice(0, 10) ?? null,
          cover_cached: await this.cacheCover(b.id, cb.id),
        };
        if (!extra.authors) delete extra.authors;
        this.books.setExtra(b.id, extra);
      }
      this.last = { at: new Date().toISOString(), matched, error: null };
    } catch (e) {
      this.last = { at: new Date().toISOString(), matched: this.last.matched, error: (e as Error).message };
    }
  }

  private coverPath(bookId: number): string {
    return join(this.coverDir, `${bookId}.jpg`);
  }

  /** Keeps Chaptarr's cover of a book here, so the apps never need to reach Chaptarr. */
  private async cacheCover(bookId: number, chaptarrId: number): Promise<boolean> {
    const path = this.coverPath(bookId);
    if (existsSync(path)) return true;
    const data = await this.coverBytes(chaptarrId);
    if (!data) return false;
    mkdirSync(this.coverDir, { recursive: true });
    writeFileSync(path, data);
    return true;
  }

  /** A cached Chaptarr cover of one of our books. */
  cachedCover(bookId: number): Buffer | null {
    const p = this.coverPath(bookId);
    return existsSync(p) ? readFileSync(p) : null;
  }

  /**
   * Whether an upcoming book is 18+: true, false, or null when no calendar showed it (its cover is then
   * not passed on to readers who don't see 18+).
   */
  upcomingAdult(chaptarrId: number): boolean | null {
    return this.seen.get(chaptarrId) ?? null;
  }

  /** An upcoming book's cover, kept a while in memory (bounded by count and total bytes). */
  async upcomingCover(chaptarrId: number): Promise<Buffer | null> {
    const hit = this.covers.get(chaptarrId);
    if (hit && Date.now() - hit.at < (hit.data ? 6 * 3600_000 : 5 * 60_000)) return hit.data;
    const data = await this.coverBytes(chaptarrId);
    if (hit?.data) this.coversBytes -= hit.data.length;
    this.covers.delete(chaptarrId);
    this.covers.set(chaptarrId, { data, at: Date.now() });
    if (data) this.coversBytes += data.length;
    while (this.covers.size > COVER_CACHE_MAX_ENTRIES || (this.coversBytes > COVER_CACHE_MAX_BYTES && this.covers.size > 1)) {
      const oldestKey = this.covers.keys().next().value as number;
      const oldest = this.covers.get(oldestKey);
      if (oldest?.data) this.coversBytes -= oldest.data.length;
      this.covers.delete(oldestKey);
    }
    return data;
  }

  /** A cover straight from Chaptarr (upcoming books). */
  async coverBytes(chaptarrId: number): Promise<Buffer | null> {
    const c = this.config();
    if (!c.url || !c.apiKey) return null;
    try {
      const res = await this.fetchImpl(`${c.url}/api/v1/MediaCover/Books/${chaptarrId}/cover.jpg`, {
        headers: { 'X-Api-Key': c.apiKey },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return null;
      const b = Buffer.from(await res.arrayBuffer());
      return b.length > 100 && b.length <= 10_000_000 ? b : null;
    } catch {
      return null;
    }
  }

  /**
   * What Chaptarr expects to come out between two dates (YYYY-MM-DD). Kept in memory with
   * stale-while-revalidate so opening the Calendar answers immediately; `fresh` forces a live fetch.
   */
  upcoming(start: string, end: string, fresh = false): Promise<Upcoming[]> {
    const key = `${start}:${end}`;
    const load = (): Promise<Upcoming[]> => {
      const existing = this.upcomingCache.get(key);
      if (existing?.pending) return existing.pending;
      const pending = (async () => {
        const items = await this.get<CBook[]>(`/api/v1/calendar?start=${start}&end=${end}&unmonitored=false&includeAuthor=true`);
        return items
          .filter((b) => b && typeof b.id === 'number' && b.releaseDate)
          .map((b) => {
            const s = seriesOf(b);
            const adult = (b.genres ?? []).some((g) => typeof g === 'string' && ADULT_GENRE.test(g));
            this.seen.delete(b.id);
            this.seen.set(b.id, adult);
            while (this.seen.size > 5_000) this.seen.delete(this.seen.keys().next().value as number);
            return {
              id: b.id,
              title: asString(b.title) ?? 'Untitled',
              author: b.author?.authorName ?? (b.authorTitle ? b.authorTitle.replace(/^(.*), (.*)$/, '$2 $1') : null),
              series: s.series ? `${s.series}${s.index !== undefined ? ` #${s.index}` : ''}` : null,
              kind: b.mediaType === 'audiobook' ? ('audiobook' as const) : ('ebook' as const),
              release_date: b.releaseDate!,
              overview: asString(b.overview) ?? null,
              narrators: namesOf(b),
              has_file: !!b.hasFiles,
              cover: b.images?.length ? `/api/chaptarr/covers/${b.id}` : null,
              adult,
            };
          })
          .sort((a, b) => a.release_date.localeCompare(b.release_date) || a.title.localeCompare(b.title));
      })();
      const entry: UpcomingCache = existing ? { ...existing, pending } : { data: [], at: 0, pending };
      this.upcomingCache.delete(key);
      this.upcomingCache.set(key, entry);
      while (this.upcomingCache.size > UPCOMING_CACHE_MAX) {
        const oldest = this.upcomingCache.keys().next().value as string;
        if (oldest === key) break;
        this.upcomingCache.delete(oldest);
      }
      pending.then(
        (data) => {
          if (this.upcomingCache.get(key) === entry) this.upcomingCache.set(key, { data, at: Date.now() });
        },
        () => {
          if (this.upcomingCache.get(key) === entry) {
            if (entry.at > 0) this.upcomingCache.set(key, { data: entry.data, at: entry.at });
            else this.upcomingCache.delete(key);
          }
        },
      );
      return pending;
    };
    const hit = this.upcomingCache.get(key);
    if (!fresh && hit && hit.at > 0) {
      const age = Date.now() - hit.at;
      if (age < this.upcomingFreshMs) return Promise.resolve(hit.data);
      if (age < this.upcomingStaleMs) {
        void load().catch(() => {});
        return Promise.resolve(hit.data);
      }
    }
    return load();
  }

  /** Keeps the standard upcoming-books window warm in the background, failing soft. */
  warmUpcoming(now = Date.now(), fresh = false): Promise<void> {
    if (!this.configured) return Promise.resolve();
    const [start, end] = Chaptarr.upcomingWindow(now);
    return this.upcoming(start, end, fresh).then(
      () => undefined,
      () => undefined,
    );
  }

  // ---------------------------------------------------------------- asking for books (1.10.0)

  /** Gaps between looks for the new book rows after adding an author (ms); the tests use 0. */
  pollMs = 2_000;
  pollTimes = 15;

  /** Searches Chaptarr's metadata sources for books to ask for. */
  async lookup(term: string): Promise<BookCandidate[]> {
    const found = await this.get<CLookup[]>(`/api/v1/book/lookup?term=${encodeURIComponent(term)}`, 30_000);
    const seen = new Set<string>();
    const out: BookCandidate[] = [];
    for (const b of Array.isArray(found) ? found : []) {
      const id = asString(b.foreignBookId);
      const title = asString(b.title);
      if (!id || !title || seen.has(id)) continue;
      const low = title.toLowerCase();
      if (JUNK.some((j) => low.includes(j))) continue;
      seen.add(id);
      const web = [b.remoteCover, ...(b.images ?? []).flatMap((i) => [i.remoteUrl, i.url])].find((u) => typeof u === 'string' && /^https:\/\//.test(u));
      out.push({
        foreign_book_id: id,
        title,
        author: asString(b.author?.authorName) ?? (b.authorTitle ? b.authorTitle.replace(/^(.*), (.*)$/, '$2 $1') : null),
        foreign_author_id: asString(b.author?.foreignAuthorId) ?? null,
        year: asString(b.releaseDate)?.slice(0, 4) ?? null,
        overview: asString(b.overview?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')) ?? null,
        cover: web ?? null,
        bundle: isBundle(title),
      });
    }
    // single books first: Chaptarr looks for a release under exactly this title
    return [...out.filter((b) => !b.bundle), ...out.filter((b) => b.bundle)].slice(0, 30);
  }

  /** Adds a book in one format to Chaptarr, monitors it and starts a search. Returns Chaptarr's book id. */
  async request(ask: BookAsk): Promise<number> {
    const authors = await this.get<CAuthor[]>('/api/v1/author');
    let author = authors.find((a) => ask.foreignAuthorId && a.foreignAuthorId === ask.foreignAuthorId);
    if (!author && ask.author) {
      const same = authors.filter((a) => fold(a.authorName) === fold(ask.author));
      if (same.length === 1) author = same[0];
    }
    let authorId: number;
    if (author) {
      authorId = author.id;
      await this.enableFormat(authorId, ask.kind);
    } else {
      if (!ask.author) throw new HttpError(502, msg('Chaptarr needs the author of a book to add it'));
      authorId = await this.addAuthorWithBook(ask);
    }
    const row = await this.pickRow(authorId, ask);
    // fails soft: without it Chaptarr picks the edition, as before
    const changed = await this.setLanguage(authorId, row, ask.kind).catch((e: Error) => {
      console.error(`Chaptarr: no language set for ${ask.author ?? 'an author'}: ${e.message}`);
      return false;
    });
    await this.searchEdition(row);
    // the author's other books take an edition in that language too
    if (changed) await this.call('POST', '/api/v1/command', { name: 'RefreshAuthor', authorId }).catch(() => undefined);
    this.upcomingCache.clear();
    return row;
  }

  private async editionsOf(bookIds: number[]): Promise<CEdition[]> {
    const out: CEdition[] = [];
    // 40 at a time, so the address stays short
    for (let i = 0; i < bookIds.length; i += 40)
      out.push(...((await this.get<CEdition[]>(`/api/v1/edition?${bookIds.slice(i, i + 40).map((x) => `bookId=${x}`).join('&')}`)) ?? []));
    return out;
  }

  /**
   * Gives an author the language their books are wanted in: metadata profiles that allow only that one, so
   * Chaptarr takes no release in another, and an edition in it for the book asked for. An author whose
   * profiles allow one language already keeps it: an admin's choice, or done before. True when it changed.
   */
  private async setLanguage(authorId: number, row: number, kind: 'ebook' | 'audiobook'): Promise<boolean> {
    const other = this.language();
    if (!isBookLanguage(other)) return false;
    const [author, profiles, rows] = await Promise.all([
      this.get<{ ebookMetadataProfileId?: number; audiobookMetadataProfileId?: number }>(`/api/v1/author/${authorId}`),
      this.get<CProfile[]>('/api/v1/metadataprofile'),
      this.get<CLookup[]>(`/api/v1/book?authorId=${authorId}`, 60_000),
    ]);
    const now = { ebook: profiles.find((p) => p.id === author.ebookMetadataProfileId), audiobook: profiles.find((p) => p.id === author.audiobookMetadataProfileId) };
    if (allowed(now[kind]).length === 1) return false;
    const editions = await this.editionsOf(rows.map((r) => r.id));
    const english = englishOriginals(editions);
    if (english === null) return false;
    const code = english ? 'en' : other;
    const { name } = BOOK_LANGUAGES[code];
    const profileFor = async (k: 'ebook' | 'audiobook'): Promise<number | undefined> => {
      const base = now[k];
      if (!base || allowed(base).length === 1) return base?.id;
      const same = profiles.find((p) => p.profileType === base.profileType && allowed(p).length === 1 && inLanguage(allowed(p)[0], code));
      if (same) return same.id;
      const { id: _id, ...copy } = base;
      return (await this.call<CProfile>('POST', '/api/v1/metadataprofile', { ...copy, name: `${k === 'ebook' ? 'Ebook' : 'Audiobook'} ${name}`, allowedLanguages: name })).id;
    };
    await this.call('PUT', '/api/v1/author/editor', { authorIds: [authorId], ebookMetadataProfileId: await profileFor('ebook'), audiobookMetadataProfileId: await profileFor('audiobook') });

    const mine = editions.filter((e) => e.bookId === row);
    if (mine.some((e) => e.monitored && inLanguage(e.language, code))) return true;
    const votes = (e: CEdition) => e.ratings?.votes ?? 0;
    const best = mine.filter((e) => inLanguage(e.language, code)).sort((a, b) => Number(b.format === kind) - Number(a.format === kind) || votes(b) - votes(a))[0];
    if (best) {
      const book = await this.get<Record<string, unknown>>(`/api/v1/book/${row}`);
      await this.call('PUT', `/api/v1/book/${row}`, { ...book, editions: mine.map((e) => ({ ...e, monitored: e.id === best.id })) });
    }
    return true;
  }

  /** Monitors this row and looks for a release now; the one it stands in for is let go, so only one is downloaded. */
  async searchEdition(row: number, instead?: number): Promise<void> {
    await this.call('PUT', '/api/v1/book/monitor', { bookIds: [row], monitored: true });
    if (instead !== undefined && instead !== row) await this.call('PUT', '/api/v1/book/monitor', { bookIds: [instead], monitored: false });
    await this.call('POST', '/api/v1/command', { name: 'BookSearch', bookIds: [row] });
  }

  /** The books Chaptarr is downloading, or about to. */
  async queued(): Promise<Set<number>> {
    const q = await this.get<{ records?: { bookId?: number }[] }>('/api/v1/queue?page=1&pageSize=1000');
    return new Set((q?.records ?? []).flatMap((r) => (typeof r.bookId === 'number' ? [r.bookId] : [])));
  }

  /**
   * What came of the search for a book: a download (`coming`: under way, done, or its file deleted by hand,
   * which is not undone here), or none; `at`: when a download failed or was turned down.
   */
  async outcome(bookId: number): Promise<{ coming: boolean; at: number | null }> {
    const h = await this.get<{ records?: { eventType?: string; date?: string }[] }>(`/api/v1/history?bookId=${bookId}&page=1&pageSize=50&sortKey=date&sortDirection=descending`);
    const last = (h?.records ?? []).find((r) => /^(grabbed|download|bookFileImported|bookFileDeleted|bookImportIncomplete)/i.test(r.eventType ?? ''));
    if (last) {
      const failed = /^download(Failed|Ignored)$/i.test(last.eventType ?? '');
      return { coming: !failed, at: failed ? Date.parse(last.date ?? '') || null : null };
    }
    // the history is cleaned up after a while; the file stays
    return { coming: !!(await this.get<CBook>(`/api/v1/book/${bookId}`)).hasFiles, at: null };
  }

  /**
   * Other rows of the same book (the same work, by Chaptarr's own ids) in the same format and language: a
   * release may be named after another edition's title. Bundles are left out; plain titles come first.
   */
  async otherEditions(bookId: number, kind: 'ebook' | 'audiobook'): Promise<number[]> {
    const s = await this.get<{ siblings?: { bookId?: number; mediaType?: string; title?: string }[] }>(`/api/v1/book/${bookId}/siblings`);
    const rows = (s?.siblings ?? []).filter((x) => typeof x.bookId === 'number' && x.mediaType === kind && !isBundle(x.title ?? '')) as { bookId: number; title?: string }[];
    if (!rows.length) return [];
    // at most 40, so the address stays short
    const ids = [bookId, ...rows.slice(0, 40).map((x) => x.bookId)];
    const editions = await this.get<{ bookId?: number; language?: string; monitored?: boolean }[]>(`/api/v1/edition?${ids.map((x) => `bookId=${x}`).join('&')}`);
    const language = (id: number) => {
      const of = (editions ?? []).filter((e) => e.bookId === id);
      return fold((of.find((e) => e.monitored) ?? of[0])?.language);
    };
    const mine = language(bookId);
    // a language nobody knows is no match: better nothing than the wrong one
    return rows
      .filter((x) => mine && language(x.bookId) === mine)
      .sort((a, b) => (a.title ?? '').length - (b.title ?? '').length || a.bookId - b.bookId)
      .map((x) => x.bookId);
  }

  /** The other books of this book's author, in its language, as ebooks and audiobooks (1.40.0); see authorBooks(). */
  async booksByAuthorOf(bookId: number, now = Date.now()): Promise<AuthorBook[]> {
    const authorId = (await this.get<CLookup>(`/api/v1/book/${bookId}`)).authorId;
    if (typeof authorId !== 'number') return [];
    const rows = await this.get<CLookup[]>(`/api/v1/book?authorId=${authorId}`, 60_000);
    const languages = new Map<number, { language: string; monitored: boolean }>();
    for (const e of await this.editionsOf(rows.map((r) => r.id)))
      if (typeof e.bookId === 'number' && (!languages.has(e.bookId) || (e.monitored && !languages.get(e.bookId)!.monitored)))
        languages.set(e.bookId, { language: e.language ?? '', monitored: !!e.monitored });
    const languageOf = (id: number) => languages.get(id)?.language ?? '';
    const mine = fold(languageOf(bookId));
    // a language nobody knows: better nothing than the author's books in every language
    return mine ? authorBooks(rows.map((r) => ({ ...r, authorId })), languageOf, mine, now) : [];
  }

  /** Looks for one of an author's other books, unless Chaptarr has it or looks for it by now. */
  async searchAuthorBook(book: Pick<AuthorBook, 'id' | 'authorId' | 'kind'>): Promise<boolean> {
    const row = await this.get<CBook>(`/api/v1/book/${book.id}`);
    if (row.hasFiles || row.monitored) return false;
    await this.enableFormat(book.authorId, book.kind);
    await this.searchEdition(book.id);
    return true;
  }

  /** Turns on new books of this format for an author already in Chaptarr (or the book's monitor flag is dropped). */
  private async enableFormat(authorId: number, kind: 'ebook' | 'audiobook'): Promise<void> {
    const a = await this.get<CAuthor & Record<string, unknown>>(`/api/v1/author/${authorId}`);
    const flag = kind === 'audiobook' ? 'audiobookMonitorFuture' : 'ebookMonitorFuture';
    if (a[flag]) return;
    await this.call('PUT', `/api/v1/author/${authorId}`, { ...a, [flag]: true, monitored: true });
  }

  /** Root folders and profiles for each format, picked from what Chaptarr has. */
  private async setup(): Promise<{ ebookRoot: string; audioRoot: string; eq: number; aq: number; em: number; am: number }> {
    const [roots, quality, meta] = await Promise.all([
      this.get<CRoot[]>('/api/v1/rootfolder'),
      this.get<CProfile[]>('/api/v1/qualityprofile'),
      this.get<CProfile[]>('/api/v1/metadataprofile'),
    ]);
    if (!roots.length) throw new HttpError(502, msg('Chaptarr has no root folder yet (Settings › Media Management in Chaptarr)'));
    const isAudio = (r: CRoot) => /audio/i.test(`${r.mediaType ?? r.defaultMediaType ?? ''} ${r.name ?? ''} ${r.path}`);
    const audioRoot = (roots.find(isAudio) ?? roots[0]).path;
    const ebookRoot = (roots.find((r) => !isAudio(r)) ?? roots[0]).path;
    // quality profiles say "ebook" / "audiobook"; metadata profiles 2 (ebook) / 1 (audiobook), or the words
    const pick = (list: CProfile[], want: 'ebook' | 'audiobook') => {
      const code = want === 'ebook' ? 2 : 1;
      const p = list.find((x) => (typeof x.profileType === 'string' ? x.profileType.toLowerCase() === want : x.profileType === code));
      return (p ?? list.find((x) => new RegExp(want === 'ebook' ? 'e-?book' : 'audio', 'i').test(x.name ?? '')) ?? list[0])?.id;
    };
    const eq = pick(quality, 'ebook');
    const aq = pick(quality, 'audiobook');
    // a profile for one language is for authors it was chosen for (setLanguage)
    const open = [...meta.filter((p) => allowed(p).length !== 1), ...meta.filter((p) => allowed(p).length === 1)];
    const em = pick(open, 'ebook');
    const am = pick(open, 'audiobook');
    if ([eq, aq, em, am].some((x) => typeof x !== 'number')) throw new HttpError(502, msg('Chaptarr has no quality or metadata profile yet'));
    return { ebookRoot, audioRoot, eq: eq!, aq: aq!, em: em!, am: am! };
  }

  /** POST /book: creates the author with its catalogue, everything unmonitored but this format for new books. */
  private async addAuthorWithBook(ask: BookAsk): Promise<number> {
    const s = await this.setup();
    const root = ask.kind === 'audiobook' ? s.audioRoot : s.ebookRoot;
    const profiles = { ebookQualityProfileId: s.eq, audiobookQualityProfileId: s.aq, ebookMetadataProfileId: s.em, audiobookMetadataProfileId: s.am };
    const added = await this.call<{ authorId?: number; author?: { id?: number } } | null>(
      'POST',
      '/api/v1/book',
      {
        title: ask.title,
        foreignBookId: ask.foreignBookId,
        monitored: false,
        ebookMonitored: false,
        audiobookMonitored: false,
        rootFolderPath: root,
        ...profiles,
        author: {
          authorName: ask.author,
          foreignAuthorId: ask.foreignAuthorId,
          ...profiles,
          rootFolderPath: root,
          ebookRootFolderPath: s.ebookRoot,
          audiobookRootFolderPath: s.audioRoot,
          ebookMonitorFuture: ask.kind === 'ebook',
          audiobookMonitorFuture: ask.kind === 'audiobook',
          monitored: true,
          monitorNewItems: 'none',
          addOptions: { monitor: 'none', searchForMissingBooks: false },
        },
        addOptions: { searchForNewBook: false },
      },
      60_000,
    );
    const id = added?.authorId ?? added?.author?.id;
    if (typeof id === 'number' && id > 0) return id;
    // some versions answer without the author: find it now
    const again = await this.get<CAuthor[]>('/api/v1/author');
    const a = again.find((x) => (ask.foreignAuthorId && x.foreignAuthorId === ask.foreignAuthorId) || fold(x.authorName) === fold(ask.author));
    if (!a) throw new HttpError(502, msg('Chaptarr did not add the author'));
    return a.id;
  }

  /**
   * The author's row for this book and format: the requested title exactly, else one that holds it, else
   * any; within those, resolved rows over placeholders, then the title closest in length. Rows can take a
   * while to appear after adding an author, so this looks a few times.
   */
  private async pickRow(authorId: number, ask: BookAsk): Promise<number> {
    const want = fold(ask.title);
    for (let i = 0; ; i++) {
      const rows = await this.get<CLookup[]>(`/api/v1/book?authorId=${authorId}`);
      const ofKind = rows.filter((r) => (r.mediaType ? r.mediaType === ask.kind : true));
      const byId = ofKind.filter((r) => r.foreignBookId === ask.foreignBookId);
      const exact = ofKind.filter((r) => fold(r.title) === want);
      const holds = ofKind.filter((r) => fold(r.title).includes(want) || (want.includes(fold(r.title)) && fold(r.title).length > 3));
      const tier = exact.length ? exact : byId.length ? byId : holds;
      const resolved = (r: CLookup) => !!r.foreignEditionId && !r.foreignEditionId.startsWith('default-');
      const best = [...tier].sort(
        (a, b) => Number(resolved(b)) - Number(resolved(a)) || Math.abs(fold(a.title).length - want.length) - Math.abs(fold(b.title).length - want.length),
      )[0];
      if (best && (resolved(best) || i >= this.pollTimes)) return best.id;
      if (i >= this.pollTimes) throw new HttpError(502, `Chaptarr has no ${ask.kind === 'audiobook' ? 'audiobook' : 'ebook'} edition of ${ask.title} yet`);
      if (i === 2) await this.call('POST', '/api/v1/command', { name: 'RefreshAuthor', authorId }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, this.pollMs));
    }
  }
}
