import { describe, expect, it, vi } from 'vitest';

import type { Me } from '@/domains/account/model/types';
import type { Client } from '@/shared/api/client';
import { cached, invalidate } from '@/shared/api/cache';
import {
  type AgendaExtras,
  type AgendaLocal,
  agendaExtrasKey,
  agendaLocalKey,
  agendaScope,
  calendarFlags,
  fetchAgendaExtras,
  fetchAgendaLocal,
  warmCalendar,
} from './warm';

const makeMe = (over: Partial<Me> = {}): Me => ({
  id: 1,
  username: 'alice',
  role: 'reader',
  admin: false,
  allow_adult: false,
  has_password: true,
  created_at: '2026-01-01T00:00:00Z',
  imported: false,
  version: '1.35.0',
  show_adult: false,
  show_adult_choice: null,
  server_shows_adult: false,
  can_change_password: true,
  scraper: true,
  chaptarr: false,
  books: { ebooks: 0, audiobooks: 0 },
  ...over,
});

function fakeClient(opts: { failCalendar?: boolean; failUpcoming?: boolean } = {}) {
  const calls: string[] = [];
  const client = {
    releases: vi.fn(async (before?: string, days = 14) => {
      calls.push(`releases:${before ?? 'now'}:${days}`);
      return { days: [{ day: '2026-12-18', items: [] }], more: false, before: null };
    }),
    arrivedBooks: vi.fn(async (after: string) => {
      calls.push(`arrived:${after}`);
      return [];
    }),
    calendar: vi.fn(async (start?: string, end?: string, _scope = 'server', fresh = false) => {
      calls.push(`calendar:${start}:${end}${fresh ? ':fresh' : ''}`);
      if (opts.failCalendar) throw new Error('scraper down');
      return { connected: true, entries: [], watch: [] };
    }),
    upcomingBooks: vi.fn(async (start?: string, end?: string, fresh = false) => {
      calls.push(`upcoming:${start}:${end}${fresh ? ':fresh' : ''}`);
      if (opts.failUpcoming) throw new Error('chaptarr down');
      return { connected: true, items: [] };
    }),
  };
  return { client: client as unknown as Client, calls };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('calendar warming', () => {
  it('derives stable flags and cache keys from account settings', () => {
    expect(calendarFlags(null)).toEqual({ adultKey: 'adult-off', connected: false, hasBooks: false, chaptarr: false });
    expect(calendarFlags(makeMe({ show_adult: true, scraper: true, chaptarr: true, books: { ebooks: 2, audiobooks: 0 } }))).toEqual({
      adultKey: 'adult-on',
      connected: true,
      hasBooks: true,
      chaptarr: true,
    });
    expect(agendaLocalKey('adult-off', false, 'mine')).toBe('agenda-local-adult-off-false-mine');
    expect(agendaLocalKey('adult-off', false)).toBe('agenda-local-adult-off-false');
    expect(agendaExtrasKey('adult-on', true, false)).toBe('agenda-extras-adult-on-true-false');
  });

  it('starts with my library once it has something, until the reader picks', () => {
    expect(agendaScope(makeMe({ on_shelf: 0 }), null)).toBe('server');
    expect(agendaScope(makeMe(), null)).toBe('server'); // an older server doesn't say
    expect(agendaScope(makeMe({ on_shelf: 3 }), null)).toBe('mine');
    expect(agendaScope(makeMe({ on_shelf: 3 }), 'server')).toBe('server');
    expect(agendaScope(makeMe({ on_shelf: 0 }), 'mine')).toBe('mine');
  });

  it('my library asks the server for it, and leaves out books that are not mine', async () => {
    const releases = vi.fn(async () => ({ days: [], more: false, before: null }));
    const calendar = vi.fn(async () => ({ connected: true, entries: [], watch: [] }));
    const client = {
      releases,
      calendar,
      arrivedBooks: async () => [{ day: '2026-12-18', items: [{ id: 1, in_library: true }, { id: 2, in_library: false }] }, { day: '2026-12-17', items: [{ id: 3, in_library: false }] }],
      upcomingBooks: async () => ({ connected: true, items: [{ id: 1, mine: true }, { id: 2, mine: false }, { id: 3 }] }),
    } as unknown as Client;
    const local = await fetchAgendaLocal(client, true, 0, 'mine');
    expect(releases).toHaveBeenCalledWith(undefined, 14, 'mine');
    expect(local.arrived.map((d) => d.items.map((b) => b.id))).toEqual([[1]]);
    const extras = await fetchAgendaExtras(client, true, true, false, 0, true, 'mine');
    expect(calendar).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'mine', false, undefined);
    expect(extras.upcoming.map((u) => u.id)).toEqual([1, 3]);
  });

  it('warms local and external calendar entries into cache and skips repeated calls while fresh', async () => {
    const { client, calls } = fakeClient();
    const me = makeMe({ scraper: true, chaptarr: true, books: { ebooks: 1, audiobooks: 0 } });

    warmCalendar(null, me);
    warmCalendar(client, null);
    expect(calls).toEqual([]);

    warmCalendar(client, me);
    await settle();
    expect(calls).toHaveLength(4);
    expect(cached<AgendaLocal>(client, agendaLocalKey('adult-off', true))?.data.first.days).toHaveLength(1);
    expect(cached<AgendaExtras>(client, agendaExtrasKey('adult-off', true, true))?.data.cal?.connected).toBe(true);

    // second warm while fresh makes no extra requests
    warmCalendar(client, me);
    await settle();
    expect(calls).toHaveLength(4);

    // after a mutation invalidates the cache, warming fetches again
    invalidate(client);
    warmCalendar(client, me);
    await settle();
    expect(calls).toHaveLength(8);
  });

  it('skips optional endpoints when not connected or when there are no books', async () => {
    const { client, calls } = fakeClient();
    const me = makeMe({ scraper: false, chaptarr: false, books: { ebooks: 0, audiobooks: 0 } });

    warmCalendar(client, me);
    await settle();
    expect(calls).toEqual(['releases:now:14']);
    expect(cached<AgendaLocal>(client, agendaLocalKey('adult-off', false))).toBeDefined();
    expect(cached<AgendaExtras>(client, agendaExtrasKey('adult-off', false, false))).toBeUndefined();
  });

  it('keeps local and external fetches independent and fails soft on external errors', async () => {
    const { client, calls } = fakeClient({ failCalendar: true, failUpcoming: true });
    const now = Date.UTC(2026, 11, 18);

    const local = await fetchAgendaLocal(client, false, now);
    expect(local.first.days).toHaveLength(1);
    expect(local.arrived).toEqual([]);

    const extras = await fetchAgendaExtras(client, true, true, true, now);
    expect(extras).toEqual({ cal: null, upcoming: [] });
    expect(calls).toEqual(['releases:now:14', 'calendar:2026-12-16:2027-01-23:fresh', 'upcoming:2026-12-16:2027-04-17:fresh']);
  });
});
