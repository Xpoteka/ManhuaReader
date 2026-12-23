/**
 * "Keep on this device" (apps): new chapters of a kept series are saved as they arrive. The series page
 * saves what is missing when it opens; this watcher looks at the newest chapters when the app starts, when
 * it comes back to the front, and every 15 minutes while open on Wi-Fi (never waking a sleeping cellular
 * radio for background polling, docs/resilient-reading-paper.md §6.3 / B8).
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';

import type { Update } from '@/domains/calendar/model/types';
import { useDownloadsActions, type QueueItem } from '../hooks/downloads';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { isCellular, isOnline } from '@/shared/lib/connection';
import { useSession } from '@/shared/session/session';

const EVERY_MS = 15 * 60_000;

/** Whether a background poll should run right now (respecting Wi-Fi-only preference and connectivity). */
export function shouldPollKeep(wifiOnly: boolean, cellular = isCellular(), online = isOnline()): boolean {
  if (!online) return false;
  if (wifiOnly && cellular) return false;
  return true;
}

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
  const { supported, enqueue, getStateOf } = useDownloadsActions();
  const anyKept = Object.values(prefs.keep).some(Boolean);
  const active = supported && status === 'signedIn' && !!client && anyKept;

  useEffect(() => {
    if (!active || !client) return;
    let stopped = false;
    const look = async () => {
      if (!shouldPollKeep(prefs.wifiOnlySync)) return;
      try {
        const updates = await client.updates(100, 'mine');
        if (stopped) return;
        const items = chaptersToKeep(updates, prefs.keep, getStateOf);
        if (items.length) enqueue(client, items);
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
  }, [active, client, prefs.keep, prefs.wifiOnlySync, enqueue, getStateOf]);
}

/** Mounted as a sibling leaf so watcher updates never re-render the root navigator or ThemeProvider. */
export function KeepOnDeviceWatcher() {
  useKeepOnDevice();
  return null;
}
