import { describe, expect, it } from 'vitest';

import type { OfflineEntry, OfflineIndex } from './offline-types';
import { planRingBuffer, shouldRunOpportunisticSync } from './ringBuffer';

const entry = (id: number, seriesId: number, bytes: number, source: 'pinned' | 'ring' = 'ring', at = 1000): OfflineEntry => ({
  chapterId: id,
  seriesId,
  seriesTitle: `Series ${seriesId}`,
  label: `Ch ${id}`,
  number: id,
  pages: 20,
  bytes,
  at,
  version: 'v1',
  source,
});

describe('Sliding-Window Commute Ring Buffer planner', () => {
  it('stages upcoming unread chapters for top active series and evicts completed N-2 ring chapters without touching pinned saves', () => {
    const index: OfflineIndex = {
      // Series 1: ch 1 (N-2 completed, ring -> evict), ch 2 (N-1 completed, ring -> keep cushion), ch 3 (pinned -> never touch)
      '1': entry(1, 1, 3_000_000, 'ring'),
      '2': entry(2, 1, 3_000_000, 'ring'),
      '3': entry(3, 1, 3_000_000, 'pinned'),
      // Series 99: dropped / no longer active -> ring entry evicted, pinned entry preserved
      '90': entry(90, 99, 3_000_000, 'ring'),
      '91': entry(91, 99, 3_000_000, 'pinned'),
    };
    const plan = planRingBuffer({
      activeSeries: [
        {
          seriesId: 1,
          seriesTitle: 'Solo',
          lastReadAt: '2026-12-23T12:00:00Z',
          chapters: [
            { id: 1, number: 1, label: 'Ch 1', completed: true },
            { id: 2, number: 2, label: 'Ch 2', completed: true },
            { id: 3, number: 3, label: 'Ch 3', completed: false },
            { id: 4, number: 4, label: 'Ch 4', completed: false },
            { id: 5, number: 5, label: 'Ch 5', completed: false },
            { id: 6, number: 6, label: 'Ch 6', completed: false },
          ],
        },
      ],
      index,
      budgetBytes: 50 * 1024 * 1024,
      estChapterBytes: 3_000_000,
    });

    expect(plan.toEvict).toEqual([1, 90]); // ch 2 cushion kept, ch 3 & 91 pinned untouched
    // Depth 4 unread chapters: ch 3 already pinned, so stages ch 4, 5, 6
    expect(plan.toStage.map((x) => x.chapterId)).toEqual([4, 5, 6]);
  });

  it('strictly enforces the byte ceiling and evicts lowest-priority ring entries first', () => {
    const index: OfflineIndex = {
      '10': entry(10, 1, 4_000_000, 'ring', 1), // N-1 completed cushion
      '11': entry(11, 1, 4_000_000, 'ring', 2), // next unread (highest priority)
      '12': entry(12, 1, 4_000_000, 'ring', 3), // 2nd unread
    };
    const plan = planRingBuffer({
      activeSeries: [
        {
          seriesId: 1,
          seriesTitle: 'Solo',
          lastReadAt: '2026-12-23T12:00:00Z',
          chapters: [
            { id: 10, number: 10, label: 'Ch 10', completed: true },
            { id: 11, number: 11, label: 'Ch 11', completed: false },
            { id: 12, number: 12, label: 'Ch 12', completed: false },
            { id: 13, number: 13, label: 'Ch 13', completed: false },
          ],
        },
      ],
      index,
      budgetBytes: 8_000_000, // only room for 2 chapters (8 MB)
      estChapterBytes: 4_000_000,
    });
    // Evicts N-1 completed cushion (10) first so 11 & 12 stay within 8 MB, and does not stage 13
    expect(plan.toEvict).toEqual([10]);
    expect(plan.toStage).toEqual([]);
  });

  it('evicts all ring chapters when budget is set to 0', () => {
    const index: OfflineIndex = {
      '1': entry(1, 1, 2_000_000, 'ring'),
      '2': entry(2, 1, 2_000_000, 'pinned'),
    };
    const plan = planRingBuffer({ activeSeries: [], index, budgetBytes: 0 });
    expect(plan.toEvict).toEqual([1]);
    expect(plan.toStage).toEqual([]);
  });
});

describe('opportunistic sync power & network constraints', () => {
  it('blocks sync on cellular (when wifiOnly), offline, low power mode, or background unplugged', () => {
    const base = { budgetMb: 100, wifiOnly: true, cellular: false, online: true, lowPowerMode: false, charging: true, batteryLevel: 0.7, background: true };
    expect(shouldRunOpportunisticSync(base)).toBe(true);
    expect(shouldRunOpportunisticSync({ ...base, cellular: true })).toBe(false);
    expect(shouldRunOpportunisticSync({ ...base, online: false })).toBe(false);
    expect(shouldRunOpportunisticSync({ ...base, lowPowerMode: true })).toBe(false);
    expect(shouldRunOpportunisticSync({ ...base, charging: false, batteryLevel: 0.6 })).toBe(false); // background requires charger
    expect(shouldRunOpportunisticSync({ ...base, background: false, charging: false, batteryLevel: 0.5 })).toBe(true); // foreground Wi-Fi ok >= 25%
    expect(shouldRunOpportunisticSync({ ...base, background: false, charging: false, batteryLevel: 0.15 })).toBe(false); // low battery pauses foreground too
  });
});
