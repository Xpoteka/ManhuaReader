/**
 * Automatic saving, "Next chapters" (the commute buffer before 1.49.0).
 * Opportunistic Sliding-Window Commute Ring Buffer service & OS background task
 * (docs/resilient-reading-paper.md §6.2–6.3).
 *
 * - Android: backed by Jetpack WorkManager via `expo-background-task`.
 * - iOS: backed by `BGTaskScheduler` (`BGProcessingTask`) via `expo-background-task`.
 * - Checks `expo-battery` (charging / battery level / Low Power Mode) and `expo-network` (Wi-Fi / online)
 *   before ever transferring a byte, so pre-staging incurs zero cellular battery tax.
 * - Also runs a gentle foreground Wi-Fi catch-up on launch/resume so the commute buffer stays warm even
 *   if the OS throttles overnight background windows.
 */
import * as BackgroundTask from 'expo-background-task';
import * as Battery from 'expo-battery';
import * as Network from 'expo-network';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { type ActiveSeriesPlan, planRingBuffer, shouldRunOpportunisticSync } from '../model/ringBuffer';
import { downloadChapter, loadIndex, offlineSupported, removeChapter } from './offline';
import { pagesLoading, pagesSettled, subscribePagesLoading } from './pagesLoading';
import { savedAutoSave } from '@/domains/settings/model/autoSave';
import { usePrefs, type Prefs } from '@/domains/settings/hooks/prefs';
import { Client } from '@/shared/api/client';
import { loadRaw } from '@/shared/lib/store';
import { getSecret } from '@/shared/session/secure';
import { useSession } from '@/shared/session/session';

export const COMMUTE_TASK = 'manhuareader-commute-buffer';
const MAX_CHAPTERS_PER_RUN = 3;
/** "No limit": far more than the few next chapters ever take. */
const NO_LIMIT_MB = 100_000;
const MIN_RUN_GAP_MS = 10 * 60_000;

let running: Promise<{ staged: number; evicted: number }> | null = null;
let runningSignal: AbortSignal | undefined;
let lastRunAt = 0;

async function readDevicePowerAndNet() {
  const [net, state, level, lowPower] = await Promise.all([
    Network.getNetworkStateAsync().catch(() => ({ type: Network.NetworkStateType.UNKNOWN, isConnected: true, isInternetReachable: true })),
    Battery.getBatteryStateAsync().catch(() => Battery.BatteryState.UNKNOWN),
    Battery.getBatteryLevelAsync().catch(() => -1),
    Battery.isLowPowerModeEnabledAsync().catch(() => false),
  ]);
  return {
    cellular: net.type === Network.NetworkStateType.CELLULAR,
    online: net.isConnected !== false && net.isInternetReachable !== false,
    charging: state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL,
    batteryLevel: typeof level === 'number' ? level : -1,
    lowPowerMode: Boolean(lowPower),
  };
}

/**
 * Runs one bounded Commute Ring Buffer synchronization pass:
 * 1. Verifies power & network constraints (`shouldRunOpportunisticSync`).
 * 2. Fetches top 3 active "Continue Reading" series + their chapter lists.
 * 3. Runs `planRingBuffer`: immediately evicts completed N-2 ring chapters and over-budget entries.
 * 4. Pre-stages up to MAX_CHAPTERS_PER_RUN upcoming chapters in compact compressed form.
 */
export async function syncCommuteBuffer(
  client: Client,
  opts: { budgetMb: number; wifiOnly: boolean; background: boolean; onIndexChanged?: () => void; signal?: AbortSignal },
): Promise<{ staged: number; evicted: number }> {
  if (!offlineSupported) return { staged: 0, evicted: 0 };
  if (running && !runningSignal?.aborted) return running;

  const prev = running;
  const waitQuiet = async (): Promise<boolean> => {
    if (opts.signal?.aborted) return false;
    if (!opts.background) await pagesSettled(opts.signal);
    return !opts.signal?.aborted;
  };

  const work = (async () => {
    if (prev) await prev.catch(() => {});
    if (opts.signal?.aborted) return { staged: 0, evicted: 0 };

    const dev = await readDevicePowerAndNet();
    if (opts.signal?.aborted) return { staged: 0, evicted: 0 };
    const index = await loadIndex();
    if (opts.signal?.aborted) return { staged: 0, evicted: 0 };
    const budgetBytes = Math.max(0, opts.budgetMb) * 1024 * 1024;

    // Even when offline or on battery, evict ring chapters immediately if user disabled the budget
    if (budgetBytes <= 0) {
      const plan = planRingBuffer({ activeSeries: [], index, budgetBytes: 0 });
      for (const id of plan.toEvict) await removeChapter(id);
      if (plan.toEvict.length) opts.onIndexChanged?.();
      return { staged: 0, evicted: plan.toEvict.length };
    }

    if (
      !shouldRunOpportunisticSync({
        budgetMb: opts.budgetMb,
        wifiOnly: opts.wifiOnly,
        background: opts.background,
        ...dev,
      })
    ) {
      return { staged: 0, evicted: 0 };
    }

    if (!(await waitQuiet())) return { staged: 0, evicted: 0 };
    const cont = await client.continueReading(5);
    const activeSeries: ActiveSeriesPlan[] = [];
    for (const card of cont.slice(0, 3)) {
      if (!(await waitQuiet())) return { staged: 0, evicted: 0 };
      try {
        const detail = await client.series(card.id);
        activeSeries.push({
          seriesId: detail.id,
          seriesTitle: detail.title,
          lastReadAt: card.last_read_at,
          chapters: detail.chapter_list.map((c) => ({
            id: c.id,
            number: c.number,
            label: c.label,
            completed: Boolean(c.progress?.completed),
          })),
        });
      } catch {
        // skip series whose detail failed transiently
      }
    }

    if (opts.signal?.aborted) return { staged: 0, evicted: 0 };
    const plan = planRingBuffer({ activeSeries, index, budgetBytes });
    let evicted = 0;
    for (const id of plan.toEvict) {
      await removeChapter(id);
      evicted++;
    }

    const hold = opts.background ? undefined : () => pagesSettled(opts.signal);
    let staged = 0;
    for (const item of plan.toStage.slice(0, MAX_CHAPTERS_PER_RUN)) {
      if (!(await waitQuiet())) break;
      try {
        await downloadChapter(client, item.chapterId, undefined, opts.signal, {
          quality: 'compact',
          source: 'ring',
          ...(hold ? { hold } : null),
        });
        staged++;
      } catch {
        // full disk or transient network drop: stop this pass cleanly
        break;
      }
    }
    if (evicted || staged) opts.onIndexChanged?.();
    if (!opts.signal?.aborted) lastRunAt = Date.now();
    return { staged, evicted };
  })().finally(() => {
    if (running === work) {
      running = null;
      runningSignal = undefined;
    }
  });

  running = work;
  runningSignal = opts.signal;
  return work;
}

/** Registers or unregisters the OS background pre-staging task (`WorkManager` / `BGTaskScheduler`). */
export async function configureCommuteBackgroundTask(enabled: boolean): Promise<void> {
  if (!offlineSupported) return;
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
    const isReg = await TaskManager.isTaskRegisteredAsync(COMMUTE_TASK);
    if (enabled && !isReg) {
      await BackgroundTask.registerTaskAsync(COMMUTE_TASK, { minimumInterval: 60 });
    } else if (!enabled && isReg) {
      await BackgroundTask.unregisterTaskAsync(COMMUTE_TASK);
    }
  } catch {
    // unsupported simulator / Expo Go: foreground Wi-Fi catch-up still works
  }
}

// Register top-level OS background task once when the bundle loads
try {
  TaskManager.defineTask(COMMUTE_TASK, async () => {
    try {
      const prefs = await loadRaw<Partial<Prefs>>('manhuareader.prefs', {});
      const auto = savedAutoSave(prefs);
      if (auto.autoSave !== 'next') return BackgroundTask.BackgroundTaskResult.Success;
      const acct = await loadRaw<{ server?: string; signedIn?: boolean } | null>('manhuareader.account', null);
      const token = await getSecret('manhuareader.token');
      if (!acct?.server || !acct.signedIn || !token) return BackgroundTask.BackgroundTaskResult.Success;
      const rawMedia = await getSecret('manhuareader.media');
      let mediaToken: string | undefined;
      if (rawMedia) {
        try {
          const parsed = JSON.parse(rawMedia) as { server?: string; token?: string; expires_at?: string };
          if (parsed.server === acct.server && parsed.token && (!parsed.expires_at || Date.parse(parsed.expires_at) > Date.now())) {
            mediaToken = parsed.token;
          }
        } catch {
          // ignore malformed media token
        }
      }
      const client = new Client(acct.server, token, undefined, mediaToken ? () => mediaToken : undefined);
      await syncCommuteBuffer(client, { budgetMb: auto.autoSaveMb || NO_LIMIT_MB, wifiOnly: auto.wifiOnlySync, background: true });
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
} catch {
  // tests / non-native environment
}

/** Mounted as a sibling leaf in RootLayout to manage OS background registration + foreground Wi-Fi catch-up. */
export function CommuteBufferWatcher({ onIndexChanged }: { onIndexChanged?: () => void }) {
  const { client, status } = useSession();
  const { prefs, loaded } = usePrefs();
  const on = loaded && prefs.autoSave === 'next';
  const cbRef = useRef(onIndexChanged);
  useEffect(() => {
    cbRef.current = onIndexChanged;
  }, [onIndexChanged]);

  useEffect(() => {
    if (!offlineSupported) return;
    void configureCommuteBackgroundTask(status === 'signedIn' && on);
  }, [status, on]);

  useEffect(() => {
    // turned off, what was saved ahead stays until it is read or removed (1.49.0)
    if (!offlineSupported || status !== 'signedIn' || !client || !on) return;
    const abort = new AbortController();
    let deferred = false;
    const kick = () => {
      if (abort.signal.aborted) return;
      if (Date.now() - lastRunAt < MIN_RUN_GAP_MS) return;
      if (pagesLoading()) {
        deferred = true;
        return;
      }
      deferred = false;
      void syncCommuteBuffer(client, {
        budgetMb: prefs.autoSaveMb || NO_LIMIT_MB,
        wifiOnly: prefs.wifiOnlySync,
        background: false,
        signal: abort.signal,
        onIndexChanged: () => cbRef.current?.(),
      }).catch(() => {});
    };
    kick();
    const appSub = AppState.addEventListener('change', (s) => {
      if (s === 'active') kick();
    });
    const pagesSub = subscribePagesLoading(() => {
      if (!pagesLoading() && deferred) kick();
    });
    return () => {
      abort.abort();
      appSub.remove();
      pagesSub();
    };
  }, [client, status, on, prefs.autoSaveMb, prefs.wifiOnlySync]);

  return null;
}
