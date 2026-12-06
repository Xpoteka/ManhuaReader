/**
 * Sends reading progress to the ManhuaReader server without flooding it: one save per chapter at most every
 * `delay` ms while reading, and right away when the chapter is left or the app goes to the
 * background. Saves that fail (offline) wait in device storage and are sent later.
 */
import type { Client } from './api';
import { loadRaw, save } from './store';

export type PendingSave = { page: number; offset?: number; pages: number | null; completed?: boolean; at: number };
type Pending = Record<string, PendingSave>;

export const PENDING_KEY = 'manhuareader.pendingProgress';
/** Whose saves wait under PENDING_KEY ("server|user name"), so another account never sends them. */
export const PENDING_OWNER_KEY = 'manhuareader.pendingProgressOwner';
const stashKey = (owner: string) => `${PENDING_KEY}:${owner}`;

/**
 * Call when someone signs in. Saves still waiting for another account (it read offline, then someone
 * else signed in on this device) are put aside under that account, and the new account's own waiting
 * saves come back. Each account's progress is its own.
 */
export async function switchPendingOwner(owner: string): Promise<void> {
  const current = await loadRaw<string | null>(PENDING_OWNER_KEY, null);
  if (current === owner) return;
  if (current === null) {
    // ManhuaReader 0.2 and older kept no owner: what waits is from the one account it had.
    await save(PENDING_OWNER_KEY, owner);
    return;
  }
  const pending = await loadRaw<Pending>(PENDING_KEY, {});
  if (current && Object.keys(pending).length) await save(stashKey(current), pending);
  const mine = await loadRaw<Pending>(stashKey(owner), {});
  await save(PENDING_KEY, Object.keys(mine).length ? mine : null);
  await save(stashKey(owner), null);
  await save(PENDING_OWNER_KEY, owner);
}

type Storage = {
  load: () => Promise<Pending>;
  save: (p: Pending) => Promise<void>;
};

const deviceStorage: Storage = {
  load: () => loadRaw<Pending>(PENDING_KEY, {}),
  save: (p) => save(PENDING_KEY, Object.keys(p).length ? p : null),
};

export class ProgressSaver {
  private pending: Pending = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> | null = null;

  constructor(
    private client: Client,
    private delay = 1500,
    private storage: Storage = deviceStorage,
  ) {}

  /**
   * Remember where the reader is: the page and how far into it (0 to 1). Saved after `delay`, or at the
   * next flush. `completed: true` finishes the chapter; nothing undoes that here.
   */
  record(chapterId: number, page: number, pages: number | null, completed?: boolean, offset?: number) {
    const old = this.pending[String(chapterId)];
    this.pending[String(chapterId)] = {
      page,
      offset: offset === undefined ? undefined : Math.round(Math.min(Math.max(offset, 0), 1) * 10000) / 10000,
      pages,
      // once a chapter is finished here, a later page change before the save must not undo it
      completed: completed ?? old?.completed,
      at: Date.now(),
    };
    if (!this.timer) this.timer = setTimeout(() => void this.flush(), this.delay);
  }

  /** Send everything now (also what earlier sessions could not send). */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.flushing) await this.flushing;
    this.flushing = this.doFlush();
    try {
      await this.flushing;
    } finally {
      this.flushing = null;
    }
  }

  private async doFlush() {
    const stored = await this.storage.load();
    const all: Pending = { ...stored, ...this.pending };
    this.pending = {};
    const failed: Pending = {};
    for (const [id, p] of Object.entries(all)) {
      try {
        await this.client.saveProgress(Number(id), p.page, p.pages, p.completed, p.offset);
      } catch (e) {
        const status = (e as { status?: number }).status;
        // 404: the chapter is gone (or hidden 18+); drop it. Anything else: try again later.
        if (status !== 404 && status !== 400 && status !== 422) failed[id] = p;
      }
    }
    // a newer record() during the flush wins over a failed older one
    for (const id of Object.keys(failed)) if (this.pending[id]) delete failed[id];
    await this.storage.save(failed);
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
