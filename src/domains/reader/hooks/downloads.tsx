/**
 * Offline downloads queue (Android and iOS): one chapter at a time, progress for the UI. The queue is
 * kept on the device and goes on after the app was closed; at start, half-downloaded chapters are
 * cleaned up first. A full device stops the queue.
 */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import type { Client } from '@/shared/api/client';
import { SessionContext } from '@/shared/session/session';
import { byNewSeries } from '../model/merged';
import { adoptMerged, cleanUpOffline, downloadChapter, loadIndex, offlineSupported, promoteChapter, removeChapter, warmOfflineCovers } from '../services/offline';
import { pagesLoading, pagesSettled, subscribePagesLoading } from '../services/pagesLoading';
import { progressSaver } from '../services/progress';
import { mayAutoSave, NoSpaceError, queueToResume, queueToSave, type OfflineIndex, type QueueItem, type SavedQueue } from '../model/offline-types';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { isCellular } from '@/shared/lib/connection';
import { loadRaw, save } from '@/shared/lib/store';

/** When each saved chapter was finished (ms), for "Tidy up after reading". */
const FINISHED_KEY = 'manhuareader.finishedOffline';
/** The chapters waiting to download, with the server they are for (SavedQueue). */
const QUEUE_KEY = 'manhuareader.downloadQueue';
export const TIDY_AFTER_MS = 7 * 86_400_000;

/** Saved chapters that were finished more than a week ago. Pure, unit tested. */
export function chaptersToTidy(index: OfflineIndex, finished: Record<string, number>, now = Date.now()): number[] {
  return Object.keys(index)
    .filter((id) => finished[id] !== undefined && now - finished[id] >= TIDY_AFTER_MS)
    .map(Number);
}

export type { QueueItem };
export type Active = QueueItem & { done: number; total: number };

type DownloadsValue = {
  supported: boolean;
  index: OfflineIndex;
  queue: QueueItem[];
  active: Active | null;
  error: string | null;
  enqueue: (client: Client, items: QueueItem[]) => void;
  remove: (chapterIds: number[]) => Promise<void>;
  refreshIndex: () => Promise<void>;
  cancelAll: () => void;
  isOffline: (chapterId: number) => boolean;
  /** The reader finished a chapter: remembered for "Tidy up after reading" and for the next chapters saved by themselves. */
  markFinished: (chapterId: number) => void;
  stateOf: (chapterId: number) => 'none' | 'queued' | 'downloading' | 'done';
};

export type DownloadsActionsValue = {
  supported: boolean;
  enqueue: (client: Client, items: QueueItem[]) => void;
  remove: (chapterIds: number[]) => Promise<void>;
  refreshIndex: () => Promise<void>;
  cancelAll: () => void;
  markFinished: (chapterId: number) => void;
  /** Reads the latest state of a chapter without subscribing the caller to 4 Hz progress updates. */
  getStateOf: (chapterId: number) => 'none' | 'queued' | 'downloading' | 'done';
};

export type DownloadsIndexValue = {
  supported: boolean;
  index: OfflineIndex;
  isOffline: (chapterId: number) => boolean;
};

export type DownloadsStatusValue = DownloadsIndexValue & {
  stateOf: (chapterId: number) => 'none' | 'queued' | 'downloading' | 'done';
};

const DownloadsContext = createContext<DownloadsValue | null>(null);
const DownloadsActionsContext = createContext<DownloadsActionsValue | null>(null);
const DownloadsIndexContext = createContext<DownloadsIndexValue | null>(null);
const DownloadsStatusContext = createContext<DownloadsStatusValue | null>(null);

export function DownloadsProvider({ children }: { children: ReactNode }) {
  const [index, setIndex] = useState<OfflineIndex>({});
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [active, setActive] = useState<Active | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clientRef = useRef<Client | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // the queue starts once half-downloaded chapters are cleaned up
  const [ready, setReady] = useState(false);
  const resuming = useRef(false);
  const [restored, setRestored] = useState(false);
  // the session may be missing (tests): then nothing is resumed and the queue needs enqueue's client
  const session = useContext(SessionContext);
  const server = session?.status === 'signedIn' ? (session.account?.server ?? null) : null;
  const sessionClient = session?.client ?? null;

  const { prefs, update } = usePrefs();

  useEffect(() => {
    void (async () => {
      try {
        await cleanUpOffline();
      } catch {
        // nothing cleaned up: the files stay as they were
      }
      setIndex(await loadIndex());
      setReady(true);
    })();
    void warmOfflineCovers();
  }, []);

  // Go on with the queue the app was closed with, once signed in to the same server.
  useEffect(() => {
    if (!ready || !server || resuming.current) return;
    resuming.current = true;
    void (async () => {
      const saved = await loadRaw<SavedQueue | null>(QUEUE_KEY, null);
      const items = queueToResume(saved, server, await loadIndex());
      if (items.length) {
        setQueue((q) => {
          const have = new Set(q.map((x) => x.chapterId));
          return [...q, ...items.filter((x) => !have.has(x.chapterId))];
        });
      }
      setRestored(true);
    })();
  }, [ready, server]);

  // An admin merged two folders of one title (1.50.0): what is saved of the one that went away goes along
  const adopted = useRef(false);
  useEffect(() => {
    if (!ready || !sessionClient || adopted.current) return;
    if (!Object.keys(index).length && !Object.keys(prefs.keep).length) return;
    adopted.current = true;
    void (async () => {
      const merged = await sessionClient.merged();
      if (!merged.series.length) return;
      await progressSaver(sessionClient).moved(merged.chapters);
      if (await adoptMerged(merged)) setIndex(await loadIndex());
      const patch = { keep: byNewSeries(prefs.keep, merged), seriesMode: byNewSeries(prefs.seriesMode, merged), seriesDirection: byNewSeries(prefs.seriesDirection, merged) };
      if (patch.keep !== prefs.keep || patch.seriesMode !== prefs.seriesMode || patch.seriesDirection !== prefs.seriesDirection) update(patch);
    })().catch(() => {
      // offline, or a server before 1.50.0: nothing was merged that this device could know of
    });
  }, [ready, sessionClient, index, prefs, update]);

  // Keep the queue on the device (not before the kept one came back, or it would be overwritten).
  useEffect(() => {
    if (!restored || !server) return;
    void save(QUEUE_KEY, queueToSave(queue, server));
  }, [queue, server, restored]);

  // Tidy up after reading: on start and whenever the list changes, chapters finished a week ago leave.
  useEffect(() => {
    if (!prefs.tidyUp || !offlineSupported || !Object.keys(index).length) return;
    void (async () => {
      const finished = await loadRaw<Record<string, number>>(FINISHED_KEY, {});
      const old = chaptersToTidy(index, finished);
      if (!old.length) return;
      for (const id of old) {
        await removeChapter(id);
        delete finished[String(id)];
      }
      await save(FINISHED_KEY, finished);
      setIndex(await loadIndex());
    })();
  }, [prefs.tidyUp, index]);

  const markFinished = useCallback((chapterId: number) => {
    void (async () => {
      const finished = await loadRaw<Record<string, number>>(FINISHED_KEY, {});
      if (!finished[String(chapterId)]) {
        finished[String(chapterId)] = Date.now();
        await save(FINISHED_KEY, finished);
      }
      // chapters saved ahead by themselves leave once read, but for the last one of each series
      const idx = await loadIndex();
      const finishedEntry = idx[String(chapterId)];
      if (!finishedEntry) return;
      const completedRingSameSeries = Object.values(idx)
        .filter((e) => e.seriesId === finishedEntry.seriesId && e.source === 'ring' && finished[String(e.chapterId)] !== undefined)
        .sort((a, b) => a.number - b.number);
      if (completedRingSameSeries.length > 1) {
        for (const old of completedRingSameSeries.slice(0, -1)) await removeChapter(old.chapterId);
        setIndex(await loadIndex());
      }
    })();
  }, []);

  const refreshIndex = useCallback(async () => {
    setIndex(await loadIndex());
  }, []);

  // Work through the queue one chapter at a time.
  const { offlineQuality, autoSave, autoSaveMb, wifiOnlySync } = prefs;
  // while the reader waits for pages, only what the reader asked for is saved (1.52.0)
  const held = useSyncExternalStore(subscribePagesLoading, pagesLoading, pagesLoading);
  useEffect(() => {
    const client = clientRef.current ?? sessionClient;
    if (!ready || active || queue.length === 0 || !client) return;
    const item = held ? queue.find((x) => !x.auto) : queue[0];
    if (!item) return;
    // saving by itself was turned off, reached its limit or is on mobile data now: what the reader asked for goes on
    if (item.auto && !mayAutoSave({ autoSave, autoSaveMb, wifiOnlySync }, index, isCellular())) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the queue is worked through here
      setQueue((q) => q.filter((x) => !x.auto));
      return;
    }
    const abort = new AbortController();
    abortRef.current = abort;
    setActive({ ...item, done: 0, total: 0 });
    (async () => {
      try {
        // every screen that shows what is saved draws again on a change here: the bar moves at most 4 times a second (1.11.0)
        let shown = 0;
        await downloadChapter(
          client,
          item.chapterId,
          (done, total) => {
            const now = Date.now();
            if (done < total && now - shown < 250) return;
            shown = now;
            setActive({ ...item, done, total });
          },
          abort.signal,
          { quality: offlineQuality, source: 'pinned', auto: item.auto, hold: item.auto ? () => pagesSettled(abort.signal) : undefined },
        );
        setError(null);
      } catch (e) {
        if (e instanceof NoSpaceError) {
          // the next chapter would not fit either: stop, and say why
          setError((e as Error).message);
          setQueue([]);
        } else if (!abort.signal.aborted) setError(`${item.seriesTitle} ${item.label}: ${(e as Error).message}`);
      } finally {
        setIndex(await loadIndex());
        setQueue((q) => q.filter((x) => x.chapterId !== item.chapterId));
        setActive(null);
      }
    })();
  }, [queue, active, ready, held, sessionClient, offlineQuality, index, autoSave, autoSaveMb, wifiOnlySync]);

  const enqueue = useCallback(
    (client: Client, items: QueueItem[]) => {
      clientRef.current = client;
      const toQueue: QueueItem[] = [];
      const toPromote: number[] = [];
      for (const it of items) {
        const existing = index[String(it.chapterId)];
        if (existing?.source === 'ring') toPromote.push(it.chapterId);
        else toQueue.push(it);
      }
      if (toPromote.length) {
        void (async () => {
          for (const id of toPromote) await promoteChapter(id);
          setIndex(await loadIndex());
        })();
      }
      if (toQueue.length) {
        setQueue((q) => {
          const have = new Set(q.map((x) => x.chapterId));
          // the reader asked for a chapter that waited to be saved by itself: now it is theirs
          const asked = new Set(toQueue.filter((x) => !x.auto).map((x) => x.chapterId));
          const kept = q.map((x) => (x.auto && asked.has(x.chapterId) ? { ...x, auto: undefined } : x));
          return [...kept, ...toQueue.filter((x) => !have.has(x.chapterId))];
        });
      }
    },
    [index],
  );

  const remove = useCallback(async (ids: number[]) => {
    for (const id of ids) await removeChapter(id);
    setIndex(await loadIndex());
  }, []);

  const cancelAll = useCallback(() => {
    abortRef.current?.abort();
    setQueue([]);
  }, []);

  const isOffline = useCallback((id: number) => Boolean(index[String(id)]), [index]);

  // Only the chapter id that is downloading, not its 4 Hz page count: screens showing status icons don't redraw on every tick.
  const activeId = active?.chapterId ?? null;
  const queuedIds = useMemo(() => new Set(queue.map((x) => x.chapterId)), [queue]);
  const stateOf = useCallback(
    (id: number) => {
      if (activeId === id) return 'downloading' as const;
      if (index[String(id)]) return 'done' as const;
      if (queuedIds.has(id)) return 'queued' as const;
      return 'none' as const;
    },
    [activeId, index, queuedIds],
  );
  const stateOfRef = useRef(stateOf);
  useEffect(() => {
    stateOfRef.current = stateOf;
  }, [stateOf]);
  const getStateOf = useCallback((id: number) => stateOfRef.current(id), []);

  const actionsValue = useMemo<DownloadsActionsValue>(
    () => ({ supported: offlineSupported, enqueue, remove, refreshIndex, cancelAll, markFinished, getStateOf }),
    [enqueue, remove, refreshIndex, cancelAll, markFinished, getStateOf],
  );
  const indexValue = useMemo<DownloadsIndexValue>(() => ({ supported: offlineSupported, index, isOffline }), [index, isOffline]);
  const statusValue = useMemo<DownloadsStatusValue>(() => ({ supported: offlineSupported, index, isOffline, stateOf }), [index, isOffline, stateOf]);
  const value = useMemo(
    () => ({ supported: offlineSupported, index, queue, active, error, enqueue, remove, refreshIndex, cancelAll, isOffline, stateOf, markFinished }),
    [index, queue, active, error, enqueue, remove, refreshIndex, cancelAll, isOffline, stateOf, markFinished],
  );
  return (
    <DownloadsActionsContext.Provider value={actionsValue}>
      <DownloadsIndexContext.Provider value={indexValue}>
        <DownloadsStatusContext.Provider value={statusValue}>
          <DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>
        </DownloadsStatusContext.Provider>
      </DownloadsIndexContext.Provider>
    </DownloadsActionsContext.Provider>
  );
}

export function useDownloads(): DownloadsValue {
  const v = useContext(DownloadsContext);
  if (!v) throw new Error('useDownloads outside DownloadsProvider');
  return v;
}

/** Stable download actions; never re-renders on download progress or index changes. */
export function useDownloadsActions(): DownloadsActionsValue {
  const v = useContext(DownloadsActionsContext);
  if (!v) throw new Error('useDownloadsActions outside DownloadsProvider');
  return v;
}

/** Saved chapters index only; re-renders only when a chapter finishes saving or is removed, never during 4 Hz progress. */
export function useDownloadsIndex(): DownloadsIndexValue {
  const v = useContext(DownloadsIndexContext);
  if (!v) throw new Error('useDownloadsIndex outside DownloadsProvider');
  return v;
}

/** Saved index + per-chapter state (none/queued/downloading/done); never re-renders on 4 Hz page-count progress ticks. */
export function useDownloadsStatus(): DownloadsStatusValue {
  const v = useContext(DownloadsStatusContext);
  if (!v) throw new Error('useDownloadsStatus outside DownloadsProvider');
  return v;
}
