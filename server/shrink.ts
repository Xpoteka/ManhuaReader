/**
 * Smaller copies of pictures, made by the server and kept on its disk (1.25.0).
 *
 * The apps keep what they load on the phone, so every byte a picture doesn't need costs twice: once on
 * the connection, once in the phone's storage. A cover in a list is shown 100 to 170 points wide, yet a
 * cover taken from a chapter file is the chapter's first page, often 800 pixels wide and half a megabyte;
 * on mobile data or a slow Wi-Fi a page doesn't need to be the scan's full 1,080 pixels and 90 % JPEG.
 *
 * So the server makes the copy that is asked for (a width, and a quality: "lite" for slow connections)
 * with libvips compiled to WebAssembly (wasm-vips: no native code, the same file on every machine; in a
 * worker thread, shrinkworker.ts, so the server answers everything else meanwhile) and
 * keeps it in <data>/shrunk for good: server storage is cheap, the phone's is not. A copy that would not
 * be smaller than the picture itself is not kept; the picture is sent instead.
 *
 * Speed comes first. A copy is made at most once (two requests for it wait for the same work), the
 * copies somebody looks at go first, then those a phone loads ahead (`Purpose: prefetch`), then those the
 * server makes ahead of time (covers, the next pages of a chapter), and a request never waits more than a
 * moment: when the copy isn't there in time the picture itself is sent (and the copy is still made, for
 * the next time). Without wasm-vips (it failed to load) every request gets the picture itself, as before.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

/** What a copy should be: at most this many pixels wide, at this WebP quality (1-100). */
export type Want = { width: number; quality: number; cover?: boolean };

/** A copy on the disk, or 'original' when the picture itself is to be sent. */
export type Shrunk = { path: string; type: 'image/webp'; size: number; key: string } | 'original';

/** The cover sizes the apps may ask for (`?size=`), as wide as the pictures the sites keep: 100, 230, 480. */
export const COVER_WIDTH = { s: 100, m: 230, l: 480 } as const;
export type CoverSize = keyof typeof COVER_WIDTH;
/** All of them, as the hint the apps get with a cover's path. */
export const COVER_SIZES = 'lms';
/** Covers are small: a good quality costs few bytes. */
export const COVER_QUALITY = 82;

/** Page widths the apps may ask for: a few steps, so that phones share copies. */
export const PAGE_WIDTHS = [480, 720, 1080, 1440] as const;
/** Pages made ahead after the one asked for: most of a chapter (a webtoon chapter has 10 to 60 tall pages). */
export const AHEAD_PAGES = 12;
/** Page quality: as sent normally (only narrower), and for slow connections ("lite"). */
export const PAGE_QUALITY = { normal: 82, lite: 58 } as const;

/** The step for a page shown `px` pixels wide: the smallest that is at least that wide. */
export function pageWidth(px: number): number {
  for (const w of PAGE_WIDTHS) if (w >= px) return w;
  return PAGE_WIDTHS[PAGE_WIDTHS.length - 1];
}

/** How long a request waits for its copy before the picture itself is sent instead (ms). */
const WAIT_MS = { cover: 1_500, page: 4_000 };
/** The same for a page a phone loads ahead: nobody looks at it yet. */
const WAIT_AHEAD_MS = 20_000;
/** A copy made ahead of time leaves the line free this long after it, so a request never queues behind many. */
const IDLE_GAP_MS = 30;

/**
 * The line is bounded (1.34.0): past this many waiting copies, copies made ahead of time are skipped,
 * and past twice as many a request gets the picture itself at once. Nothing is lost: a skipped copy is
 * made the next time somebody asks for it.
 */
export const MAX_LINE = 200;
/** How much the copies may take on the disk by default (MANHUAREADER_SHRUNK_MAX_MB); the oldest go first. */
export const DEFAULT_BUDGET_BYTES = 4 * 1024 * 1024 * 1024;
/** A copy used again is marked as used at most this often (its file time is what the clean-up goes by). */
const TOUCH_AFTER_MS = 24 * 3600_000;

/** Picture types libvips reads here (no HEIF/AVIF, no animation: those go as they are). */
const READS = /^image\/(jpeg|png|webp|bmp|tiff)$/;

/** Makes a copy: the WebP bytes. `close` ends the work behind it. */
export type Convert = ((data: Buffer, want: Want) => Promise<Uint8Array>) & { close?: () => Promise<void> };

/** Ranks in the line: somebody looks at it now; a phone loads it ahead; the server makes it ahead. */
export type Rank = 'now' | 'soon' | 'idle';
const ORDER: Record<Rank, number> = { now: 0, soon: 1, idle: 2 };

/** wasm-vips in a worker thread (shrinkworker.ts). Rejects when it can't be loaded there. */
function workerConvert(): Convert {
  let ready: Promise<Worker> | null = null;
  let next = 0;
  const pending = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>();
  const start = () =>
    new Promise<Worker>((resolve, reject) => {
      const w = new Worker(new URL('./shrinkworker.ts', import.meta.url));
      w.unref();
      w.on('message', (m: { ready?: boolean; failed?: string; id?: number; out?: Uint8Array; error?: string }) => {
        if (m.ready) return resolve(w);
        if (m.failed) return reject(new Error(m.failed));
        const p = pending.get(m.id!);
        if (!p) return;
        pending.delete(m.id!);
        if (m.out) p.resolve(m.out);
        else p.reject(new Error(m.error ?? 'failed'));
      });
      w.on('error', (e) => {
        reject(e);
        for (const p of pending.values()) p.reject(e);
        pending.clear();
        ready = null; // started again for the next picture
      });
    });
  const convert: Convert = async (data, want) => {
    ready ??= start();
    const w = await ready.catch((e: Error) => {
      throw new Error(`wasm-vips could not be loaded: ${e.message}`);
    });
    const id = ++next;
    return new Promise<Uint8Array>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ id, data, width: want.width, quality: want.quality, cover: want.cover });
    });
  };
  convert.close = async () => {
    const was = ready;
    ready = null;
    if (was) await was.then((w) => w.terminate()).catch(() => {});
  };
  return convert;
}

type Job = { key: string; want: Want; source: () => Buffer | null; rank: Rank; done: (r: Shrunk) => void };

export class Shrinker {
  readonly dir: string;
  /** Turned off (no wasm-vips, or the tests that check the pictures themselves). */
  enabled: boolean;
  private line: Job[] = [];
  private working = false;
  private waiting = new Map<string, Promise<Shrunk>>();
  private quiet: boolean;
  private convert: Convert;
  /** Copies made, and pictures sent as they are because no copy was smaller (for the admin's numbers and the tests). */
  made = 0;
  kept = 0;
  /** Copies skipped because the line was full. */
  skipped = 0;
  /** The most the copies may take on the disk (bytes). */
  budget: number;
  private pruning: Promise<number> | null = null;

  /** `convert` stands in for wasm-vips (tests). */
  constructor(opts: { dataDir: string; enabled?: boolean; quiet?: boolean; convert?: Convert; budgetBytes?: number }) {
    this.dir = join(opts.dataDir, 'shrunk');
    this.enabled = opts.enabled ?? true;
    this.quiet = !!opts.quiet;
    this.convert = opts.convert ?? workerConvert();
    this.budget = opts.budgetBytes ?? DEFAULT_BUDGET_BYTES;
  }

  /**
   * Keeps the copies under the budget: when they take more, the least recently used go (by file time)
   * until they take at most nine tenths of it. Returns how many were taken away. Reads the folder
   * without holding the server up; one clean-up at a time.
   */
  prune(): Promise<number> {
    this.pruning ??= this.pruneNow().finally(() => (this.pruning = null));
    return this.pruning;
  }

  private async pruneNow(): Promise<number> {
    const files: { path: string; size: number; at: number }[] = [];
    let total = 0;
    let subs: string[];
    try {
      subs = await readdir(this.dir);
    } catch {
      return 0;
    }
    for (const sub of subs) {
      let names: string[];
      try {
        names = await readdir(join(this.dir, sub));
      } catch {
        continue;
      }
      for (const name of names) {
        const path = join(this.dir, sub, name);
        try {
          const st = await stat(path);
          if (!st.isFile()) continue;
          files.push({ path, size: st.size, at: st.mtimeMs });
          total += st.size;
        } catch {
          // gone meanwhile
        }
      }
    }
    if (total <= this.budget) return 0;
    files.sort((a, b) => a.at - b.at);
    let removed = 0;
    for (const f of files) {
      if (total <= this.budget * 0.9) break;
      try {
        await unlink(f.path);
        total -= f.size;
        removed++;
      } catch {
        // gone meanwhile
      }
    }
    if (!this.quiet && removed) console.log(`Smaller pictures: took ${removed} old copies away to stay under ${Math.round(this.budget / 1024 / 1024)} MB`);
    return removed;
  }

  private file(key: string, want: Want): { path: string; mark: string; id: string } {
    const id = createHash('sha1').update(`${key}|${want.width}|${want.quality}${want.cover ? '|cover' : ''}`).digest('hex');
    const sub = join(this.dir, id.slice(0, 2));
    return { path: join(sub, `${id}.webp`), mark: join(sub, `${id}.same`), id };
  }

  /** The copy, when it was made before (or 'original' when it was no smaller), else null. */
  find(key: string, want: Want): Shrunk | null {
    const f = this.file(key, want);
    try {
      const st = statSync(f.path);
      if (Date.now() - st.mtimeMs > TOUCH_AFTER_MS) {
        try {
          utimesSync(f.path, new Date(), new Date()); // used: the clean-up keeps it longer
        } catch {
          // read-only or gone: no matter
        }
      }
      return { path: f.path, type: 'image/webp', size: st.size, key: f.id.slice(0, 16) };
    } catch {
      return existsSync(f.mark) ? 'original' : null;
    }
  }

  /**
   * The copy of the picture named `key` (a name that changes when the picture does) that `want` asks for.
   * `source` reads the picture, only when the copy has to be made. Waits a moment at most (`kind`): when
   * the copy isn't there by then, 'original', and the copy is still made for the next time. `ahead`: a
   * phone loads it ahead of time (nobody looks at it yet): it goes after the ones being looked at, and
   * waits longer, since nobody waits for it.
   */
  async get(key: string, type: string, want: Want, source: () => Buffer | null, kind: 'cover' | 'page', ahead = false): Promise<Shrunk> {
    if (!this.enabled || !READS.test(type)) return 'original';
    const found = this.find(key, want);
    if (found) return found;
    const work = this.make(key, want, source, ahead ? 'soon' : 'now');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<Shrunk>((resolve) => {
      timer = setTimeout(() => resolve('original'), ahead ? WAIT_AHEAD_MS : WAIT_MS[kind]);
    });
    try {
      return await Promise.race([work, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Makes a copy ahead of time, after the ones somebody waits for. */
  ahead(key: string, type: string, want: Want, source: () => Buffer | null): void {
    if (!this.enabled || !READS.test(type) || this.find(key, want)) return;
    void this.make(key, want, source, 'idle');
  }

  /** Stops the worker (the server stops). */
  async close(): Promise<void> {
    this.enabled = false;
    for (const j of this.line.splice(0)) j.done('original');
    await this.convert.close?.();
  }

  /** How many copies wait to be made. */
  get pending(): number {
    return this.line.length;
  }

  private make(key: string, want: Want, source: () => Buffer | null, rank: Rank): Promise<Shrunk> {
    const f = this.file(key, want);
    const had = this.waiting.get(f.id);
    if (had) {
      // somebody asks for one that waits further back: it moves up
      const job = this.line.find((j) => j.key === key && j.want.width === want.width && j.want.quality === want.quality && !!j.want.cover === !!want.cover);
      if (job && ORDER[rank] < ORDER[job.rank]) {
        this.line.splice(this.line.indexOf(job), 1);
        job.rank = rank;
        this.enqueue(job);
      }
      return had;
    }
    // a full line: nothing more ahead of time, and past twice as many not even what is asked for
    if (this.line.length >= (rank === 'idle' ? MAX_LINE : MAX_LINE * 2)) {
      this.skipped++;
      return Promise.resolve('original');
    }
    const p = new Promise<Shrunk>((done) => this.enqueue({ key, want, source, rank, done })).finally(() => this.waiting.delete(f.id));
    this.waiting.set(f.id, p);
    void this.work();
    return p;
  }

  /** In the line after those of the same rank or before it. */
  private enqueue(job: Job): void {
    const at = this.line.findIndex((j) => ORDER[j.rank] > ORDER[job.rank]);
    this.line.splice(at < 0 ? this.line.length : at, 0, job);
  }

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      while (this.line.length) {
        const job = this.line.shift()!;
        let result: Shrunk = 'original';
        try {
          result = await this.run(job);
        } catch (e) {
          const message = (e as Error).message;
          if (message.startsWith('wasm-vips')) {
            if (!this.quiet) console.error(`Smaller pictures are off: ${message}`);
            this.off();
          } else if (!this.quiet) console.error(`Could not make a smaller copy of ${job.key}:`, message);
        }
        job.done(result);
        if (job.rank === 'idle' && this.line.length && this.line[0].rank === 'idle') await new Promise((r) => setTimeout(r, IDLE_GAP_MS));
      }
    } finally {
      this.working = false;
    }
  }

  /** wasm-vips can't be loaded: every picture goes as it is from now on. */
  private off(): void {
    this.enabled = false;
    for (const j of this.line.splice(0)) j.done('original');
  }

  private async run(job: Job): Promise<Shrunk> {
    const data = job.source();
    if (!data?.length) return 'original';
    const f = this.file(job.key, job.want);
    mkdirSync(join(f.path, '..'), { recursive: true });
    const out = await this.convert(data, job.want);
    // a copy that saves less than a tenth isn't worth a second file: the picture itself is sent
    if (out.length >= data.length * 0.9) {
      writeFileSync(f.mark, '');
      this.kept++;
      return 'original';
    }
    const tmp = `${f.path}.${process.pid}.tmp`;
    writeFileSync(tmp, out);
    renameSync(tmp, f.path);
    this.made++;
    if (this.made % 500 === 0) void this.prune();
    return { path: f.path, type: 'image/webp', size: out.length, key: f.id.slice(0, 16) };
  }
}
