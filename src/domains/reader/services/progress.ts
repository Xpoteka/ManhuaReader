/**
 * Keeps where the reader is, on this device and on the ManhuaReader server (1.43.2).
 *
 * - The place is kept in memory at once and on the device within LOCAL_SAVE_MS, without the network. What the
 *   server has answered stays on the device too (`sent`), so a chapter saved for offline reading opens where it
 *   was left even though the copy itself only knows the place it was downloaded with.
 * - A finished chapter goes to the server straight away, on every connection, and so does the place when the
 *   reader closes or the app goes to the background.
 * - Within a chapter the place goes out SETTLE_MS after the last movement on Wi-Fi and on the web. On mobile
 *   data it doesn't: it rides along with a page download (`flushIfPending`), so a sleeping radio is never woken
 *   for it (docs/resilient-reading-paper.md §7.3).
 * - Each chapter is sent on its own: one save the server doesn't answer never holds up another.
 *
 * There is one saver per signed-in client (`progressSaver`): screens under the reader read the places the
 * server may not have told them about yet from it (`recent`, usePlaces.ts).
 */
import { Platform } from 'react-native';

import type { KeptPlace } from '../model/place';
import { pool } from '../model/offline-types';
import type { Progress } from '../model/types';
import { mutating } from '@/shared/api/cache';
import type { Client } from '@/shared/api/client';
import { createMutex } from '@/shared/lib/async';
import { isCellular, isOnline } from '@/shared/lib/connection';
import { loadRaw, save } from '@/shared/lib/store';
import { PENDING_KEY, PENDING_OWNER_KEY } from '@/shared/session/pendingProgress';

type Places = Record<string, KeptPlace>;

export type PlaceStorage = {
  load: () => Promise<Places>;
  save: (p: Places) => Promise<void>;
};

/** A changed place is on the device this long after it changed, at most (ms). */
export const LOCAL_SAVE_MS = 300;
/** Wi-Fi and web: the place goes to the server once the reader has held still this long (ms) ... */
export const SETTLE_MS = 300;
/** ... and while it keeps moving, at least this often (ms). */
export const MAX_WAIT_MS = 3_000;
/** A save the server has not answered after this long is tried again later (ms). */
const SEND_TIMEOUT_MS = 8_000;
/** Saves sent at the same time (after a long time offline there can be many). */
const PARALLEL_SAVES = 4;
/** Places the server already has that stay on the device, the latest ones. */
export const KEPT_SENT = 100;

/** The device's storage, for the account signed in now: once another one signs in, this neither reads nor writes. */
function deviceStorage(): PlaceStorage {
  let owner: string | null | undefined;
  const mine = async () => {
    const now = await loadRaw<string | null>(PENDING_OWNER_KEY, null);
    if (owner === undefined) owner = now;
    return owner === now;
  };
  return {
    load: async () => ((await mine()) ? loadRaw<Places>(PENDING_KEY, {}) : {}),
    save: async (p) => {
      if (await mine()) await save(PENDING_KEY, Object.keys(p).length ? p : null);
    },
  };
}

export class ProgressSaver {
  private places: Places = {};
  /** Chapters taken out here, and the last place that goes with them: storage must not bring them back. */
  private dropped = new Map<string, number>();
  private dirty = false;
  private lock = createMutex();
  private sending = new Map<string, Promise<void>>();
  private again = new Set<string>();
  private failed = false;
  private localTimer: ReturnType<typeof setTimeout> | null = null;
  private netTimer: ReturnType<typeof setTimeout> | null = null;
  private urgent = false;
  private waitingSince: number | null = null;
  /** Places the server took, by when (`stamp`), until a screen has loaded them back (`confirm`). */
  private acked = new Map<string, number>();
  private clock = 0;
  private version = 0;
  private listeners = new Set<() => void>();

  constructor(
    private client: Client,
    private storage: PlaceStorage = deviceStorage(),
  ) {}

  // ---------------------------------------------------------------- recording

  /** Remember where the reader is: the page and how far into it (0 to 1). */
  record(chapterId: number, page: number, pages: number | null, completed?: boolean, offset?: number): void {
    const id = String(chapterId);
    const old = this.places[id];
    const next: KeptPlace = {
      page,
      offset: offset === undefined ? undefined : Math.round(Math.min(Math.max(offset, 0), 1) * 10000) / 10000,
      pages,
      // once a chapter is finished, a later page change must not undo it
      completed: completed ?? old?.completed,
      // always later than the one before, also within a millisecond
      at: Math.max(Date.now(), (old?.at ?? 0) + 1),
    };
    if (old && !old.sent && old.page === next.page && old.offset === next.offset && old.pages === next.pages && old.completed === next.completed) return;
    this.places[id] = next;
    this.dirty = true;
    this.localTimer ??= setTimeout(() => {
      this.localTimer = null;
      void this.sync();
    }, LOCAL_SAVE_MS);
    if (completed) {
      this.changed();
      if (!this.urgent) this.sendIn(0);
      this.urgent = true;
      return;
    }
    if (this.urgent || isCellular() || !isOnline()) return;
    const now = Date.now();
    this.waitingSince ??= now;
    this.sendIn(Math.max(0, Math.min(SETTLE_MS, this.waitingSince + MAX_WAIT_MS - now)));
  }

  private sendIn(ms: number) {
    if (this.netTimer) clearTimeout(this.netTimer);
    this.netTimer = setTimeout(() => void this.flush(), ms);
  }

  // ---------------------------------------------------------------- sending

  private unsent(): string[] {
    return Object.keys(this.places)
      .filter((id) => !this.places[id].sent)
      .sort((a, b) => this.places[b].at - this.places[a].at);
  }

  /**
   * Send everything now (also what earlier sessions could not send). Never rejects: what does not go out
   * stays on the device. Screens that come into view meanwhile wait for the answer before they load (cache.ts).
   */
  async flush(): Promise<void> {
    this.dispose();
    this.failed = false;
    const ids = this.unsent();
    const now = this.sendAll(ids);
    if (ids.length) {
      mutating(this.client, now);
      this.changed();
    }
    // the device's copy is written while the request is on its way, not before it
    await this.sync();
    await Promise.all([now, this.sendAll(this.unsent())]);
    await this.sync();
  }

  /** Sends a waiting place along with a page download, while the radio is awake anyway. */
  flushIfPending(): void {
    if (isOnline() && this.unsent().length) void this.flush();
  }

  /** Tries again when the last save did not get through. */
  retry(): void {
    if (this.failed) this.flushIfPending();
  }

  private sendAll(ids: string[]): Promise<void> {
    return pool(ids, PARALLEL_SAVES, (id) => this.send(id));
  }

  /** Sends one chapter's place; asked again meanwhile, it sends the newer place after the answer, in order. */
  private send(id: string): Promise<void> {
    const busy = this.sending.get(id);
    if (busy) {
      this.again.add(id);
      return busy;
    }
    if (!this.places[id] || this.places[id].sent) return Promise.resolve();
    const work = this.sendLatest(id).finally(() => {
      this.sending.delete(id);
      this.again.delete(id);
    });
    this.sending.set(id, work);
    return work;
  }

  private async sendLatest(id: string): Promise<void> {
    do {
      this.again.delete(id);
      const p = this.places[id];
      if (!p || p.sent) return;
      try {
        await this.client.saveProgress(Number(id), p.page, p.pages, p.completed, p.offset, { timeoutMs: SEND_TIMEOUT_MS, keepalive: Platform.OS === 'web' });
      } catch (e) {
        const status = (e as { status?: number }).status;
        // 404: the chapter is gone (or hidden 18+); drop it. Anything else: try again later.
        if (status === 404 || status === 400 || status === 422) this.drop(id, p.at);
        else this.failed = true;
        return;
      }
      this.acked.set(id, ++this.clock);
      if (this.places[id]?.at === p.at) this.places[id] = { ...p, sent: true };
      this.dirty = true;
    } while (this.again.has(id));
  }

  // ---------------------------------------------------------------- on the device

  /** Brings the places in memory and on the device together (the later one of each chapter wins). */
  private sync(): Promise<void> {
    return this.lock(async () => {
      const stored = await this.storage.load();
      let found = false;
      for (const [id, p] of Object.entries(stored)) {
        if (p.at <= (this.dropped.get(id) ?? -1)) continue;
        const here = this.places[id];
        if (here && (here.at > p.at || (here.at === p.at && (here.sent || !p.sent)))) continue;
        this.places[id] = p;
        found ||= !p.sent;
      }
      if (found) this.changed();
      if (!this.dirty) return;
      this.dirty = false;
      const sent = Object.keys(this.places)
        .filter((id) => this.places[id].sent)
        .sort((a, b) => this.places[b].at - this.places[a].at);
      for (const id of sent.slice(KEPT_SENT)) delete this.places[id];
      await this.storage.save({ ...this.places });
    });
  }

  private drop(id: string, at: number) {
    const p = this.places[id];
    if (p && p.at > at) return;
    this.dropped.set(id, at);
    delete this.places[id];
    this.acked.delete(id);
    this.dirty = true;
  }

  // ---------------------------------------------------------------- asking

  /** The last place kept here for a chapter (`sent`: the server has it), or null. */
  async place(chapterId: number): Promise<KeptPlace | null> {
    const here = this.places[String(chapterId)];
    if (here) return here;
    await this.sync();
    return this.places[String(chapterId)] ?? null;
  }

  /** The server's answer replaces a place it already had: it may have been read on, or marked unread, elsewhere. */
  adopt(chapterId: number, server: Progress | null): void {
    const id = String(chapterId);
    const p = this.places[id];
    if (!p?.sent) return;
    if (!server) this.drop(id, p.at);
    else this.places[id] = { ...p, page: server.page, offset: server.offset ?? undefined, pages: server.pages, completed: server.completed };
    this.dirty = true;
    void this.sync();
  }

  /** Chapters that show as another one now (an admin merged two folders, 1.50.0): the later place of the two stays, under the new number. */
  async moved(chapters: { from: number; to: number }[]): Promise<void> {
    await this.sync();
    let some = false;
    for (const { from, to } of chapters) {
      const p = this.places[String(from)];
      if (!p || from === to) continue;
      const there = this.places[String(to)];
      if (!there || there.at < p.at) this.places[String(to)] = p;
      this.drop(String(from), p.at);
      some = true;
    }
    if (!some) return;
    this.changed();
    await this.sync();
  }

  /** Chapters marked read or unread by hand: the places kept here no longer count. */
  forget(chapterIds: number[]): void {
    for (const n of chapterIds) {
      const p = this.places[String(n)];
      if (p) this.drop(String(n), p.at);
    }
    this.changed();
    void this.sync();
  }

  /** Places a screen may not have from the server yet: not sent, or sent after it last loaded. */
  recent(): ReadonlyMap<number, KeptPlace> {
    const out = new Map<number, KeptPlace>();
    for (const [id, p] of Object.entries(this.places)) if (!p.sent || this.acked.has(id)) out.set(Number(id), p);
    return out;
  }

  /** Take this before loading from the server, and give it to `confirm` with the answer. */
  stamp(): number {
    return this.clock;
  }

  /** What the server had taken by `stamp` is in the answer for these chapters. */
  confirm(chapterIds: number[], stamp: number): void {
    let some = false;
    for (const n of chapterIds) {
      const at = this.acked.get(String(n));
      if (at !== undefined && at <= stamp) some = this.acked.delete(String(n));
    }
    // after the screen has drawn the answer
    if (some) setTimeout(() => this.changed(), 0);
  }

  private changed() {
    this.version++;
    for (const l of [...this.listeners]) l();
  }

  /** Told when a chapter is finished or places are sent, not on every scroll. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  /** Stops the timers (nothing is lost: `flush` or the next saver goes on). */
  dispose(): void {
    if (this.netTimer) clearTimeout(this.netTimer);
    if (this.localTimer) clearTimeout(this.localTimer);
    this.netTimer = null;
    this.localTimer = null;
    this.urgent = false;
    this.waitingSince = null;
  }
}

const savers = new WeakMap<Client, ProgressSaver>();

/** The signed-in client's saver: the reader writes to it, the screens under it read from it. */
export function progressSaver(client: Client): ProgressSaver {
  let s = savers.get(client);
  if (!s) savers.set(client, (s = new ProgressSaver(client)));
  return s;
}
