/**
 * What Home shows, in one small answer (1.46.0, server/routes/home.ts). A server before that has no such
 * answer: the same is put together here from its lists, as the app did until then.
 */
import type { BookCard } from '@/domains/books/model/types';
import { libraryKey, loadLibrary } from '@/domains/library/services/loadLibrary';
import { isToday } from '@/shared/lib/dates';
import { load } from '@/shared/api/cache';
import { ApiError, type Client } from '@/shared/api/client';
import type { HomeAnswer } from '../model/types';

export const homeKey = (adultKey: string) => `home-${adultKey}`;

export async function loadHome(client: Client, adultKey: string): Promise<HomeAnswer> {
  try {
    return await client.home();
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
  }
  const none: BookCard[] = [];
  const me = await client.me();
  const hasBooks = !!(me.books && me.books.ebooks + me.books.audiobooks > 0);
  const key = libraryKey(adultKey);
  const [all, cont, mine, books, bookCont, picks] = await Promise.all([
    load(client, key, () => loadLibrary(client, key)),
    client.continueReading(12),
    client.updates(100, 'mine'),
    // books (1.6.0) never stop Home from opening
    hasBooks ? client.books(undefined, 'server').catch(() => none) : none,
    hasBooks ? client.continueBooks(undefined, 20).catch(() => none) : none,
    client.forYou(20).catch(() => null),
  ]);
  const shelf = all.filter((s) => s.in_library);
  return {
    total: all.length,
    on_shelf: shelf.length,
    waiting: shelf.reduce((n, s) => n + s.unread, 0),
    new_today: mine.filter((u) => isToday(u.downloaded_at)).length,
    books_kept: books.some((b) => b.in_library),
    cont,
    book_cont: bookCont,
    series: all,
    books,
    picks,
  };
}
