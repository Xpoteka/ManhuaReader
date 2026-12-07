/**
 * Chaptarr, optional (1.4.0). ManhuaReader reads book folders itself and needs nothing from Chaptarr.
 * When an admin connects it (address and API key, Settings › Admin › Books), it adds what a folder
 * can't say: descriptions, series, narrators and covers of the books it imported (matched by file path
 * inside the root folder), and upcoming releases for the Calendar. Everything here fails soft.
 *
 * Chaptarr is a Readarr fork: /api/v1 with an X-Api-Key header. It keeps one book record per format
 * (mediaType "ebook" or "audiobook") and file paths as its container sees them (/books/<Author>/…).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Books, Extra } from './books.ts';
import { HttpError } from './http.ts';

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
type CRoot = { id: number; path: string };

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

export class Chaptarr {
  private config: () => ChaptarrConfig;
  private books: Books;
  private coverDir: string;
  private fetchImpl: typeof fetch;
  /** The last sync: when, how many books matched, and the error if it failed. */
  last: { at: string | null; matched: number; error: string | null } = { at: null, matched: 0, error: null };
  private syncing: Promise<void> | null = null;

  constructor(opts: { config: () => ChaptarrConfig; books: Books; dataDir: string; fetchImpl?: typeof fetch }) {
    this.config = opts.config;
    this.books = opts.books;
    this.coverDir = join(opts.dataDir, 'book-covers');
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  get configured(): boolean {
    const c = this.config();
    return !!c.url && !!c.apiKey;
  }

  private async get<T>(path: string, timeoutMs = 20_000): Promise<T> {
    const c = this.config();
    if (!c.url || !c.apiKey) throw new HttpError(400, 'Chaptarr is not connected');
    let res: Response;
    try {
      res = await this.fetchImpl(`${c.url}${path}`, { headers: { 'X-Api-Key': c.apiKey, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new HttpError(502, `Can't reach Chaptarr at ${c.url}`);
    }
    if (res.status === 401 || res.status === 403) throw new HttpError(502, 'Chaptarr refused the API key (Settings › General in Chaptarr shows it)');
    if (!res.ok) throw new HttpError(502, `Chaptarr answered ${res.status} for ${path.split('?')[0]}`);
    return (await res.json()) as T;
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
      return b.length > 100 ? b : null;
    } catch {
      return null;
    }
  }

  /** What Chaptarr expects to come out between two dates (YYYY-MM-DD). */
  async upcoming(start: string, end: string): Promise<Upcoming[]> {
    const items = await this.get<CBook[]>(`/api/v1/calendar?start=${start}&end=${end}&unmonitored=false&includeAuthor=true`);
    return items
      .filter((b) => b && typeof b.id === 'number' && b.releaseDate)
      .map((b) => {
        const s = seriesOf(b);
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
        };
      })
      .sort((a, b) => a.release_date.localeCompare(b.release_date) || a.title.localeCompare(b.title));
  }
}
