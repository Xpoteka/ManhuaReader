// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import { DEFAULT_PREFS } from '@/domains/settings/hooks/prefs';
import { DownloadsProvider, useDownloads, useDownloadsActions, useDownloadsIndex, useDownloadsStatus } from './downloads';

let emitProgress: ((done: number, total: number) => void) | null = null;
let finishDownload: (() => void) | null = null;

vi.mock('@/domains/settings/hooks/prefs', async (orig) => {
  const actual = await orig<typeof import('@/domains/settings/hooks/prefs')>();
  return { ...actual, usePrefs: () => ({ prefs: actual.DEFAULT_PREFS, loaded: true, update: () => {}, modeFor: () => 'vertical', setSeriesMode: () => {} }) };
});

vi.mock('../services/offline', () => ({
  offlineSupported: true,
  loadIndex: vi.fn(async () => ({})),
  warmOfflineCovers: vi.fn(async () => {}),
  removeChapter: vi.fn(async () => {}),
  downloadChapter: vi.fn(async (_c: Client, _id: number, onProgress?: (done: number, total: number) => void) => {
    emitProgress = onProgress ?? null;
    await new Promise<void>((resolve) => {
      finishDownload = resolve;
    });
    return { chapterId: 10, seriesId: 1, seriesTitle: 'S', label: 'Ch 1', number: 1, pages: 20, bytes: 1000, at: Date.now(), version: '1' };
  }),
}));

beforeEach(() => {
  emitProgress = null;
  finishDownload = null;
  vi.useFakeTimers();
});

describe('DownloadsProvider context isolation', () => {
  it('does not re-render actions, index, or status consumers during 4 Hz page progress ticks', async () => {
    const counts = { actions: 0, index: 0, status: 0, progress: 0 };
    let enqueueFn: ReturnType<typeof useDownloadsActions>['enqueue'] | null = null;

    function ActionsSpy() {
      counts.actions++;
      const a = useDownloadsActions();
      enqueueFn = a.enqueue;
      return null;
    }
    function IndexSpy() {
      counts.index++;
      useDownloadsIndex();
      return null;
    }
    function StatusSpy() {
      counts.status++;
      useDownloadsStatus();
      return null;
    }
    function ProgressSpy() {
      counts.progress++;
      useDownloads();
      return null;
    }

    render(
      <DownloadsProvider>
        <ActionsSpy />
        <IndexSpy />
        <StatusSpy />
        <ProgressSpy />
      </DownloadsProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const dummyClient = {} as Client;
    await act(async () => {
      enqueueFn!(dummyClient, [{ chapterId: 10, label: 'Ch 1', seriesTitle: 'S' }]);
      await Promise.resolve();
    });

    const beforeTicks = { ...counts };

    // Simulate 10 page progress ticks spaced 300ms apart (past the 250ms throttle)
    for (let i = 1; i <= 10; i++) {
      vi.advanceTimersByTime(300);
      await act(async () => {
        emitProgress?.(i, 20);
      });
    }

    expect(counts.progress).toBeGreaterThanOrEqual(beforeTicks.progress + 10);
    expect(counts.actions).toBe(beforeTicks.actions);
    expect(counts.index).toBe(beforeTicks.index);
    expect(counts.status).toBe(beforeTicks.status);

    await act(async () => {
      finishDownload?.();
      await Promise.resolve();
    });
    vi.useRealTimers();
    expect(DEFAULT_PREFS.mode).toBe('vertical');
  });
});
