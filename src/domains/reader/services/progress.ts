/**
 * Sends reading progress to the ManhuaReader server without flooding it: one save per chapter at most every
 * `delay` ms while reading, and right away when the chapter is left or the app goes to the
 * background. Saves that fail (offline) wait in device storage and are sent later.
 */
import type { Client } from '@/shared/api/client';
import { loadRaw, save } from '@/shared/lib/store';
import { PENDING_KEY } from '@/shared/session/pendingProgress';

export type PendingSave = { page: number; offset?: number; pages: number | null; completed?: boolean; at: number };
type Pending = Record<string, PendingSave>;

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
    private delay = 5000,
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

  /**
   * Flush, but wait for it `ms` at most (closing the reader must not hang on a server that does not
   * answer). What is not sent by then is already in device storage and goes out with a later flush.
   */
  async flushWithin(ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const gaveUp = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    try {
      await Promise.race([this.flush().catch(() => {}), gaveUp]);
    } finally {
      clearTimeout(timer);
    }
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
    const fresh = Object.keys(this.pending).length > 0;
    const all: Pending = { ...stored, ...this.pending };
    this.pending = {};
    // written down before sending: a save the server never answers stays on the device (closing the
    // reader stops waiting for it after a moment, flushWithin)
    if (fresh) await this.storage.save(all);
    const sent = new Set<string>();
    for (const [id, p] of Object.entries(all)) {
      try {
        await this.client.saveProgress(Number(id), p.page, p.pages, p.completed, p.offset);
        sent.add(id);
      } catch (e) {
        const status = (e as { status?: number }).status;
        // 404: the chapter is gone (or hidden 18+); drop it. Anything else: try again later.
        if (status === 404 || status === 400 || status === 422) sent.add(id);
      }
    }
    // storage may have changed meanwhile (another reader's saver): keep what is there, less what went out
    const now = await this.storage.load();
    const left: Pending = {};
    for (const [id, p] of Object.entries(now)) {
      const went = sent.has(id) && p.at <= all[id].at;
      // a newer record() during the flush wins over a failed older one
      if (!went && !this.pending[id]) left[id] = p;
    }
    await this.storage.save(left);
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
