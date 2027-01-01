/**
 * Books and audiobooks (1.6.0): ManhuaReader reads book library folders itself, like Audiobookshelf or
 * Calibre-Web. Nothing here needs Chaptarr (chaptarr.ts only adds details when an admin connects it).
 *
 *   <library>/<Author>/<Book Title>[ - Narrator]/   what Chaptarr (and Readarr) make; any depth works
 *       *.m4b | *.mp3 | *.m4a | *.flac | *.ogg …    a folder with audio files is one audiobook
 *       CD 1/, Disc 2/ …                             (its disc folders belong to it)
 *       *.epub | *.pdf | *.mobi | *.azw3 …           each ebook; the same name in other formats is the same book
 *       cover.jpg | folder.jpg                       the cover, else the one inside the EPUB or audio file
 *       metadata.json | *.opf | desc.txt | reader.txt  details (Audiobookshelf, Calibre, Readarr), when there
 *
 * Details come from those files, then the book's own (EPUB package, audio tags), then the folder names.
 * A scan only reads folders whose listing changed. A book keeps its id when its folder is renamed (same
 * files), and one that disappears is hidden for 30 days, so reading state survives a remount.
 */
import { createHash } from 'node:crypto';
import { existsSync, statSync, type Dirent, type Stats } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';

import { type Db, nowIso, tx } from './db.ts';
import { type BookFacts, EBOOK_EXT, parseAbsJson, parseOpf, readEpub, readPdf, READABLE } from './ebook.ts';
import { IMAGE_EXT } from './images.ts';
import type { LibraryRow } from './library.ts';
import { compareTitles, naturalCompare } from './library.ts';
import { AUDIO_EXT, type AudioMark, probeAudio, type AudioTags, type EmbeddedPicture } from './media.ts';

export type BookKind = 'ebook' | 'audiobook';

export type BookFile = {
  /** Path from the book's folder ("Disc 1/01.mp3"). */
  name: string;
  format: string;
  size: number;
  mtime: number;
  /** Seconds (audio). */
  duration: number | null;
  /** The file's own title tag (audio), for chapter names of one-file-per-chapter books. */
  title: string | null;
};

/** A chapter of an audiobook: where it starts on the whole book's clock, and in which file. */
export type AudioChapter = { title: string; start: number; file: number; offset: number };

/** Details a book's folder, files and Chaptarr gave (all optional). */
export type Facts = BookFacts;

/** Where the cover is: a picture file in the folder, an entry in the EPUB, or bytes inside an audio file. */
type CoverRef = { file: string } | { file: string; entry: string } | { file: string; picture: EmbeddedPicture };

/** What Chaptarr knows (chaptarr.ts writes it). */
export type Extra = Facts & { chaptarr_id?: number; cover_cached?: boolean; release_date?: string | null };

type BookRow = {
  id: number;
  library_id: number;
  folder: string;
  stem: string;
  kind: BookKind;
  title: string;
  facts: string;
  files: string;
  chapters: string;
  cover: string | null;
  content_key: string | null;
  signature: string | null;
  extra: string | null;
  added_at: string;
  gone_at: string | null;
};

/** A book as the API serves it. */
export type Book = {
  id: number;
  kind: BookKind;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string | null;
  series_index: number | null;
  year: string | null;
  published: string | null;
  publisher: string | null;
  description: string | null;
  language: string | null;
  isbn: string | null;
  asin: string | null;
  genres: string[];
  adult: boolean;
  /** Null: no cover anywhere (the apps draw one). */
  cover: string | null;
  /** Seconds, audiobooks. */
  duration: number | null;
  /** Pages, PDFs. */
  pages: number | null;
  /** The format the apps open: epub, pdf, or audio. Null: download only (mobi, azw3…). */
  format: string | null;
  files: { index: number; name: string; format: string; size: number; duration: number | null }[];
  chapters: AudioChapter[];
  added_at: string;
  /** Folder from the library ("Matt Dinniman/A Parade of Horribles"), for admins. */
  folder: string;
};

const SKIP_DIR = /^(\.|@eaDir$|#recycle$|#snapshot$|\$RECYCLE\.BIN$|System Volume Information$|lost\+found$)/i;
const COVER = /^(cover|folder|poster)\.(jpe?g|png|webp|gif|avif)$/i;
const DISC = /^(cd|disc|disk|part|teil|volume|vol)[\s._-]*\d+\b/i;
const KEEP_GONE_DAYS = 30;
const MAX_DEPTH = 6;
/** Genres that make a book 18+. */
export const ADULT_GENRE = /\b(erotica|erotic|smut|adult fiction \(18\+\)|18\+|hentai)\b/i;

/** Lets the server answer requests between two pieces of a long scan. */
const breather = () => new Promise<void>((r) => setImmediate(r));

function json<T>(s: string | null, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

const ext = (name: string) => name.toLowerCase().split('.').pop() ?? '';
const stemOf = (name: string) => name.replace(/\.[^.]+$/, '');

/** "The Dungeon Anarchist's Cookbook (2021)" -> title + year. */
function splitYear(name: string): { title: string; year?: string } {
  const m = /^(.*?)\s*[([](\d{4})[)\]]\s*$/.exec(name);
  return m ? { title: m[1].trim(), year: m[2] } : { title: name.trim() };
}

/** Folder or file names into something readable: dots and underscores in scene names become spaces. */
function tidy(name: string): string {
  let s = name;
  if (!/\s/.test(s) && /[._]/.test(s)) s = s.replace(/[._]+/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

type Unit = {
  folder: string;
  stem: string;
  kind: BookKind;
  /** Paths from the folder. */
  files: { name: string; st: Stats }[];
  /** Sidecar files in the folder (metadata.json, *.opf, desc.txt, reader.txt, cover.*). */
  side: { name: string; st: Stats }[];
};

export type BookStatus = { running: boolean; started_at: string | null; finished_at: string | null; error: string | null; books: number; changed: number };

export type BooksOptions = {
  db: Db;
  /** Called after a scan changed something (chaptarr.ts looks the new books up). */
  onChange?: (ids: number[]) => void;
};

export class Books {
  db: Db;
  status: BookStatus = { running: false, started_at: null, finished_at: null, error: null, books: 0, changed: 0 };
  private onChange?: (ids: number[]) => void;
  private scanning: Promise<BookStatus> | null = null;
  private again = false;
  private generation = 0;
  private cache: { generation: number; list: Book[]; byId: Map<number, Book> } | null = null;

  constructor(opts: BooksOptions) {
    this.db = opts.db;
    this.onChange = opts.onChange;
  }

  libraries(): LibraryRow[] {
    return this.db.prepare("SELECT id, path, kind, added_at FROM libraries WHERE removed_at IS NULL AND kind = 'books' ORDER BY id").all() as LibraryRow[];
  }

  touch(): void {
    this.generation++;
  }

  get busy(): boolean {
    return !!this.scanning;
  }

  async idle(): Promise<void> {
    while (this.scanning) await this.scanning.catch(() => undefined);
  }

  /** Scans every book library (one scan at a time; a call during a scan runs one more after it). */
  scan(): Promise<BookStatus> {
    if (this.scanning) {
      this.again = true;
      return this.scanning;
    }
    this.scanning = (async () => {
      do {
        this.again = false;
        await this.runScan();
      } while (this.again);
      return this.status;
    })().finally(() => (this.scanning = null));
    return this.scanning;
  }

  private async runScan(): Promise<void> {
    const st = this.status;
    st.running = true;
    st.started_at = nowIso();
    st.error = null;
    st.books = 0;
    st.changed = 0;
    const changed: number[] = [];
    try {
      for (const lib of this.libraries()) {
        const units: Unit[] = [];
        try {
          await readdir(lib.path);
        } catch (e) {
          st.error = `Can't read ${lib.path}: ${(e as Error).message}`;
          continue; // an unreachable library hides nothing
        }
        await this.walk(lib.path, '', 0, units);
        st.books += units.length;
        const seen = new Set<number>();
        // gone first, so a renamed folder finds its book (and id) again below
        const keys = new Set(units.map((u) => `${u.folder}\0${u.kind}\0${u.stem}`));
        const now = nowIso();
        for (const r of this.db.prepare('SELECT id, folder, kind, stem FROM books WHERE library_id = ? AND gone_at IS NULL').all(lib.id) as Pick<
          BookRow,
          'id' | 'folder' | 'kind' | 'stem'
        >[]) {
          if (keys.has(`${r.folder}\0${r.kind}\0${r.stem}`)) continue;
          this.db.prepare('UPDATE books SET gone_at = ?, signature = NULL WHERE id = ?').run(now, r.id);
          changed.push(r.id);
        }
        for (const u of units) {
          try {
            const id = await this.readUnit(lib, u);
            if (id !== null) {
              changed.push(id);
              seen.add(id);
            }
          } catch (e) {
            console.error(`Scan of ${join(lib.path, u.folder, u.stem)} failed:`, e);
          }
          await breather();
        }
      }
      const before = new Date(Date.now() - KEEP_GONE_DAYS * 86_400_000).toISOString();
      this.db.prepare('DELETE FROM books WHERE gone_at IS NOT NULL AND gone_at < ?').run(before);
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

  /** Finds the books under `rel` (a folder of the library). */
  private async walk(root: string, rel: string, depth: number, out: Unit[]): Promise<void> {
    const dir = join(root, rel);
    let listing: Dirent[];
    try {
      listing = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    listing.sort((a, b) => naturalCompare(a.name, b.name));
    const audio: { name: string; st: Stats }[] = [];
    const ebooks: { name: string; st: Stats }[] = [];
    const side: { name: string; st: Stats }[] = [];
    const dirs: string[] = [];
    for (let i = 0; i < listing.length; i++) {
      if (i > 0 && i % 64 === 0) await breather();
      const e = listing[i];
      if (e.name.startsWith('.') || /\.(part|tmp|!qb)$/i.test(e.name)) continue;
      const p = join(dir, e.name);
      let st: Stats;
      try {
        st = await stat(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (!SKIP_DIR.test(e.name)) dirs.push(e.name);
      } else if (st.isFile()) {
        if (AUDIO_EXT.test(e.name)) audio.push({ name: e.name, st });
        else if (EBOOK_EXT.test(e.name)) ebooks.push({ name: e.name, st });
        else if (/^(metadata\.json|.*\.opf|desc\.txt|reader\.txt)$/i.test(e.name) || COVER.test(e.name)) side.push({ name: e.name, st });
      }
    }
    // disc folders ("CD 1", "Disc 2") of a book: their audio is the book's when the folder has none of its own
    const discs = dirs.filter((d) => DISC.test(d));
    const discAudio: { name: string; st: Stats }[] = [];
    if (discs.length) {
      for (const d of discs) {
        try {
          const discEntries = (await readdir(join(dir, d), { withFileTypes: true })).sort((a, b) => naturalCompare(a.name, b.name));
          for (let i = 0; i < discEntries.length; i++) {
            if (i > 0 && i % 64 === 0) await breather();
            const e = discEntries[i];
            if (!e.isFile() || !AUDIO_EXT.test(e.name) || e.name.startsWith('.')) continue;
            try {
              discAudio.push({ name: `${d}/${e.name}`, st: await stat(join(dir, d, e.name)) });
            } catch {
              // vanished meanwhile: skipped
            }
          }
        } catch {
          // unreadable disc folder: skipped
        }
        await breather();
      }
    }
    const allAudio = [...audio, ...discAudio];
    if (allAudio.length) out.push({ folder: rel || '.', stem: '', kind: 'audiobook', files: allAudio, side });
    if (ebooks.length) {
      const byStem = new Map<string, { name: string; st: Stats }[]>();
      for (const f of ebooks) {
        const k = stemOf(f.name);
        byStem.set(k, [...(byStem.get(k) ?? []), f]);
      }
      // one book in the folder (any formats): it is the folder's; several: one book per file name
      const single = byStem.size === 1;
      for (const [stem, files] of byStem) out.push({ folder: rel || '.', stem: single ? '' : stem, kind: 'ebook', files, side: single ? side : [] });
    }
    if (depth >= MAX_DEPTH) return;
    for (const d of dirs) {
      if (allAudio.length && discs.includes(d)) continue;
      await this.walk(root, rel ? `${rel}/${d}` : d, depth + 1, out);
      await breather();
    }
  }

  /** Reads one book when its files changed. Returns its id when something changed, else null. */
  private async readUnit(lib: LibraryRow, u: Unit): Promise<number | null> {
    const sig = createHash('sha1');
    for (const f of [...u.files, ...u.side]) sig.update(`${f.name}\0${f.st.size}\0${Math.floor(f.st.mtimeMs)}\n`);
    const signature = sig.digest('hex');
    let row = this.db.prepare('SELECT * FROM books WHERE library_id = ? AND folder = ? AND kind = ? AND stem = ?').get(lib.id, u.folder, u.kind, u.stem) as
      BookRow | undefined;
    if (row && row.signature === signature && !row.gone_at) return null;
    const dir = join(lib.path, u.folder === '.' ? '' : u.folder);
    const contentKey = createHash('sha1')
      .update(
        u.files
          .map((f) => `${basename(f.name)}:${f.st.size}`)
          .sort()
          .join('\n'),
      )
      .digest('hex');
    const read = await this.readDetails(dir, u);
    const now = nowIso();
    return tx(this.db, () => {
      if (!row) {
        // the same files seen before under another folder: keep that book's id (and everyone's place in it)
        const moved = this.db
          .prepare('SELECT * FROM books WHERE content_key = ? AND kind = ? AND gone_at IS NOT NULL ORDER BY gone_at DESC LIMIT 1')
          .get(contentKey, u.kind) as BookRow | undefined;
        if (moved) {
          this.db.prepare('UPDATE books SET library_id = ?, folder = ?, stem = ?, gone_at = NULL WHERE id = ?').run(lib.id, u.folder, u.stem, moved.id);
          row = { ...moved, library_id: lib.id, folder: u.folder, stem: u.stem, gone_at: null };
        }
      }
      const added = new Date(Math.min(Math.max(...u.files.map((f) => f.st.mtimeMs)), Date.now())).toISOString();
      if (!row) {
        const r = this.db
          .prepare(
            `INSERT INTO books (library_id, folder, stem, kind, title, facts, files, chapters, cover, content_key, signature, added_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            lib.id,
            u.folder,
            u.stem,
            u.kind,
            read.title,
            JSON.stringify(read.facts),
            JSON.stringify(read.files),
            JSON.stringify(read.chapters),
            read.cover ? JSON.stringify(read.cover) : null,
            contentKey,
            signature,
            added < now ? added : now,
          );
        return Number(r.lastInsertRowid);
      }
      this.db
        .prepare('UPDATE books SET title = ?, facts = ?, files = ?, chapters = ?, cover = ?, content_key = ?, signature = ?, gone_at = NULL WHERE id = ?')
        .run(
          read.title,
          JSON.stringify(read.facts),
          JSON.stringify(read.files),
          JSON.stringify(read.chapters),
          read.cover ? JSON.stringify(read.cover) : null,
          contentKey,
          signature,
          row.id,
        );
      return row.id;
    });
  }

  /** Details, files in reading order, chapters and cover of one book. */
  private async readDetails(dir: string, u: Unit): Promise<{ title: string; facts: Facts; files: BookFile[]; chapters: AudioChapter[]; cover: CoverRef | null }> {
    const parts = u.folder === '.' ? [] : u.folder.split('/');
    const folderName = parts[parts.length - 1] ?? '';
    const authorFolder = parts.length >= 2 ? parts[parts.length - 2] : null;
    // 1. files next to the book
    let local: Facts = {};
    let cover: CoverRef | null = null;
    for (const s of u.side) {
      const p = join(dir, s.name);
      try {
        if (/^metadata\.json$/i.test(s.name)) local = { ...parseAbsJson(await readFile(p, 'utf8')), ...local };
        else if (/\.opf$/i.test(s.name)) local = { ...parseOpf(await readFile(p, 'utf8')), ...local };
        else if (/^desc\.txt$/i.test(s.name)) local.description ??= (await readFile(p, 'utf8')).trim() || undefined;
        else if (/^reader\.txt$/i.test(s.name)) {
          const n = (await readFile(p, 'utf8')).trim();
          if (n) local.narrators ??= [n];
        } else if (COVER.test(s.name)) cover ??= { file: s.name };
      } catch {
        // unreadable sidecar: skipped
      }
    }
    delete (local as { cover_href?: string }).cover_href;
    // 2. the book's own details
    let own: Facts = {};
    const files: BookFile[] = [];
    const chapters: AudioChapter[] = [];
    if (u.kind === 'ebook') {
      const order = (n: string) => ['epub', 'pdf', 'azw3', 'mobi', 'azw', 'fb2', 'cbz', 'txt'].indexOf(ext(n));
      const sorted = [...u.files].sort((a, b) => order(a.name) - order(b.name));
      for (const f of sorted) files.push({ name: f.name, format: ext(f.name), size: f.st.size, mtime: Math.floor(f.st.mtimeMs), duration: null, title: null });
      for (const f of sorted) {
        try {
          if (ext(f.name) === 'epub') {
            const e = readEpub(join(dir, f.name));
            own = { ...e.facts, ...own };
            if (e.cover && !cover) cover = { file: f.name, entry: e.cover };
          } else if (ext(f.name) === 'pdf') {
            own = { ...readPdf(join(dir, f.name)), ...own };
          }
        } catch {
          // a damaged file is still listed
        }
      }
    } else {
      const probed: { f: { name: string; st: Stats }; p: ReturnType<typeof probeAudio> }[] = [];
      for (let i = 0; i < u.files.length; i++) {
        if (i > 0 && i % 8 === 0) await breather();
        const f = u.files[i];
        let p: ReturnType<typeof probeAudio> = { duration: null, tags: {}, chapters: [], picture: null };
        try {
          p = probeAudio(join(dir, f.name));
        } catch {
          // unreadable: no tags
        }
        probed.push({ f, p });
      }
      // reading order: disc + track numbers when every file has a different one, else the file names
      const nums = probed.map(({ p }) => (p.tags.disc ?? 0) * 10_000 + (p.tags.track ?? 0));
      const byTrack = probed.every(({ p }) => p.tags.track) && new Set(nums).size === nums.length;
      const order = probed.map((x, i) => ({ ...x, n: nums[i] })).sort((a, b) => (byTrack ? a.n - b.n : 0) || naturalCompare(a.f.name, b.f.name));
      let clock = 0;
      order.forEach(({ f, p }, i) => {
        files.push({ name: f.name, format: ext(f.name), size: f.st.size, mtime: Math.floor(f.st.mtimeMs), duration: p.duration, title: p.tags.title ?? null });
        if (p.chapters.length) for (const c of p.chapters) chapters.push({ title: c.title, start: clock + c.start, file: i, offset: c.start });
        else if (order.length > 1) chapters.push({ title: p.tags.title ?? tidy(stemOf(basename(f.name))), start: clock, file: i, offset: 0 });
        clock += p.duration ?? 0;
        if (p.picture && !cover) cover = { file: f.name, picture: p.picture };
      });
      const first = order[0]?.p.tags ?? {};
      own = audioFacts(first, order.length > 1);
      // titles of one-file-per-chapter books often all carry the same book title: name them by file then
      const titles = chapters.map((c) => c.title);
      if (order.length > 1 && new Set(titles).size === 1 && titles.length > 1)
        chapters.forEach((c, i) => (c.title = tidy(stemOf(basename(files[c.file].name))) || `Chapter ${i + 1}`));
      dedupeChapterTitles(chapters);
    }
    // 3. the folders: "<Author>/<Title>[ - Narrator]"
    const facts: Facts = { ...own, ...local };
    for (const k of Object.keys(own) as (keyof Facts)[]) if (local[k] === undefined && own[k] !== undefined) (facts as Record<string, unknown>)[k] = own[k];
    const fromFolder = splitYear(folderName);
    let folderTitle = u.stem ? tidy(u.stem) : fromFolder.title ? tidy(fromFolder.title) : '';
    const narrator = facts.narrators?.[0];
    if (!u.stem && narrator && folderTitle.toLowerCase().endsWith(` - ${narrator.toLowerCase()}`)) folderTitle = folderTitle.slice(0, -(narrator.length + 3));
    if (!facts.authors?.length && authorFolder && !SKIP_DIR.test(authorFolder)) facts.authors = [authorFolder];
    if (!facts.year && fromFolder.year) facts.year = fromFolder.year;
    if (facts.genres?.some((g) => ADULT_GENRE.test(g))) facts.adult = true;
    const fileTitle = files[0] ? tidy(stemOf(basename(files[0].name))) : 'Untitled';
    const title = facts.title || folderTitle || fileTitle;
    return { title, facts, files, chapters, cover };
  }

  // ------------------------------------------------------------------ reading

  private build() {
    if (this.cache?.generation === this.generation) return this.cache;
    const rows = this.db
      .prepare("SELECT b.* FROM books b JOIN libraries l ON l.id = b.library_id WHERE b.gone_at IS NULL AND l.removed_at IS NULL AND l.kind = 'books'")
      .all() as BookRow[];
    const list = rows.map((r) => toBook(r));
    list.sort((a, b) => compareTitles(a.title, b.title));
    this.cache = { generation: this.generation, list, byId: new Map(list.map((b) => [b.id, b])) };
    return this.cache;
  }

  all(): Book[] {
    return this.build().list;
  }

  byId(id: number): Book | null {
    return this.build().byId.get(id) ?? null;
  }

  /** The book's folder on disk, its files and where the cover is. */
  where(id: number): { dir: string; rel: string; libraryPath: string; files: BookFile[]; cover: CoverRef | null; extra: Extra | null } | null {
    const r = this.db
      .prepare('SELECT b.folder, b.files, b.cover, b.extra, l.path FROM books b JOIN libraries l ON l.id = b.library_id WHERE b.id = ? AND b.gone_at IS NULL')
      .get(id) as { folder: string; files: string; cover: string | null; extra: string | null; path: string } | undefined;
    if (!r) return null;
    return {
      dir: join(r.path, r.folder === '.' ? '' : r.folder),
      rel: r.folder === '.' ? '' : r.folder,
      libraryPath: r.path,
      files: json<BookFile[]>(r.files, []),
      cover: json<CoverRef | null>(r.cover, null),
      extra: json<Extra | null>(r.extra, null),
    };
  }

  /** A file of a book on disk (path checked to stay inside the book's folder). */
  filePath(id: number, index: number): { path: string; name: string; size: number } | null {
    const w = this.where(id);
    const f = w?.files[index];
    if (!w || !f) return null;
    const p = join(w.dir, f.name);
    if (relative(w.dir, p).startsWith('..') || !existsSync(p)) return null;
    return { path: p, name: f.name, size: statSync(p).size };
  }

  /** Every file of every book, from its library folder ("Author/Title/file.epub"), for matching with Chaptarr. */
  relativeFiles(): { id: number; kind: BookKind; library: string; rel: string[] }[] {
    return (
      this.db
        .prepare(
          "SELECT b.id, b.kind, b.folder, b.files, l.path FROM books b JOIN libraries l ON l.id = b.library_id WHERE b.gone_at IS NULL AND l.kind = 'books' AND l.removed_at IS NULL",
        )
        .all() as { id: number; kind: BookKind; folder: string; files: string; path: string }[]
    ).map((r) => ({
      id: r.id,
      kind: r.kind,
      library: r.path,
      rel: json<BookFile[]>(r.files, []).map((f) => (r.folder === '.' ? f.name : `${r.folder}/${f.name}`)),
    }));
  }

  setExtra(id: number, extra: Extra | null): void {
    this.db.prepare('UPDATE books SET extra = ? WHERE id = ?').run(extra ? JSON.stringify(extra) : null, id);
    this.touch();
  }

  /** Our books by Chaptarr's id for them (matched by file path when it was synced). */
  byChaptarrId(): Map<number, number> {
    const rows = this.db.prepare("SELECT id, json_extract(extra, '$.chaptarr_id') AS cid FROM books WHERE json_extract(extra, '$.chaptarr_id') IS NOT NULL").all() as { id: number; cid: number }[];
    return new Map(rows.map((r) => [Number(r.cid), r.id]));
  }

  counts(): { ebooks: number; audiobooks: number } {
    const n = (kind: BookKind) => this.all().filter((b) => b.kind === kind).length;
    return { ebooks: n('ebook'), audiobooks: n('audiobook') };
  }
}

function audioFacts(t: AudioTags, manyFiles: boolean): Facts {
  const f: Facts = {};
  // one file: its title is the book's; many: the album is
  const title = manyFiles ? (t.album ?? undefined) : (t.album ?? t.title);
  if (title) f.title = title;
  const author = t.album_artist ?? t.artist;
  if (author) f.authors = splitNames(author);
  const narrator = t.narrator ?? (t.composer && t.composer !== author ? t.composer : undefined);
  if (narrator) f.narrators = splitNames(narrator);
  if (t.year && /\d{4}/.test(t.year)) f.year = /\d{4}/.exec(t.year)![0];
  if (t.genre)
    f.genres = t.genre
      .split(/[;,/]/)
      .map((g) => g.trim())
      .filter(Boolean);
  if (t.description) f.description = t.description;
  return f;
}

function splitNames(s: string): string[] {
  return s
    .split(/\s*(?:;|,|&|\band\b|\/)\s*/i)
    .map((x) => x.trim())
    .filter(Boolean);
}

function dedupeChapterTitles(chapters: AudioChapter[]): void {
  for (const c of chapters) c.title = c.title.replace(/\s+/g, ' ').trim() || 'Chapter';
}

function toBook(r: BookRow): Book {
  const facts = json<Facts>(r.facts, {});
  const extra = json<Extra | null>(r.extra, null);
  const files = json<BookFile[]>(r.files, []);
  // Chaptarr's details fill in what the folder doesn't say; the folder's own files win
  const f: Facts = { ...(extra ?? {}), ...facts };
  if (extra?.title && !facts.title) f.title = extra.title;
  if (extra?.description && !facts.description) f.description = extra.description;
  if (extra?.series && !facts.series) {
    f.series = extra.series;
    f.series_index = extra.series_index;
  }
  if (extra?.narrators?.length && !facts.narrators?.length) f.narrators = extra.narrators;
  if (extra?.genres?.length && !facts.genres?.length) f.genres = extra.genres;
  const title = (extra?.title && !facts.title ? extra.title : r.title) || r.title;
  const duration = r.kind === 'audiobook' && files.length && files.every((x) => x.duration) ? files.reduce((a, x) => a + (x.duration ?? 0), 0) : null;
  const readable = r.kind === 'audiobook' ? 'audio' : (files.find((x) => READABLE.test(x.name))?.format ?? null);
  const adult = !!f.adult || (f.genres ?? []).some((g) => ADULT_GENRE.test(g));
  return {
    id: r.id,
    kind: r.kind,
    title,
    subtitle: f.subtitle ?? null,
    authors: f.authors ?? [],
    narrators: f.narrators ?? [],
    series: f.series ?? null,
    series_index: typeof f.series_index === 'number' ? f.series_index : null,
    year: f.year ?? (extra?.release_date ? extra.release_date.slice(0, 4) : null),
    published: f.published ?? null,
    publisher: f.publisher ?? null,
    description: f.description ?? null,
    language: f.language ?? null,
    isbn: f.isbn ?? null,
    asin: f.asin ?? null,
    genres: f.genres ?? [],
    adult,
    cover: r.cover || extra?.cover_cached ? `/api/books/${r.id}/cover` : null,
    duration,
    pages: f.pages ?? null,
    format: readable,
    files: files.map((x, index) => ({ index, name: basename(x.name), format: x.format, size: x.size, duration: x.duration })),
    chapters: json<AudioChapter[]>(r.chapters, []),
    added_at: r.added_at,
    folder: r.folder,
  };
}

export { IMAGE_EXT };
export type { AudioMark };
