/** Offline downloads queue (Android and iOS): one chapter at a time, progress for the UI. */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import type { Client } from './api';
import { downloadChapter, loadIndex, offlineSupported, removeChapter } from './offline';
import type { OfflineIndex } from './offline-types';

export type QueueItem = { chapterId: number; label: string; seriesTitle: string };
export type Active = QueueItem & { done: number; total: number };

type DownloadsValue = {
  supported: boolean;
  index: OfflineIndex;
  queue: QueueItem[];
  active: Active | null;
  error: string | null;
  enqueue: (client: Client, items: QueueItem[]) => void;
  remove: (chapterIds: number[]) => Promise<void>;
  cancelAll: () => void;
  isOffline: (chapterId: number) => boolean;
  stateOf: (chapterId: number) => 'none' | 'queued' | 'downloading' | 'done';
};

const DownloadsContext = createContext<DownloadsValue | null>(null);

export function DownloadsProvider({ children }: { children: ReactNode }) {
  const [index, setIndex] = useState<OfflineIndex>({});
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [active, setActive] = useState<Active | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clientRef = useRef<Client | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void loadIndex().then(setIndex);
  }, []);

  // Work through the queue one chapter at a time.
  useEffect(() => {
    if (active || queue.length === 0 || !clientRef.current) return;
    const item = queue[0];
    const client = clientRef.current;
    const abort = new AbortController();
    abortRef.current = abort;
    setActive({ ...item, done: 0, total: 0 });
    (async () => {
      try {
        await downloadChapter(client, item.chapterId, (done, total) => setActive({ ...item, done, total }), abort.signal);
        setError(null);
      } catch (e) {
        if (!abort.signal.aborted) setError(`${item.seriesTitle} ${item.label}: ${(e as Error).message}`);
      } finally {
        setIndex(await loadIndex());
        setQueue((q) => q.filter((x) => x.chapterId !== item.chapterId));
        setActive(null);
      }
    })();
  }, [queue, active]);

  const enqueue = useCallback((client: Client, items: QueueItem[]) => {
    clientRef.current = client;
    setQueue((q) => {
      const have = new Set(q.map((x) => x.chapterId));
      return [...q, ...items.filter((x) => !have.has(x.chapterId))];
    });
  }, []);

  const remove = useCallback(async (ids: number[]) => {
    for (const id of ids) await removeChapter(id);
    setIndex(await loadIndex());
  }, []);

  const cancelAll = useCallback(() => {
    abortRef.current?.abort();
    setQueue([]);
  }, []);

  const isOffline = useCallback((id: number) => Boolean(index[String(id)]), [index]);

  const stateOf = useCallback(
    (id: number) => {
      if (active?.chapterId === id) return 'downloading' as const;
      if (index[String(id)]) return 'done' as const;
      if (queue.some((x) => x.chapterId === id)) return 'queued' as const;
      return 'none' as const;
    },
    [active, index, queue],
  );

  const value = useMemo(
    () => ({ supported: offlineSupported, index, queue, active, error, enqueue, remove, cancelAll, isOffline, stateOf }),
    [index, queue, active, error, enqueue, remove, cancelAll, isOffline, stateOf],
  );
  return <DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>;
}

export function useDownloads(): DownloadsValue {
  const v = useContext(DownloadsContext);
  if (!v) throw new Error('useDownloads outside DownloadsProvider');
  return v;
}
