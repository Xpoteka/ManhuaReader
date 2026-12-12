/**
 * The signed-in account as the server sees it (GET /api/me), shared by every screen: the role, whether
 * 18+ series show, whether ManhuaScraper is connected. `adultKey` changes when 18+ is switched, so lists
 * that include it in their key load again.
 */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import type { Client } from '@/shared/api/client';
import type { Me } from '@/domains/account/model/types';
import { useSession } from './session';
import { t } from '@/shared/i18n/i18n';

type MeValue = {
  me: Me | null;
  /** "adult-on" or "adult-off": part of the keys of lists that change with it. */
  adultKey: string;
  reload: () => Promise<Me | null>;
  /** Show or hide 18+ series for this account (null: follow the server's default). Throws what the server said. */
  setShowAdult: (show: boolean | null) => Promise<Me>;
  /** After another screen changed the account (password, 18+ in Settings). */
  setMe: (me: Me) => void;
};

const MeContext = createContext<MeValue | null>(null);

export function MeProvider({ children }: { children: ReactNode }) {
  const { client } = useSession();
  // kept with the client it came from, so signing out or in elsewhere never shows the old account
  const [held, setHeld] = useState<{ client: Client; me: Me } | null>(null);
  const me = held && held.client === client ? held.me : null;
  const setMe = useCallback((m: Me) => client && setHeld({ client, me: m }), [client]);

  const reload = useCallback(async () => {
    if (!client) return null;
    try {
      const m = await client.me();
      setHeld({ client, me: m });
      return m;
    } catch {
      return null;
    }
  }, [client]);

  useEffect(() => {
    if (!client) return;
    client
      .me()
      .then((m) => setHeld({ client, me: m }))
      .catch(() => {});
  }, [client]);

  const setShowAdult = useCallback(
    async (show: boolean | null) => {
      if (!client) throw new Error(t('Not signed in'));
      const next = await client.updateMe(show === null ? { reset_show_adult: true } : { show_adult: show });
      setHeld({ client, me: next });
      return next;
    },
    [client],
  );

  const value = useMemo(() => ({ me, adultKey: me?.show_adult ? 'adult-on' : 'adult-off', reload, setShowAdult, setMe }), [me, reload, setShowAdult, setMe]);
  return <MeContext.Provider value={value}>{children}</MeContext.Provider>;
}

export function useMe(): MeValue {
  const v = useContext(MeContext);
  if (!v) throw new Error('useMe outside MeProvider');
  return v;
}
