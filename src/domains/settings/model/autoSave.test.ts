import { describe, expect, it } from 'vitest';

import { DEFAULT_AUTO_SAVE, limitChoices, pickAutoSave, savedAutoSave } from './autoSave';

describe('automatic saving', () => {
  it('carries over what an older app was set to', () => {
    expect(savedAutoSave({})).toEqual(DEFAULT_AUTO_SAVE);
    expect(savedAutoSave({ commuteBufferMb: 200, wifiOnlySync: false })).toEqual({ autoSave: 'next', autoSaveMb: 200, autoSaveSeries: 0, wifiOnlySync: false });
    expect(savedAutoSave({ commuteBufferMb: 0, smartSeries: 0 }).autoSave).toBe('off');
    expect(savedAutoSave({ commuteBufferMb: 100, smartSeries: 5, wifiOnlySync: false })).toEqual({ autoSave: 'all', autoSaveMb: 0, autoSaveSeries: 5, wifiOnlySync: true });
  });
  it('keeps the new choice over leftovers', () => {
    expect(savedAutoSave({ autoSave: 'off', autoSaveMb: 500, commuteBufferMb: 200, smartSeries: 5 })).toEqual({ autoSave: 'off', autoSaveMb: 500, autoSaveSeries: 0, wifiOnlySync: true });
  });
  it('gives "all unread" room, and never takes a larger limit away', () => {
    expect(pickAutoSave(DEFAULT_AUTO_SAVE, 'all')).toEqual({ autoSave: 'all', autoSaveSeries: 0, autoSaveMb: 2000 });
    expect(pickAutoSave({ ...DEFAULT_AUTO_SAVE, autoSaveMb: 0 }, 'all').autoSaveMb).toBe(0);
    expect(pickAutoSave({ ...DEFAULT_AUTO_SAVE, autoSave: 'all', autoSaveSeries: 5 }, 'all')).toEqual({});
  });
  it('offers the limit an older app had too', () => {
    expect(limitChoices(100)).toEqual([100, 500, 2000, 0]);
    expect(limitChoices(200)).toEqual([100, 200, 500, 2000, 0]);
  });
});
