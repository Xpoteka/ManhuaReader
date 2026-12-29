/**
 * The signed-in account as the server sees it (GET /api/me), shared by every screen: the role, whether
 * 18+ series show, whether ManhuaScraper is connected. `adultKey` changes when 18+ is switched, so lists
 * that include it in their key load again.
 */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { cached, emptyOwner, keep, restore } from '@/shared/api/cache';
import type { Client } from '@/shared/api/client';
import { withTimeout } from '@/shared/lib/async';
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
  /** What the device kept for the first screen has been read (1.46.0): the splash screen may go. */
  restored: boolean;
};

const ME = 'me';
/** The device gets this long to read what it kept; after that the app opens without it (ms). */
const RESTORE_MS = 700;

export const adultKeyOf = (me: Me | null) => (me?.show_adult ? 'adult-on' : 'adult-off');

/** What Home needs to open: read before the first screen is drawn. */
export const homeKeys = (me: Me) => [`home-${adultKeyOf(me)}`];

const MeContext = createContext<MeValue | null>(null);

export function MeProvider({ children }: { children: ReactNode }) {
  const { client } = useSession();
  // kept with the client it came from, so signing out or in elsewhere never shows the old account
  const [held, setHeld] = useState<{ client: Client; me: Me } | null>(null);
  // a renewed client of the same account goes on with what is known of it
  const me = held && held.client === client ? held.me : client ? (cached<Me>(client, ME)?.data ?? null) : null;
  const [ready, setReady] = useState<Client | null>(null);
  const restored = !client || ready === client || !!me;

  const take = useCallback((c: Client, m: Me) => {
    const before = cached<Me>(c, ME)?.data;
    // 18+ was shown or hidden, here or on another device: nothing of the other choice stays on this one
    if (before && before.show_adult !== m.show_adult) void emptyOwner(c);
    setHeld({ client: c, me: keep(c, ME, m) });
  }, []);
  const setMe = useCallback((m: Me) => client && take(client, m), [client, take]);

  const reload = useCallback(async () => {
    if (!client) return null;
    try {
      const m = await client.me();
      take(client, m);
      return m;
    } catch {
      return null;
    }
  }, [client, take]);

  useEffect(() => {
    if (!client) return;
    let live = true;
    const opening = (async () => {
      await restore(client, ME);
      const known = cached<Me>(client, ME)?.data;
      if (known) await Promise.all(homeKeys(known).map((k) => restore(client, k)));
      if (live && known) setHeld((h) => (h?.client === client ? h : { client, me: known }));
    })();
    void withTimeout(opening, RESTORE_MS)
      .catch(() => {})
      .then(() => live && setReady(client));
    // asked for at the same time; it is taken once what was kept is in, so a change can be seen
    void client
      .me()
      .then(async (m) => {
        await opening.catch(() => {});
        if (live) take(client, m);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, take]);

  const setShowAdult = useCallback(
    async (show: boolean | null) => {
      if (!client) throw new Error(t('Not signed in'));
      const next = await client.updateMe(show === null ? { reset_show_adult: true } : { show_adult: show });
      take(client, next);
      return next;
    },
    [client, take],
  );

  const value = useMemo(() => ({ me, adultKey: adultKeyOf(me), reload, setShowAdult, setMe, restored }), [me, reload, setShowAdult, setMe, restored]);
  return <MeContext.Provider value={value}>{children}</MeContext.Provider>;
}

export function useMe(): MeValue {
  const v = useContext(MeContext);
  if (!v) throw new Error('useMe outside MeProvider');
  return v;
}
