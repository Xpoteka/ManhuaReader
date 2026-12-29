import { describe, expect, it, vi } from 'vitest';

import { ApiError, type Client } from '@/shared/api/client';
import { loadHome } from './loadHome';

describe('loadHome', () => {
  it('takes the one answer', async () => {
    const answer = { total: 3 };
    const client = { home: vi.fn(async () => answer) } as unknown as Client;
    expect(await loadHome(client, 'adult-off')).toBe(answer);
  });

  it('puts the same together from the lists of a server before 1.46.0', async () => {
    const now = new Date().toISOString();
    const client = {
      home: async () => Promise.reject(new ApiError('Not found', 404)),
      me: async () => ({ books: { ebooks: 1, audiobooks: 0 } }),
      librarySlim: async () => [
        { id: 1, in_library: true, unread: 4 },
        { id: 2, in_library: false, unread: 9 },
      ],
      continueReading: async () => [{ id: 1 }],
      updates: async () => [{ downloaded_at: now }, { downloaded_at: '2020-01-01T00:00:00Z' }],
      books: async () => [{ id: 7, in_library: true }],
      continueBooks: async () => Promise.reject(new Error('books are an extra')),
      forYou: async () => Promise.reject(new ApiError('Not found', 404)),
    } as unknown as Client;
    expect(await loadHome(client, 'adult-off')).toMatchObject({ total: 2, on_shelf: 1, waiting: 4, new_today: 1, books_kept: true, cont: [{ id: 1 }], book_cont: [], picks: null });
  });

  it('does not take a server that is away for an old one', async () => {
    const client = { home: async () => Promise.reject(new ApiError('Bad gateway', 502)), me: vi.fn() } as unknown as Client;
    await expect(loadHome(client, 'adult-off')).rejects.toThrow('Bad gateway');
    expect(client.me).not.toHaveBeenCalled();
  });
});
