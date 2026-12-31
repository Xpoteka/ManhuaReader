/**
 * Smaller copies of pictures, made by the server and kept on its disk (1.25.0 + resilient-reading-paper).
 *
 * Memory-bounded child-process wasm-vips architecture:
 * - Image processing runs in at most ONE short-lived child process (`child_process.fork` with binary
 *   `advanced` serialization, `--max-old-space-size=64`), never two concurrent `worker_threads`.
 * - Because WebAssembly linear memory can grow up to 2 GB and never shrink, isolating `wasm-vips` in a
 *   child process lets the OS reclaim 100% of WASM memory the moment the child recycles or goes idle.
 * - Idle shutdown: after `IDLE_EXIT_MS` (30 s) with no work, the child exits cleanly (0 MB image RAM on idle).
 * - RSS & job recycling: after each job, if the child's RSS crosses its budget (240 MB fast / 280 MB ext)
 *   or job cap, it exits cleanly before the next job runs.
 * - Codec modes: `fast` (`dynamicLibraries: []`), `heif` (`vips-heif.wasm`), `jxl` (`vips-jxl.wasm`).
 *   While `heif` or `jxl` is warm, urgent WebP/analyze jobs reuse it directly (no respawn penalty); switching
 *   codec modes reaps the old child before spawning the new one so two WASM heaps never coexist.
 */
import { type ChildProcess, fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  type CropRect,
  MAX_AVIF_PIXELS,
  MAX_BATCH_PIXELS,
  type OutputFormat,
  shouldStreamBatch,
  WEBP_MAX_DIM,
  type WorkerMode,
} from './shrinkworker.ts';
import type { PageSlice } from './slice.ts';

export { MAX_AVIF_PIXELS, MAX_BATCH_PIXELS, shouldStreamBatch, WEBP_MAX_DIM };
export type { CropRect, OutputFormat, WorkerMode };

/** Reads source image bytes on demand, synchronously or asynchronously off the event loop. */
export type Source = () => Buffer | null | Promise<Buffer | null>;

/** What a copy should be: at most this many pixels wide, quality (1-100), optional vertical slice crop & format. */
export type Want = {
  width: number;
  quality: number;
  cover?: boolean;
  crop?: CropRect;
  format?: OutputFormat;
};

/** A copy on the disk, or 'original' when the picture itself is to be sent. */
export type Shrunk = { path: string; type: string; size: number; key: string } | 'original';

/** Page layout metadata produced by `analyze`: inline ThumbHash and optional gutter-aligned vertical slices. */
export type PageLayout = { thumbhash: string; slices: PageSlice[] | null };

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
/** Page quality tiers: normal (sharp), lite (mobile/slow), ultra (emergency panic / < 150 kB/s). */
export const PAGE_QUALITY = { normal: 82, lite: 58, ultra: 42 } as const;

/** The step for a page shown `px` pixels wide: the smallest that is at least that wide. */
export function pageWidth(px: number): number {
  for (const w of PAGE_WIDTHS) if (w >= px) return w;
  return PAGE_WIDTHS[PAGE_WIDTHS.length - 1];
}

/** Whether a page/slice of these dimensions fits inside the WASM AVIF pixel budget. */
export function canAvif(width: number | null | undefined, height: number | null | undefined, targetWidth: number, crop?: { y: number; h: number }): boolean {
  if (!width || !height || width <= 0 || height <= 0) return true;
  const outW = targetWidth > 0 ? Math.min(width, targetWidth) : width;
  const scale = outW / width;
  const outH = Math.round((crop ? crop.h : height) * scale);
  return outW * outH <= MAX_AVIF_PIXELS;
}

/** Whether a page/slice of these dimensions fits inside WebP's 16,383 px maximum side length. */
export function canWebp(width: number | null | undefined, height: number | null | undefined, targetWidth: number, crop?: { y: number; h: number }): boolean {
  if (!width || !height || width <= 0 || height <= 0) return true;
  const outW = targetWidth > 0 ? Math.min(width, targetWidth) : width;
  const scale = outW / width;
  const outH = Math.round((crop ? crop.h : height) * scale);
  return outW <= WEBP_MAX_DIM && outH <= WEBP_MAX_DIM;
}

/** How long a request waits for its copy before falling back (or 503 on live slice crops) (ms). */
export const WAIT_MS = { cover: 1_500, page: 4_000, crop: 12_000 } as const;
/** The same for a page a phone loads ahead: nobody looks at it yet. */
const WAIT_AHEAD_MS = 20_000;
/** A copy made ahead of time leaves the line free this long after it, so a request never queues behind many. */
export const IDLE_GAP_MS = 30;
/** Background AVIF/JXL jobs pause longer between idle items so NAS CPU and disk stay responsive. */
export const IDLE_EXT_GAP_MS = 250;
/**
 * AVIF copies, which take far longer than WebP ones, are made once nobody has asked for a page for this long
 * (1.52.0 / 1.52.1): one that is being made can't be interrupted, and the page somebody waits for stood behind it.
 */
export const QUIET_MS = 90_000;
/** Consecutive `wasm-vips` boot/load failures before permanently disabling shrinking for the process. */
export const MAX_BOOT_FAILURES = 3;
/** Shut down the idle image child process after this long so WASM memory drops to 0 MB on idle. */
export const DEFAULT_IDLE_EXIT_MS = 30_000;
/** Recycle the child process once its RSS crosses this budget (bytes) so peak container memory stays under 500 MB. */
export const MAX_CHILD_RSS = { fast: 240 * 1024 * 1024, ext: 280 * 1024 * 1024 };
/** Also recycle after this many encodes to bound allocator fragmentation. */
const RECYCLE_AFTER = { fast: 250, ext: 100 };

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

/** Picture types libvips reads here (no animation: GIF goes as it is; AVIF isn't decoded in fast mode). */
export const READS = /^image\/(jpeg|png|webp|bmp|tiff)$/;

/** Whether `Shrinker` can decode, analyze, resize, or crop images of this MIME type. */
export function canRead(type: string): boolean {
  return READS.test(type);
}

const FORMAT_EXT: Record<OutputFormat, string> = { webp: 'webp', avif: 'avif', jxl: 'jxl' };
const FORMAT_MIME: Record<OutputFormat, string> = { webp: 'image/webp', avif: 'image/avif', jxl: 'image/jxl' };

export type ConvertResult = Uint8Array | { out: Uint8Array; type: string };
/** Makes a copy: image bytes (and optional MIME type). `batch` crops multiple slices in one decode; `analyze` computes ThumbHash + slices. */
export type Convert = ((data: Buffer, want: Want) => Promise<ConvertResult>) & {
  batch?: (data: Buffer, want: Omit<Want, 'crop'>, crops: CropRect[]) => Promise<ConvertResult[]>;
  analyze?: (data: Buffer) => Promise<PageLayout | null>;
  close?: () => Promise<void>;
  /** Diagnostic hook for tests: active child process info, or null when exited/idle. */
  workerState?: () => { pid: number | undefined; mode: WorkerMode; rss: number; jobsDone: number } | null;
};

/** Ranks in the line: somebody looks at it now; a phone loads it ahead; the server makes it ahead. */
export type Rank = 'now' | 'soon' | 'idle';
const ORDER: Record<Rank, number> = { now: 0, soon: 1, idle: 2 };

type ActiveChild = {
  child: ChildProcess;
  mode: WorkerMode;
  jobsDone: number;
  rss: number;
  pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>;
  exitPromise: Promise<void>;
};

type WorkerMessage = {
  ready?: boolean;
  failed?: string;
  id?: number;
  out?: Uint8Array;
  type?: string;
  batch?: { out: Uint8Array; type: string }[];
  layout?: PageLayout;
  error?: string;
  rss?: number;
};

export type ChildPoolOptions = {
  idleMs?: number;
  maxRssBytes?: { fast: number; ext: number };
  recycleAfter?: { fast: number; ext: number };
};

function modeFor(format?: OutputFormat): WorkerMode {
  if (format === 'avif') return 'heif';
  if (format === 'jxl') return 'jxl';
  return 'fast';
}

/** Can a child already booted in `have` serve a job needing `need` without respawning? */
function modeHandles(have: WorkerMode, need: WorkerMode): boolean {
  return need === 'fast' || have === need;
}

/**
 * Single-active-child wasm-vips adapter: spawns at most one isolated child process at a time, reaps it
 * cleanly before switching codec modes or recycling on RSS pressure, and exits it when idle.
 */
export function childConvert(opts: ChildPoolOptions = {}): Convert {
  const idleMs = opts.idleMs ?? DEFAULT_IDLE_EXIT_MS;
  const maxRss = opts.maxRssBytes ?? MAX_CHILD_RSS;
  const recycleAfter = opts.recycleAfter ?? RECYCLE_AFTER;
  const workerScript = fileURLToPath(new URL('./shrinkworker.ts', import.meta.url));

  let active: ActiveChild | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let nextId = 0;
  let closed = false;
  let chain: Promise<unknown> = Promise.resolve();

  function clearIdle(): void {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function armIdle(): void {
    clearIdle();
    if (!active || closed || idleMs <= 0) return;
    active.child.unref();
    (active.child as unknown as { channel?: { unref?: () => void } }).channel?.unref?.();
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (active && active.pending.size === 0) {
        chain = chain.then(() => stopActive()).catch(() => {});
      }
    }, idleMs);
    idleTimer.unref?.();
  }

  async function stopActive(): Promise<void> {
    clearIdle();
    const cur = active;
    if (!cur) return;
    active = null;
    for (const p of cur.pending.values()) p.reject(new Error('worker stopped'));
    cur.pending.clear();
    if (cur.child.exitCode !== null || cur.child.signalCode !== null) return;
    cur.child.ref();
    (cur.child as unknown as { channel?: { ref?: () => void } }).channel?.ref?.();
    try {
      if (cur.child.connected) cur.child.send({ kind: 'shutdown' });
    } catch {
      // ignore send errors on closing child
    }
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const force = new Promise<void>((resolve) => {
      killTimer = setTimeout(() => {
        try {
          cur.child.kill('SIGKILL');
        } catch {
          // already gone
        }
        resolve();
      }, 2_000);
      killTimer.unref?.();
    });
    await Promise.race([cur.exitPromise, force]);
    clearTimeout(killTimer);
  }

  function spawnChild(mode: WorkerMode): Promise<ActiveChild> {
    return new Promise<ActiveChild>((resolve, reject) => {
      let settled = false;
      const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
      let stderr = '';
      const child = fork(workerScript, [mode], {
        serialization: 'advanced',
        execArgv: ['--disable-warning=ExperimentalWarning', '--max-old-space-size=64', '--v8-pool-size=1'],
        env: { ...process.env, UV_THREADPOOL_SIZE: '1', VIPS_CONCURRENCY: '1' },
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < 1024) stderr += chunk.toString('utf8');
      });

      let resolveExit!: () => void;
      const exitPromise = new Promise<void>((r) => (resolveExit = r));
      const entry: ActiveChild = { child, mode, jobsDone: 0, rss: 0, pending, exitPromise };

      const failAll = (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
        for (const p of pending.values()) p.reject(err);
        pending.clear();
        if (active === entry) active = null;
      };

      child.on('message', (m: WorkerMessage) => {
        if (typeof m.rss === 'number') entry.rss = m.rss;
        if (m.ready) {
          if (!settled) {
            settled = true;
            resolve(entry);
          }
          return;
        }
        if (m.failed) {
          failAll(new Error(`wasm-vips could not be loaded: ${m.failed}`));
          return;
        }
        const p = pending.get(m.id!);
        if (!p) return;
        pending.delete(m.id!);
        if (m.layout) p.resolve(m.layout);
        else if (m.batch) p.resolve(m.batch);
        else if (m.out) p.resolve({ out: m.out, type: m.type ?? 'image/webp' });
        else p.reject(new Error(m.error ?? 'failed'));
      });

      child.on('error', (e) => failAll(new Error(`wasm-vips could not be loaded: ${e.message}`)));
      child.on('exit', (code, signal) => {
        resolveExit();
        const detail = stderr.trim();
        failAll(new Error(`image worker exited (${signal ?? code ?? 'unknown'})${detail ? `: ${detail.slice(0, 200)}` : ''}`));
      });
    });
  }

  function runSerialized<T>(need: WorkerMode, msg: Record<string, unknown>, weight = 1): Promise<T> {
    const task = chain.then(async (): Promise<T> => {
      if (closed) throw new Error('closed');
      clearIdle();
      if (active && !modeHandles(active.mode, need)) {
        await stopActive();
      }
      if (!active) {
        active = await spawnChild(need);
      }
      const cur = active;
      cur.child.ref();
      (cur.child as unknown as { channel?: { ref?: () => void } }).channel?.ref?.();
      const id = ++nextId;
      try {
        const result = await new Promise<T>((resolve, reject) => {
          cur.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
          cur.child.send({ ...msg, id }, (err) => {
            if (err) {
              cur.pending.delete(id);
              reject(err);
            }
          });
        });
        cur.jobsDone += weight;
        const limit = cur.mode === 'fast' ? maxRss.fast : maxRss.ext;
        const cap = cur.mode === 'fast' ? recycleAfter.fast : recycleAfter.ext;
        if (cur.rss >= limit || cur.jobsDone >= cap) {
          await stopActive();
        } else {
          armIdle();
        }
        return result;
      } catch (e) {
        if (active === cur && (cur.child.exitCode !== null || cur.child.signalCode !== null || !cur.child.connected)) {
          active = null;
        } else if (active === cur) {
          armIdle();
        }
        throw e;
      }
    });
    chain = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  const convert: Convert = (data, want) =>
    runSerialized<{ out: Uint8Array; type: string }>(modeFor(want.format), {
      kind: 'convert',
      data,
      width: want.width,
      quality: want.quality,
      cover: want.cover,
      crop: want.crop,
      format: want.format ?? 'webp',
    });

  convert.batch = (data, want, crops) =>
    runSerialized<{ out: Uint8Array; type: string }[]>(
      modeFor(want.format),
      {
        kind: 'convertBatch',
        data,
        width: want.width,
        quality: want.quality,
        crops,
        format: want.format ?? 'webp',
      },
      Math.max(1, crops.length),
    );

  convert.analyze = (data) => runSerialized<PageLayout>('fast', { kind: 'analyze', data });

  convert.close = async () => {
    closed = true;
    clearIdle();
    const wait = chain.then(() => stopActive());
    chain = wait.catch(() => undefined);
    await wait;
  };

  convert.workerState = () => (active ? { pid: active.child.pid, mode: active.mode, rss: active.rss, jobsDone: active.jobsDone } : null);

  return convert;
}

type ConvertQueueJob = {
  kind: 'convert';
  key: string;
  fileId: string;
  want: Want;
  source: Source;
  rank: Rank;
  ext: boolean;
  done: (r: Shrunk) => void;
};

type BatchItem = {
  want: Want;
  fileId: string;
  done: (r: Shrunk) => void;
};

type ConvertBatchQueueJob = {
  kind: 'convertBatch';
  key: string;
  baseWant: Omit<Want, 'crop'>;
  items: BatchItem[];
  source: Source;
  rank: Rank;
  ext: false;
};

type AnalyzeQueueJob = {
  kind: 'analyze';
  key: string;
  source: Source;
  rank: Rank;
  ext: false;
  done: (r: PageLayout | null) => void;
};

type Job = ConvertQueueJob | ConvertBatchQueueJob | AnalyzeQueueJob;

/** Lower priority number runs first: now > soon > idle fast (WebP/analyze) > idle ext (background AVIF). */
function priorityOf(j: Pick<Job, 'rank' | 'ext'>): number {
  if (j.rank === 'idle' && j.ext) return 5;
  return ORDER[j.rank] * 2 + (j.ext ? 1 : 0);
}

export class Shrinker {
  readonly dir: string;
  /** Turned off (no wasm-vips, or the tests that check the pictures themselves). */
  enabled: boolean;
  /** Single priority-ordered queue so only one wasm-vips child runs at a time and urgent WebP always beats idle AVIF. */
  private line: Job[] = [];
  private working = false;
  private waiting = new Map<string, Promise<Shrunk>>();
  private analyzing = new Map<string, Promise<PageLayout | null>>();
  private quiet: boolean;
  private quietMs: number;
  private idleGapMs: number;
  private idleExtGapMs: number;
  private waitMs: { cover: number; page: number; crop: number };
  private bootFailures = 0;
  /** When a page was last asked for. */
  private askedAt = 0;
  private quietTimer: ReturnType<typeof setTimeout> | null = null;
  private gapTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeGap: (() => void) | null = null;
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
  constructor(opts: {
    dataDir: string;
    enabled?: boolean;
    quiet?: boolean;
    convert?: Convert;
    budgetBytes?: number;
    idleMs?: number;
    quietMs?: number;
    idleGapMs?: number;
    idleExtGapMs?: number;
    waitMs?: Partial<{ cover: number; page: number; crop: number }>;
  }) {
    this.dir = join(opts.dataDir, 'shrunk');
    this.enabled = opts.enabled ?? true;
    this.quiet = !!opts.quiet;
    this.quietMs = opts.quietMs ?? QUIET_MS;
    this.idleGapMs = opts.idleGapMs ?? IDLE_GAP_MS;
    this.idleExtGapMs = opts.idleExtGapMs ?? IDLE_EXT_GAP_MS;
    this.waitMs = { ...WAIT_MS, ...opts.waitMs };
    this.convert = opts.convert ?? childConvert({ idleMs: opts.idleMs });
    this.budget = opts.budgetBytes ?? DEFAULT_BUDGET_BYTES;
  }

  /** Diagnostic hook for tests: active image worker process state, or null when idle/exited. */
  workerState() {
    return this.convert.workerState?.() ?? null;
  }

  /** Whether `Shrinker` can decode, analyze, resize, or crop images of this MIME type. */
  reads(type: string): boolean {
    return canRead(type);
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

  private file(key: string, want: Want): { path: string; mark: string; id: string; mime: string } {
    const fmt: OutputFormat = want.format ?? 'webp';
    const cropTag = want.crop ? `|c2:${want.crop.y},${want.crop.h}` : '';
    const fmtTag = fmt === 'webp' ? '' : `|${fmt}`;
    const id = createHash('sha1').update(`${key}|${want.width}|${want.quality}${want.cover ? '|cover' : ''}${cropTag}${fmtTag}`).digest('hex');
    const sub = join(this.dir, id.slice(0, 2));
    return { path: join(sub, `${id}.${FORMAT_EXT[fmt]}`), mark: join(sub, `${id}.same`), id, mime: FORMAT_MIME[fmt] };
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
      return { path: f.path, type: f.mime, size: st.size, key: f.id.slice(0, 16) };
    } catch {
      return existsSync(f.mark) ? 'original' : null;
    }
  }

  /**
   * The copy of the picture named `key` (a name that changes when the picture does) that `want` asks for.
   * `source` reads the picture, only when the copy has to be made. When `siblings` is supplied alongside a
   * `want.crop`, missing WebP slices of the page are decoded and cached in one batch pass while deduplicating
   * concurrent sibling requests; extended formats (AVIF/JXL) queue per-slice so live WebP always preempts.
   * Waits a moment at most (`kind`, or `WAIT_MS.crop` for live slices): when the copy isn't there by then,
   * 'original', and the copy is still made for the next time.
   */
  async get(
    key: string,
    type: string,
    want: Want,
    source: Source,
    kind: 'cover' | 'page',
    ahead = false,
    siblings?: CropRect[],
  ): Promise<Shrunk> {
    if (!this.enabled || !canRead(type)) return 'original';
    const found = this.find(key, want);
    if (found) return found;
    const rank: Rank = ahead ? 'soon' : 'now';
    const work =
      want.crop && siblings && siblings.length > 1
        ? this.makeBatch(key, want, siblings, source, rank)
        : this.make(key, want, source, rank);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutMs = ahead ? WAIT_AHEAD_MS : want.crop ? this.waitMs.crop : this.waitMs[kind];
    const late = new Promise<Shrunk>((resolve) => {
      timer = setTimeout(() => resolve('original'), timeoutMs);
    });
    try {
      return await Promise.race([work, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Somebody asked for a page to read: AVIF copies wait until it is quiet again. */
  asked(): void {
    this.askedAt = Date.now();
  }

  /** Makes a copy (or all missing sibling slices in one batch) ahead of time, after the ones somebody waits for. */
  ahead(key: string, type: string, want: Want, source: Source, siblings?: CropRect[]): void {
    if (!this.enabled || !canRead(type)) return;
    if (want.crop && siblings && siblings.length > 1) {
      void this.makeBatch(key, want, siblings, source, 'idle');
      return;
    }
    if (this.find(key, want)) return;
    void this.make(key, want, source, 'idle');
  }

  /** Computes ThumbHash and optional gutter-aligned slice plan for a page (deduplicated per key, priority-queued). */
  analyze(key: string, type: string, source: Source, rank: Rank = 'now'): Promise<PageLayout | null> {
    if (!this.enabled || !canRead(type) || !this.convert.analyze) return Promise.resolve(null);
    const existing = this.analyzing.get(key);
    if (existing) {
      const queued = this.line.find((j): j is AnalyzeQueueJob => j.kind === 'analyze' && j.key === key);
      if (queued && ORDER[rank] < ORDER[queued.rank]) {
        this.line.splice(this.line.indexOf(queued), 1);
        queued.rank = rank;
        this.enqueue(queued);
      }
      return existing;
    }
    if (this.waitingFor(rank, false) >= (rank === 'idle' ? MAX_LINE : MAX_LINE * 2)) {
      this.skipped++;
      return Promise.resolve(null);
    }
    const p = new Promise<PageLayout | null>((done) => this.enqueue({ kind: 'analyze', key, source, rank, ext: false, done })).finally(() =>
      this.analyzing.delete(key),
    );
    this.analyzing.set(key, p);
    void this.work();
    return p;
  }

  /** Stops the worker (the server stops). */
  async close(): Promise<void> {
    this.enabled = false;
    if (this.quietTimer) clearTimeout(this.quietTimer);
    this.quietTimer = null;
    this.cancelGap();
    this.drainLine();
    await this.convert.close?.();
  }

  /** How many jobs wait to be made. */
  get pending(): number {
    return this.line.length;
  }

  private isExtended(want: Want): boolean {
    return want.format === 'avif' || want.format === 'jxl';
  }

  private promote(fileId: string, rank: Rank): void {
    const job = this.line.find(
      (j) =>
        (j.kind === 'convert' && j.fileId === fileId) ||
        (j.kind === 'convertBatch' && j.items.some((it) => it.fileId === fileId)),
    );
    if (job && ORDER[rank] < ORDER[job.rank]) {
      this.line.splice(this.line.indexOf(job), 1);
      job.rank = rank;
      this.enqueue(job);
      void this.work();
    }
  }

  private make(key: string, want: Want, source: Source, rank: Rank): Promise<Shrunk> {
    const f = this.file(key, want);
    const ext = this.isExtended(want);
    const had = this.waiting.get(f.id);
    if (had) {
      this.promote(f.id, rank);
      return had;
    }
    if (this.waitingFor(rank, ext) >= (rank === 'idle' ? MAX_LINE : MAX_LINE * 2)) {
      this.skipped++;
      return Promise.resolve('original');
    }
    const p = new Promise<Shrunk>((done) => this.enqueue({ kind: 'convert', key, fileId: f.id, want, source, rank, ext, done })).finally(() =>
      this.waiting.delete(f.id),
    );
    this.waiting.set(f.id, p);
    void this.work();
    return p;
  }

  private makeBatch(key: string, want: Want, siblings: CropRect[], source: Source, rank: Rank): Promise<Shrunk> {
    const reqFile = this.file(key, want);
    const ext = this.isExtended(want);
    if (rank !== 'idle') {
      const had = this.waiting.get(reqFile.id);
      if (had) {
        this.promote(reqFile.id, rank);
        return had;
      }
    }
    const baseWant: Omit<Want, 'crop'> = { width: want.width, quality: want.quality, cover: want.cover, format: want.format };
    const seen = new Set<string>();
    const targets: { want: Want; fileId: string }[] = [];
    const candidates: CropRect[] = want.crop ? [want.crop, ...siblings] : [...siblings];
    for (const crop of candidates) {
      const itemWant: Want = { ...baseWant, crop };
      const f = this.file(key, itemWant);
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      if (this.find(key, itemWant) !== null) continue;
      if (this.waiting.has(f.id)) continue;
      targets.push({ want: itemWant, fileId: f.id });
    }
    if (targets.length === 0) {
      const waiting = this.waiting.get(reqFile.id);
      if (waiting) {
        this.promote(reqFile.id, rank);
        return waiting;
      }
      return Promise.resolve(this.find(key, want) ?? 'original');
    }
    // Batch ONLY fast WebP slices in one decode pass; extended formats (AVIF/JXL) are slow per slice,
    // so queue each slice individually via make() so urgent live WebP/crop/analyze requests preempt
    // between single slices and waitForQuiet() pauses remaining idle AVIF work as soon as reading resumes.
    if (ext || targets.length === 1) {
      let reqPromise: Promise<Shrunk> | undefined;
      for (const t of targets) {
        const itemRank: Rank = ext && t.fileId !== reqFile.id ? 'idle' : rank;
        const p = this.make(key, t.want, source, itemRank);
        if (t.fileId === reqFile.id) reqPromise = p;
      }
      if (reqPromise) return reqPromise;
      const waiting = this.waiting.get(reqFile.id);
      if (waiting) {
        this.promote(reqFile.id, rank);
        return waiting;
      }
      return Promise.resolve(this.find(key, want) ?? 'original');
    }
    if (this.waitingFor(rank, false) >= (rank === 'idle' ? MAX_LINE : MAX_LINE * 2)) {
      this.skipped++;
      return Promise.resolve('original');
    }
    const items: BatchItem[] = [];
    let reqPromise: Promise<Shrunk> | undefined;
    for (const t of targets) {
      let resolveItem!: (r: Shrunk) => void;
      const p = new Promise<Shrunk>((done) => {
        resolveItem = done;
      }).finally(() => this.waiting.delete(t.fileId));
      this.waiting.set(t.fileId, p);
      items.push({ want: t.want, fileId: t.fileId, done: resolveItem });
      if (t.fileId === reqFile.id) reqPromise = p;
    }
    this.enqueue({ kind: 'convertBatch', key, baseWant, items, source, rank, ext: false });
    void this.work();
    return reqPromise ?? this.waiting.get(reqFile.id) ?? Promise.resolve(this.find(key, want) ?? 'original');
  }

  /** In the line after those of the same priority or higher. */
  private enqueue(job: Job): void {
    const prio = priorityOf(job);
    const at = this.line.findIndex((j) => priorityOf(j) > prio);
    this.line.splice(at < 0 ? this.line.length : at, 0, job);
    if (job.rank !== 'idle') this.cancelGap();
  }

  private pauseGap(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.wakeGap = resolve;
      this.gapTimer = setTimeout(() => {
        this.gapTimer = null;
        this.wakeGap = null;
        resolve();
      }, ms);
      this.gapTimer.unref?.();
    });
  }

  private cancelGap(): void {
    if (this.gapTimer) {
      clearTimeout(this.gapTimer);
      this.gapTimer = null;
    }
    if (this.wakeGap) {
      const wake = this.wakeGap;
      this.wakeGap = null;
      wake();
    }
  }

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      while (this.line.length) {
        // the line is sorted: when a background AVIF copy is first, nothing else waits
        if (this.line[0].rank === 'idle' && this.line[0].ext && this.waitForQuiet()) break;
        const job = this.line.shift()!;
        if (job.kind === 'analyze') {
          let layout: PageLayout | null = null;
          try {
            const data = await job.source();
            if (data?.length && this.convert.analyze) {
              layout = await this.convert.analyze(data);
              this.bootFailures = 0;
            }
          } catch (e) {
            this.handleError(e, job.key, false);
          }
          job.done(layout);
        } else if (job.kind === 'convertBatch') {
          let results: Shrunk[] = job.items.map(() => 'original');
          try {
            results = await this.runBatch(job);
          } catch (e) {
            this.handleError(e, job.key, job.ext);
          }
          for (let i = 0; i < job.items.length; i++) job.items[i].done(results[i] ?? 'original');
        } else {
          let result: Shrunk = 'original';
          try {
            result = await this.run(job);
          } catch (e) {
            this.handleError(e, job.key, job.ext);
          }
          job.done(result);
        }
        if (job.rank === 'idle' && this.line.length && this.line[0].rank === 'idle') {
          const gapMs = job.ext || this.line[0].ext ? this.idleExtGapMs : this.idleGapMs;
          await this.pauseGap(gapMs);
        }
      }
    } finally {
      this.working = false;
    }
  }

  private handleError(e: unknown, label: string, ext: boolean): void {
    const message = (e as Error).message ?? String(e);
    if (message.startsWith('wasm-vips could not be loaded')) {
      if (!ext) {
        this.bootFailures++;
        if (this.bootFailures >= MAX_BOOT_FAILURES) {
          if (!this.quiet) console.error(`Smaller pictures are off after ${this.bootFailures} boot failures: ${message}`);
          this.off();
          return;
        }
      }
      if (!this.quiet) console.error(`Image worker failed to start (${this.bootFailures}/${MAX_BOOT_FAILURES}): ${message}`);
    } else if (!this.quiet) {
      console.error(`Could not make a smaller copy of ${label}:`, message);
    }
  }

  /** Somebody is reading: the line goes on once they pause. False when it is quiet already. */
  private waitForQuiet(): boolean {
    const left = this.askedAt + this.quietMs - Date.now();
    if (left <= 0) return false;
    this.quietTimer ??= setTimeout(() => {
      this.quietTimer = null;
      void this.work();
    }, left);
    this.quietTimer.unref?.();
    return true;
  }

  /** How many wait in the line `rank` stands in: AVIF copies held back must not keep the quick ones out. */
  private waitingFor(rank: Rank, ext: boolean): number {
    if (rank === 'idle' && ext) return this.line.length;
    return this.line.reduce((n, j) => (j.rank === 'idle' && j.ext ? n : n + 1), 0);
  }

  private drainLine(): void {
    for (const j of this.line.splice(0)) {
      if (j.kind === 'analyze') j.done(null);
      else if (j.kind === 'convertBatch') for (const it of j.items) it.done('original');
      else j.done('original');
    }
  }

  /** wasm-vips can't be loaded after repeated attempts: every picture goes as it is from now on. */
  private off(): void {
    this.enabled = false;
    this.drainLine();
  }

  private storeConverted(key: string, want: Want, sourceLen: number, raw: ConvertResult): Shrunk {
    if (!(raw instanceof Uint8Array) && raw.type === 'original') {
      return 'original';
    }
    const out = raw instanceof Uint8Array ? raw : raw.out;
    const requested = this.file(key, want);
    const mime = raw instanceof Uint8Array ? requested.mime : raw.type;
    // If the worker downgraded an oversized AVIF to WebP to stay under RAM budget, store under the actual format.
    const actualFmt: OutputFormat = mime === 'image/avif' ? 'avif' : mime === 'image/jxl' ? 'jxl' : 'webp';
    const f = mime === requested.mime ? requested : this.file(key, { ...want, format: actualFmt });
    mkdirSync(join(f.path, '..'), { recursive: true });
    // a copy that saves less than a tenth isn't worth a second file — EXCEPT for slices, where crop output is always needed!
    if (!want.crop && out.length >= sourceLen * 0.9) {
      writeFileSync(f.mark, '');
      this.kept++;
      return 'original';
    }
    const tmp = `${f.path}.${process.pid}.tmp`;
    writeFileSync(tmp, out);
    renameSync(tmp, f.path);
    this.made++;
    if (this.made % 500 === 0) void this.prune();
    return { path: f.path, type: mime, size: out.length, key: f.id.slice(0, 16) };
  }

  private async run(job: ConvertQueueJob): Promise<Shrunk> {
    const data = await job.source();
    if (!data?.length) return 'original';
    const raw = await this.convert(data, job.want);
    this.bootFailures = 0;
    return this.storeConverted(job.key, job.want, data.length, raw);
  }

  private async runBatch(job: ConvertBatchQueueJob): Promise<Shrunk[]> {
    const data = await job.source();
    if (!data?.length) return job.items.map(() => 'original');
    const crops = job.items.map((it) => it.want.crop!);
    let rawResults: ConvertResult[];
    if (this.convert.batch) {
      rawResults = await this.convert.batch(data, job.baseWant, crops);
    } else {
      rawResults = [];
      for (const it of job.items) rawResults.push(await this.convert(data, it.want));
    }
    this.bootFailures = 0;
    return job.items.map((it, idx) => {
      const raw = rawResults[idx];
      if (!raw) return 'original';
      return this.storeConverted(job.key, it.want, data.length, raw);
    });
  }
}
