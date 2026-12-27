import type { SeriesCard } from '@/domains/series/model/types';
import type { Client } from '@/shared/api/client';

import { removalQuestion, sitesTouched } from '../model/library';

export type Ask = (question: ReturnType<typeof removalQuestion>) => Promise<boolean>;

/** How long the question waits to hear which lists are linked; after that it is asked without them. */
const PATIENCE = 1500;

/** Asks before a series leaves My library, and says so when that changes the reader's AniList or MyAnimeList too (1.45.0). */
export async function askSeriesRemoval(client: Pick<Client, 'lists'> | null, ask: Ask, s: Pick<SeriesCard, 'title' | 'adult' | 'my_status'>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const links = client
    ? await Promise.race([client.lists().catch(() => []), new Promise<[]>((resolve) => (timer = setTimeout(() => resolve([]), PATIENCE)))])
    : [];
  clearTimeout(timer);
  return ask(removalQuestion(s.title, 'series', sitesTouched(links, s)));
}
