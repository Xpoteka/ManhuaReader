import { expect, test } from 'vitest';

import type { ListLink, SeriesListInfo } from '../api';
import { accountName, ago, contentOf, entryLine, linkLine, listRef, scoreText, statusLabel, summaryText } from '../lists';

const summary = { at: '', entries: 0, matched: 0, unmatched: 0, added: 0, listed: 0, read_here: 0, read_there: 0, rated_here: 0, rated_there: 0 };

test('scores show out of 10', () => {
  expect(scoreText(80)).toBe('8');
  expect(scoreText(85)).toBe('8.5');
  expect(scoreText(null)).toBeNull();
  expect(scoreText(0)).toBeNull();
});

test('what a sync did, in words', () => {
  expect(summaryText(summary, 'AniList')).toBe('Nothing new.');
  expect(summaryText({ ...summary, added: 3, read_here: 1, rated_there: 2 }, 'AniList')).toBe(
    'Added 3 series to your library, marked 1 chapter read here, synced 2 ratings.',
  );
  expect(summaryText({ ...summary, listed: 1 }, 'MyAnimeList')).toBe('Put 1 series on MyAnimeList.');
  expect(summaryText({ ...summary, skipped_adult: 2 }, 'AniList')).toBe('Nothing new. Left out 2 18+ series.');
  expect(summaryText({ ...summary, skipped_other: 1 }, 'AniList')).toBe("Nothing new. Left out 1 series that isn't 18+.");
  expect(summaryText({ ...summary, skipped_adult: 1, skipped_other: 3 }, 'AniList')).toBe("Nothing new. Left out 1 18+ series and 3 series that aren't 18+.");
});

test('the line under each list', () => {
  const l = { linked: false, available: true, account: null, last_sync_at: null } as ListLink;
  expect(linkLine(l)).toBe('Not linked');
  expect(linkLine({ ...l, available: false })).toBe('Not set up on this server yet');
  const now = Date.parse('2026-12-06T12:00:00Z');
  expect(linkLine({ ...l, linked: true, account: 'alice', last_sync_at: '2026-12-06T11:55:00Z' }, now)).toBe('Signed in as alice, synced 5 minutes ago');
  expect(ago('2026-12-06T09:00:00Z', now)).toBe('3 hours ago');
});

test('one list on a series page', () => {
  const i = {
    name: 'AniList',
    remote_id: 1,
    matched_by: 'id',
    on_list: true,
    status: 'reading',
    progress: 12,
    total_chapters: 40,
    score: 85,
  } as SeriesListInfo;
  expect(entryLine(i)).toBe('Reading, chapter 12 of 40, 8.5 out of 10');
  expect(entryLine({ ...i, on_list: false })).toBe('Not on your AniList list yet');
  expect(entryLine({ ...i, remote_id: null })).toBe("Not found on AniList, so it doesn't sync");
  expect(entryLine({ ...i, matched_by: 'none' })).toBe('Not on AniList');
  expect(entryLine({ ...i, adult_off: true })).toBe('18+, not synced with AniList');
  expect(entryLine({ ...i, adult_off: true, left_out: 'adult' })).toBe('18+, not synced with AniList');
  expect(entryLine({ ...i, adult_off: true, left_out: 'other' })).toBe('Not 18+, and this AniList account is for 18+ only');
  expect(statusLabel(null)).toBe('Not on the list');
});

test('several accounts of one site', () => {
  expect(accountName({ name: 'AniList', account: 'alice' }, false)).toBe('AniList');
  expect(accountName({ name: 'AniList', account: 'alice' }, true)).toBe('AniList (alice)');
  expect(listRef({ id: 7, service: 'anilist' })).toBe(7);
  expect(listRef({ id: null, service: 'mal' })).toBe('mal');
  expect(listRef({ service: 'mal' })).toBe('mal'); // a server before 1.19.0
  expect(contentOf({ content: 'adult', sync_adult: true })).toBe('adult');
  expect(contentOf({ sync_adult: false })).toBe('safe');
  expect(contentOf({})).toBe('all');
});
