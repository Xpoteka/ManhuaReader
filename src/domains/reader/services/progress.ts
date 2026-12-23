/**
 * Sends reading progress to the ManhuaReader server without waking sleeping cellular radios
 * (docs/resilient-reading-paper.md §3.2 & §7.3, B1 fix).
 *
 * - Local persistence happens after a short `localDelay` (2 s) with zero network traffic so a crash
 *   never loses the reader's place.
 * - On cellular or while reading an offline chapter, NO periodic mid-chapter network timer runs:
 *   pending progress rides along on active prefetch/chapter bursts (`flushIfPending()`), chapter
 *   completion (`completed: true`), reader exit, or app backgrounding. This prevents 5 s PUTs from
 *   pinning LTE/5G modems in RRC_CONNECTED / tail states.
 * - On native Wi-Fi, a relaxed 60 s fallback heartbeat syncs cross-device state with 12× fewer wakes.
 * - On desktop/web, a 5 s settle timer preserves live tab sync when `pagehide` may be skipped.
 */
import { Platform } from 'react-native';

import type { Client } from '@/shared/api/client';
import { isCellular, isOnline } from '@/shared/lib/connection';
import { loadRaw, save } from '@/shared/lib/store';
import { PENDING_KEY } from '@/shared/session/pendingProgress';

export type PendingSave = { page: number; offset?: number; pages: number | null; completed?: boolean; at: number };
type Pending = Record<string, PendingSave>;

type Storage = {
  load: () => Promise<Pending>;
  save: (p: Pending) => Promise<void>;
};

export type SyncMode = 'auto' | 'cellular' | 'offline' | 'wifi' | 'web';

const deviceStorage: Storage = {
  load: () => loadRaw<Pending>(PENDING_KEY, {}),
  save: (p) => save(PENDING_KEY, Object.keys(p).length ? p : null),
};

export const LOCAL_CHECKPOINT_MS = 2_000;
export const WIFI_HEARTBEAT_MS = 60_000;
export const WEB_HEARTBEAT_MS = 5_000;

export class ProgressSaver {
  private pending: Pending = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private localTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> | null = null;
  private offlineChapter = false;

  constructor(
    private client: Client,
    /** Explicit network delay override (ms, used by tests), or null to use radio-aware policy. */
    private delay: number | null = null,
    private storage: Storage = deviceStorage,
    private mode: SyncMode = 'auto',
  ) {}

  /** Tells the saver whether the chapter currently open is being read from offline device storage. */
  setOffline(offline: boolean): void {
    this.offlineChapter = offline;
  }

  /** Effective periodic network flush interval (ms), or null when mid-chapter wakes are suppressed. */
  networkDelayMs(): number | null {
    if (this.delay !== null) return this.delay;
    if (this.mode === 'offline' || this.offlineChapter) return null;
    if (this.mode === 'cellular') return null;
    if (this.mode === 'wifi') return WIFI_HEARTBEAT_MS;
    if (this.mode === 'web') return WEB_HEARTBEAT_MS;
    // 'auto': inspect live platform & connection state
    if (!isOnline() || isCellular()) return null;
    return Platform.OS === 'web' ? WEB_HEARTBEAT_MS : WIFI_HEARTBEAT_MS;
  }

  /**
   * Remember where the reader is: the page and how far into it (0 to 1). Written to local device
   * storage after `LOCAL_CHECKPOINT_MS`, and sent to the server according to radio-aware coalescing
   * (`completed: true` flushes promptly whenever online).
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
    if (!this.localTimer) {
      this.localTimer = setTimeout(() => {
        this.localTimer = null;
        void this.persistLocal();
      }, LOCAL_CHECKPOINT_MS);
    }
    if (completed && isOnline() && !this.offlineChapter) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      // Coalesce rapid completion events within one short tick, then flush
      this.timer = setTimeout(() => void this.flush(), 250);
      return;
    }
    const netDelay = this.networkDelayMs();
    if (netDelay !== null && !this.timer) {
      this.timer = setTimeout(() => void this.flush(), netDelay);
    }
  }

  /**
   * Piggybacks any pending progress onto an already-active network burst (e.g. page prefetch or next
   * chapter fetch) so the cellular radio never wakes up solely for a progress PUT.
   */
  flushIfPending(): void {
    if (!Object.keys(this.pending).length || !isOnline()) return;
    void this.flush().catch(() => {});
  }

  /** Persists in-memory pending entries to local storage without touching the network. */
  async persistLocal(): Promise<void> {
    if (!Object.keys(this.pending).length) return;
    const stored = await this.storage.load();
    await this.storage.save({ ...stored, ...this.pending });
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
    if (this.localTimer) {
      clearTimeout(this.localTimer);
      this.localTimer = null;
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
    if (!Object.keys(all).length) return;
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
    if (this.localTimer) clearTimeout(this.localTimer);
    this.timer = null;
    this.localTimer = null;
  }
}
