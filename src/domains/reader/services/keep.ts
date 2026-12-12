/**
 * "Keep on this device" (apps): new chapters of a kept series are saved as they arrive. The series page
 * saves what is missing when it opens; this watcher looks at the newest chapters when the app starts, when
 * it comes back to the front, and every 15 minutes while it is open.
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { Update } from '@/domains/calendar/model/types';
import { useDownloads, type QueueItem } from '../hooks/downloads';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { useSession } from '@/shared/session/session';

const EVERY_MS = 15 * 60_000;

/** Unread chapters of kept series that are not on the device, queued or saving. Pure, unit tested. */
export function chaptersToKeep(
  updates: Update[],
  keep: Record<string, boolean>,
  stateOf: (chapterId: number) => 'none' | 'queued' | 'downloading' | 'done',
): QueueItem[] {
  return updates
    .filter((u) => keep[String(u.series_id)] && !u.progress?.completed && stateOf(u.id) === 'none')
    .map((u) => ({ chapterId: u.id, label: u.label, seriesTitle: u.series_title }));
}

export function useKeepOnDevice() {
  const { client, status } = useSession();
  const { prefs } = usePrefs();
  const downloads = useDownloads();
  const anyKept = Object.values(prefs.keep).some(Boolean);
  // the latest queue state, read when the watcher looks (not when it started)
  const stateOf = useRef(downloads.stateOf);
  useEffect(() => {
    stateOf.current = downloads.stateOf;
  }, [downloads.stateOf]);
  const active = downloads.supported && status === 'signedIn' && !!client && anyKept;

  useEffect(() => {
    if (!active || !client) return;
    let stopped = false;
    const look = async () => {
      try {
        const updates = await client.updates(100, 'mine');
        if (stopped) return;
        const items = chaptersToKeep(updates, prefs.keep, stateOf.current);
        if (items.length) downloads.enqueue(client, items);
      } catch {
        // offline or the server is away: the next look tries again
      }
    };
    void look();
    const timer = setInterval(() => void look(), EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void look());
    return () => {
      stopped = true;
      clearInterval(timer);
      sub.remove();
    };
    // the queue's own state changes often; looking again is only needed when what is kept changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, client, prefs.keep]);
}
