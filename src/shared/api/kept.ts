/**
 * What screens loaded, kept on the device for the next start (1.46.0): Home, the Library, series, books and
 * the Calendar open on what they showed last and are asked for again behind it, also without a connection.
 *
 * - Each account on each server has a folder of its own, erased when it signs out; a change of the 18+ choice
 *   erases it too, so nothing hidden stays behind.
 * - One file an answer, named by its key and the language it was given in. FORMAT is in the folder's name:
 *   raise it when an answer changes its shape, and what an older version kept is dropped unread.
 * - At most LIMIT_BYTES; what was written longest ago goes first, and what Home opens on last of all.
 *
 * It lives where the system may clear it (the cache folder; IndexedDB on the web): it is a copy, never the
 * only one. Reading places and saved chapters have their own storage.
 */
import { keptDisk, type KeptDisk } from './keptDisk';
import { language } from '@/shared/i18n/i18n';

export const FORMAT = 1;
export const LIMIT_BYTES = 24 * 1024 * 1024;
/** Answers that change together are written once (ms). */
export const WRITE_AFTER_MS = 800;

/** What is worth keeping: the screens a reader comes back to. */
const KEEP = [/^me$/, /^home-/, /^library-/, /^books-/, /^for-you-adult/, /^series-\d+$/, /^book-\d+$/, /^agenda-/, /^banner-/, /^updates-mine-/];
export const isKept = (key: string): boolean => KEEP.some((k) => k.test(key));

/** Pages of one thing: these make room first. */
const DETAIL = /^(series|book|banner|agenda)-/;

/** Erasing that is still going on: a store opened meanwhile (signed in again at once) waits for it. */
let clearing: Promise<void> = Promise.resolve();

type Info = { size: number; at: number };
type Stored = { key: string; at: number; data: unknown; mark?: string | null };

const nameOf = (key: string) => `${key}.${language()}`.replace(/[^\w.-]/g, '_');

/** The folder of an account: letters and digits only, and not its name. */
export function folderOf(server: string, username: string | null): string {
  let a = 0x811c9dc5;
  let b = 5381;
  for (const ch of `${server}|${(username ?? '').toLowerCase()}`) {
    a = Math.imul(a ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
    b = (Math.imul(b, 33) + ch.codePointAt(0)!) >>> 0;
  }
  return `v${FORMAT}-${a.toString(36)}${b.toString(36)}`;
}

export class Kept {
  private files: Promise<Map<string, Info>>;
  private waiting = new Map<string, Stored>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private line: Promise<void> = Promise.resolve();
  private gone = false;
  private erased = 0;

  constructor(
    readonly folder: string,
    private disk: KeptDisk = keptDisk,
    private limit = LIMIT_BYTES,
  ) {
    this.files = (async () => {
      await clearing;
      // folders of other formats, and of accounts whose sign-out was cut short
      for (const f of await disk.folders()) if (f !== folder) await disk.drop(f);
      return new Map((await disk.list(folder)).map((f) => [f.name, { size: f.size, at: f.at }]));
    })().catch(() => new Map());
  }

  /** What was kept for `key`, or null. Never fails. */
  async read(key: string): Promise<Pick<Stored, 'at' | 'data' | 'mark'> | null> {
    if (this.gone || !isKept(key)) return null;
    const erased = this.erased;
    const name = nameOf(key);
    const soon = this.waiting.get(name);
    if (soon) return soon;
    if (!(await this.files).has(name)) return null;
    try {
      const got = JSON.parse((await this.disk.read(this.folder, name)) ?? 'null') as Stored | null;
      if (got?.key === key && got.data !== undefined && erased === this.erased) return got;
    } catch {
      // cut short while it was written: as good as nothing
    }
    return null;
  }

  /** Keeps an answer, a moment later. */
  write(key: string, data: unknown, at: number, mark?: string | null): void {
    if (this.gone || !isKept(key)) return;
    this.waiting.set(nameOf(key), { key, at, data, ...(mark ? { mark } : {}) });
    this.timer ??= setTimeout(() => void this.flush(), WRITE_AFTER_MS);
  }

  /** Writes what waits now (the app goes to the background). */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.line = this.line.then(async () => {
      const files = await this.files;
      for (const [name, entry] of [...this.waiting]) {
        if (this.gone) return;
        this.waiting.delete(name);
        try {
          const text = JSON.stringify(entry);
          await this.disk.write(this.folder, name, text);
          files.delete(name);
          files.set(name, { size: text.length, at: entry.at });
        } catch {
          // no room: the next start asks the server, as before
        }
      }
      let total = 0;
      for (const f of files.values()) total += f.size;
      for (const [name, f] of [...files].sort((a, b) => Number(DETAIL.test(b[0])) - Number(DETAIL.test(a[0])) || a[1].at - b[1].at)) {
        if (total <= this.limit) break;
        await this.disk.remove(this.folder, name).catch(() => {});
        files.delete(name);
        total -= f.size;
      }
    });
    return this.line;
  }

  /** The server says there is no such thing (any more). */
  async forget(key: string): Promise<void> {
    const name = nameOf(key);
    this.waiting.delete(name);
    (await this.files).delete(name);
    await this.disk.remove(this.folder, name).catch(() => {});
  }

  /** Takes everything off the device. `forGood`: the account signed out, nothing more is written. */
  async erase(forGood = false): Promise<void> {
    if (forGood) this.gone = true;
    this.erased++;
    this.waiting.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.line = this.line.then(async () => {
      (await this.files).clear();
      await this.disk.drop(this.folder).catch(() => {});
    });
    const line = this.line;
    clearing = clearing.then(() => line);
    return line;
  }
}
