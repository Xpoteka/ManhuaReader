import { expect, test, vi } from 'vitest';

import type { ListLink } from '@/domains/lists/model/types';

import { sitesTouched } from '../model/library';
import { type Ask, askSeriesRemoval } from './removal';

const link = (over: Partial<ListLink> = {}) => ({ service: 'anilist', name: 'AniList', linked: true, add_to_list: true, content: 'all', ...over }) as ListLink;
const s = { title: 'Solo', adult: false, my_status: 'reading' as const };

test('only the lists a removal changes are named, each once', () => {
  expect(sitesTouched([link(), link({ id: 2 }), link({ name: 'MyAnimeList' })], s)).toEqual(['AniList', 'MyAnimeList']);
  expect(sitesTouched([link({ linked: false }), link({ add_to_list: false }), link({ content: 'adult' })], s)).toEqual([]);
  expect(sitesTouched([link({ content: 'safe' })], { ...s, adult: true })).toEqual([]);
  expect(sitesTouched([link({ content: 'adult' })], { ...s, adult: true })).toEqual(['AniList']);
  // the server leaves these as they are
  expect(sitesTouched([link()], { ...s, my_status: 'completed' })).toEqual([]);
});

test('the question names the linked list, and is asked without it when the lists do not answer', async () => {
  const ask = vi.fn<Ask>(async () => true);
  expect(await askSeriesRemoval({ lists: async () => [link()] }, ask, s)).toBe(true);
  expect(ask.mock.lastCall![0].text).toContain('On AniList it is marked Dropped');
  await askSeriesRemoval({ lists: () => Promise.reject(new Error('away')) }, ask, s);
  expect(ask.mock.lastCall![0].text).not.toContain('Dropped');
  vi.useFakeTimers();
  const slow = askSeriesRemoval({ lists: () => new Promise(() => {}) }, ask, s);
  await vi.advanceTimersByTimeAsync(1500);
  expect(await slow).toBe(true);
  vi.useRealTimers();
});
