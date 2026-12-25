/**
 * Pictures from other sites (posters, banners, cast, people, the covers of their works), fetched once and
 * kept in <data>/artwork (1.13.0: one store for series and people).
 *
 * A picture is named by where it belongs (`folder`, `name`) and the address it came from: a new address
 * is a new file, so a kept file never changes and the apps may keep it for good. What is in a folder is
 * remembered, so serving a kept picture reads no directory; two requests for the same picture fetch it
 * once; a picture the site doesn't have is not asked for again for a day.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { HttpError } from './http.ts';
import { Gate } from './pace.ts';
import { msg } from './i18n.ts';

/** A kept picture: its file and type. `key` names it for good (a new address is a new key): its ETag. */
export type Kept = { path: string; type: string; key: string };

/** A smaller copy of a picture, as the site it comes from keeps it: 'm' about 250 pixels wide, 's' about 100. */
export type PictureSize = 'm' | 's';

const EXT: Record<string, string> = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
const TYPE: Record<string, string> = { png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };
/** A picture fetched ahead of time holds its place in the line at least this long: five a second at most, whatever the size of the library. */
const QUIET_MS = 400;
const GONE_MS = 24 * 3_600_000;
const RETRY_MS = 2 * 60_000;
const MAX_FOLDER_CACHE = 512;
const MAX_FAILED_CACHE = 1_000;

export function artVersion(url: string): string {
  return createHash('sha1').update(url).digest('hex').slice(0, 10);
}

function typeOf(file: string): string {
  return TYPE[file.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/jpeg';
}

const ANILIST_COVER = /^(https:\/\/[^/]+\/file\/anilistcdn\/media\/(?:manga|anime)\/cover\/)(large|medium)(\/[^/?#]+)$/;
const ANILIST_FACE = /^(https:\/\/[^/]+\/file\/anilistcdn\/(?:staff|character)\/)large(\/[^/?#]+)$/;
const MANGADEX_COVER = /^(https:\/\/uploads\.mangadex\.org\/covers\/[^/]+\/[^/?#]+)\.512\.jpg$/;
const MANGAUPDATES_IMAGE = /^(https:\/\/cdn\.mangaupdates\.com\/image\/)(i\d+\.\w+)$/;

/**
 * Where the site keeps a smaller copy of the picture at `url`, or null when it has none of that size (or
 * the picture is that small already). A list row doesn't need a poster 460 pixels wide: AniList keeps its
 * covers 460, 230 and 100 wide and its people 230 and 100, MangaDex its covers 512 and 256, MangaUpdates
 * a thumbnail. (The server has no way to shrink pictures itself: it has no image library.)
 */
export function sizedUrl(url: string, size: PictureSize): string | null {
  let m = ANILIST_COVER.exec(url);
  if (m) {
    if (size === 'm') return m[2] === 'large' ? `${m[1]}medium${m[3]}` : null;
    return `${m[1]}small${m[3]}`;
  }
  m = ANILIST_FACE.exec(url);
  if (m) return size === 's' ? `${m[1]}medium${m[2]}` : null;
  m = MANGADEX_COVER.exec(url);
  if (m) return size === 'm' ? `${m[1]}.256.jpg` : null;
  m = MANGAUPDATES_IMAGE.exec(url);
  if (m) return size === 's' ? `${m[1]}thumb/${m[2]}` : null;
  return null;
}

/** The smaller sizes there are of a picture, as letters ("ms", "s", ""): the hint the apps get with its path. */
export function sizesOf(url: string): string {
  return (sizedUrl(url, 'm') ? 'm' : '') + (sizedUrl(url, 's') ? 's' : '');
}

/** "&sizes=ms" for a picture's path, when the site keeps smaller copies of it. */
export function sizesHint(url: string): string {
  const sizes = sizesOf(url);
  return sizes ? `&sizes=${sizes}` : '';
}

export class ArtStore {
  dir: string;
  /** folder -> stem -> file name: what is kept, read from the disk once per folder. */
  private folders = new Map<string, Map<string, string>>();
  private fetching = new Map<string, Promise<Kept>>();
  /** Addresses that failed, and until when they are left alone. */
  private failed = new Map<string, { until: number; status: number }>();
  /** Pictures fetched ahead of time go a few at a time, gently; one somebody is looking at never waits for them. */
  private quiet = new Gate(2);
  /** How long each of those holds its place (the tests don't wait). */
  quietMs = QUIET_MS;
  /** How many were fetched ahead of time since the start (the log line of the warm-up). */
  warmed = 0;

  constructor(dir: string) {
    this.dir = dir;
  }

  private listing(folder: string): Map<string, string> {
    let m = this.folders.get(folder);
    if (m) {
      this.folders.delete(folder);
      this.folders.set(folder, m);
      return m;
    }
    m = new Map();
    const dir = join(this.dir, folder);
    if (existsSync(dir)) {
      for (const f of readdirSync(dir)) {
        const dot = f.lastIndexOf('.');
        if (dot > 0 && !f.endsWith('.part')) m.set(f.slice(0, dot), f);
      }
    }
    this.folders.set(folder, m);
    while (this.folders.size > MAX_FOLDER_CACHE) this.folders.delete(this.folders.keys().next().value!);
    return m;
  }

  private markFailed(url: string, until: number, status: number): void {
    this.failed.delete(url);
    this.failed.set(url, { until, status });
    while (this.failed.size > MAX_FAILED_CACHE) this.failed.delete(this.failed.keys().next().value!);
  }

  /** The kept copy of the picture at `url`, or null when it was never fetched. */
  find(folder: string, name: string, url: string): Kept | null {
    const stem = `${name}-${artVersion(url)}`;
    const file = this.listing(folder).get(stem);
    return file ? { path: join(this.dir, folder, file), type: typeOf(file), key: `${folder}/${stem}` } : null;
  }

  /** A kept file is gone (somebody emptied the folder): it is fetched again when asked for. */
  forget(kept: Kept): void {
    const cut = kept.key.lastIndexOf('/');
    this.folders.get(kept.key.slice(0, cut))?.delete(kept.key.slice(cut + 1));
  }

  /** The kept copy, fetched now when there is none. Fails with an HttpError when the site doesn't give it. */
  get(folder: string, name: string, url: string): Promise<Kept> {
    const had = this.find(folder, name, url);
    if (had) return Promise.resolve(had);
    const bad = this.failed.get(url);
    if (bad && bad.until > Date.now()) return Promise.reject(new HttpError(bad.status === 404 ? 404 : 502, msg('The picture is not available')));
    const id = `${folder}/${name}-${artVersion(url)}`;
    let job = this.fetching.get(id);
    if (!job) {
      job = this.fetch(folder, name, url).finally(() => this.fetching.delete(id));
      this.fetching.set(id, job);
    }
    return job;
  }

  /**
   * Fetches a picture ahead of time, a few at a time; null when the site doesn't give it (it is tried again
   * when somebody asks for it). A picture asked for meanwhile is fetched at once, not in this line.
   */
  async warm(folder: string, name: string, url: string): Promise<Kept | null> {
    const had = this.find(folder, name, url);
    if (had) return had;
    try {
      return await this.quiet.run(async () => {
        if (this.find(folder, name, url)) return this.find(folder, name, url);
        const [kept] = await Promise.all([this.get(folder, name, url), new Promise((r) => setTimeout(r, this.quietMs))]);
        this.warmed++;
        return kept;
      });
    } catch {
      return null;
    }
  }

  private async fetch(folder: string, name: string, url: string): Promise<Kept> {
    let res: Response;
    try {
      res = await fetch(url, { headers: { Accept: 'image/avif,image/webp,image/*,*/*;q=0.8', 'User-Agent': 'ManhuaReader' }, signal: AbortSignal.timeout(30_000) });
    } catch {
      this.markFailed(url, Date.now() + RETRY_MS, 502);
      throw new HttpError(502, msg('Can\'t fetch that picture right now'));
    }
    if (!res.ok) {
      this.markFailed(url, Date.now() + (res.status === 404 || res.status === 410 ? GONE_MS : RETRY_MS), res.status);
      throw new HttpError(res.status === 404 ? 404 : 502, msg('The picture is not available'));
    }
    const type = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim().toLowerCase();
    const data = Buffer.from(await res.arrayBuffer());
    const stem = `${name}-${artVersion(url)}`;
    const file = `${stem}.${EXT[type] ?? 'jpg'}`;
    const dir = join(this.dir, folder);
    mkdirSync(dir, { recursive: true });
    // written whole or not at all: a file cut short by a restart would be served for good
    const part = join(dir, `${file}.part`);
    writeFileSync(part, data);
    renameSync(part, join(dir, file));
    this.failed.delete(url);
    this.listing(folder).set(stem, file);
    return { path: join(dir, file), type: typeOf(file), key: `${folder}/${stem}` };
  }
}
