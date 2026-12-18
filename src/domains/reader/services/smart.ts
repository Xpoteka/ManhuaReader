/**
 * Smart downloads (apps): the unread chapters of the series in My library the reader is on are saved by
 * themselves (model/smartDownloads.ts picks them). The watcher looks when the app starts, when it comes back
 * to the front, and every 15 minutes while it is open; never on mobile data, where a whole backlog would
 * eat the reader's plan (what is already queued goes on as usual).
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useDownloadsActions } from '../hooks/downloads';
import { seriesToSmartSave, takeTurns, unreadToSave } from '../model/smartDownloads';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { connectionNote } from '@/shared/lib/connection';
import { useSession } from '@/shared/session/session';

const EVERY_MS = 15 * 60_000;

export function useSmartDownloads() {
  const { client, status } = useSession();
  const { prefs } = usePrefs();
  const { supported, enqueue, getStateOf } = useDownloadsActions();
  const count = prefs.smartSeries;
  const active = supported && status === 'signedIn' && !!client && count > 0;

  useEffect(() => {
    if (!active || !client) return;
    let stopped = false;
    let looking = false;
    const look = async () => {
      if (looking || connectionNote() === 'cellular') return;
      looking = true;
      try {
        const picked = seriesToSmartSave(await client.library('mine'), count);
        const lists = [];
        for (const card of picked) {
          if (stopped) return;
          try {
            lists.push(unreadToSave(await client.series(card.id), getStateOf));
          } catch {
            // this series did not load: the others still save, and the next look tries again
          }
        }
        const items = takeTurns(lists);
        if (!stopped && items.length) enqueue(client, items);
      } catch {
        // offline or the server is away: the next look tries again
      } finally {
        looking = false;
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
  }, [active, client, count, enqueue, getStateOf]);
}

/** Mounted as a sibling leaf so watcher updates never re-render the root navigator or ThemeProvider. */
export function SmartDownloadsWatcher() {
  useSmartDownloads();
  return null;
}
