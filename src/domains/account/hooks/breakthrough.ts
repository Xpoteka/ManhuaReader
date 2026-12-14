/**
 * The breakthrough (1.31.0): the cultivation realm reached is higher than any this device has shown for this
 * account. Remembers the highest one shown, so marking chapters unread and reading them again is no new one.
 */
import { useEffect, useState } from 'react';

import { loadRaw, save } from '@/shared/lib/store';
import { useSession } from '@/shared/session/session';
import { brokeThrough } from '../model/realm';

export function useBreakthrough(index: number | null): boolean {
  const { account } = useSession();
  const key = account ? `manhuareader.realm.${account.server}.${account.username ?? ''}` : null;
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    if (index === null || !key) return;
    let live = true;
    void loadRaw<number | null>(key, null).then((seen) => {
      if (!live) return;
      if (brokeThrough(seen, index)) setCelebrate(true);
      if (seen === null || index > seen) void save(key, index);
    });
    return () => {
      live = false;
    };
  }, [index, key]);
  return celebrate;
}
