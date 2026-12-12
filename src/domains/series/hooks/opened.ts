/**
 * For you (1.23.0): a series' or a book's page was opened. Told to the server once per opening, so Discover
 * learns from it without asking anything; an older server (or none) is let be.
 */
import { useEffect } from 'react';

import { useSession } from '@/shared/session/session';

export function useCountOpen(item: 'series' | 'book', id: number): void {
  const { client } = useSession();
  useEffect(() => {
    if (!client || !Number.isInteger(id) || id <= 0) return;
    client.discoverEvents([{ type: 'open', item, id }]).catch(() => {});
  }, [client, item, id]);
}
