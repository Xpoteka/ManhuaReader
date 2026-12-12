/**
 * Who is signed in to which ManhuaReader server. The token is kept in secure storage, the address
 * and user name in normal storage. A 401 from the server signs the app out.
 *
 * Pictures load with a picture token (1.5.0): signed, read-only, valid two days. It is kept next to
 * the sign-in and renewed once it is a day old, so image URLs never carry the sign-in itself.
 */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { ApiError, Client, normalizeServer } from '@/shared/api/client';
import type { LoginResult, Role } from '@/domains/account/model/types';
import { switchPendingOwner } from './pendingProgress';
import { getSecret, setSecret } from './secure';
import { loadRaw, save } from '@/shared/lib/store';
import { t } from '@/shared/i18n/i18n';

const TOKEN_KEY = 'manhuareader.token';
const ACCOUNT_KEY = 'manhuareader.account';
const MEDIA_KEY = 'manhuareader.media';

/** Renew the picture token when less than this is left of it. */
const MEDIA_RENEW_MS = 24 * 3_600_000;

type StoredMedia = { server: string; token: string; expires_at: string };

/**
 * The picture token for image URLs: a token; null while one is being fetched; undefined when the
 * server is older than 1.5.0 (images then carry the sign-in token, as before).
 */
type Media = { token: string; expires_at: string } | null | undefined;

/**
 * The picture token the client reads when it builds an image URL (there is one session at a time).
 * Kept outside React so a renewed token needs no new client: screens keyed on the client would load
 * again. Only "waiting for one" -> "have one" makes a new client.
 */
const mediaBox: { current: Media } = { current: null };
const currentMediaToken = () => (mediaBox.current === undefined ? undefined : (mediaBox.current?.token ?? null));

export type Account = { server: string; username: string | null; role?: Role | null };

type Status = 'loading' | 'signedOut' | 'signedIn';

export type SessionValue = {
  status: Status;
  account: Account | null;
  client: Client | null;
  /** Server address to suggest on the sign-in screen (last used, or where the web app was loaded from). */
  suggestedServer: string;
  /** On the web app served by its own server: the address is that server, nothing to type. */
  sameOrigin: boolean;
  /** `code`: the two-step sign-in code, when the server asked for one (ApiError body `two_factor_required`). */
  signIn: (server: string, username: string, password: string, code?: string) => Promise<void>;
  /** Creates the first account (an admin) on a server that has none yet; `setupCode` from the server's log when away from home. */
  setup: (server: string, username: string, password: string, setupCode?: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** After a password change: the server's new token for this device (and the name, if it changed). */
  updateToken: (token: string, username?: string | null) => Promise<void>;
  /** Call with any error from the API: signs out on 401. Returns the message to show. */
  handleError: (e: unknown) => string;
};

export const SessionContext = createContext<SessionValue | null>(null);

function deviceName(): string {
  if (Platform.OS === 'web') {
    const ua = globalThis.navigator?.userAgent ?? '';
    const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return `${browser} (web)`;
  }
  return Platform.OS === 'ios' ? 'iOS app' : 'Android app';
}

/**
 * The web app's server: ManhuaReader's server serves the web app and answers config.json with
 * `same_origin: true`, so the app talks to the address it was loaded from. Other hosting can name
 * a server in config.json.
 */
async function webDefaultServer(): Promise<{ server: string; sameOrigin: boolean }> {
  if (Platform.OS !== 'web') return { server: '', sameOrigin: false };
  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (!res.ok) return { server: '', sameOrigin: false };
    const cfg = await res.json();
    if (cfg?.same_origin && globalThis.location?.origin) return { server: globalThis.location.origin, sameOrigin: true };
    return { server: typeof cfg?.server === 'string' ? cfg.server : '', sameOrigin: false };
  } catch {
    return { server: '', sameOrigin: false };
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [account, setAccount] = useState<Account | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [media, setMediaState] = useState<Media>(null);
  const setMedia = useCallback((m: Media) => {
    mediaBox.current = m;
    setMediaState(m);
  }, []);
  const [suggestedServer, setSuggestedServer] = useState('');
  const [sameOrigin, setSameOrigin] = useState(false);

  useEffect(() => {
    (async () => {
      const [saved, tok, fromConfig, storedMedia] = await Promise.all([
        loadRaw<(Account & { signedIn?: boolean }) | null>(ACCOUNT_KEY, null),
        getSecret(TOKEN_KEY),
        webDefaultServer(),
        getSecret(MEDIA_KEY),
      ]);
      setSameOrigin(fromConfig.sameOrigin);
      setSuggestedServer(fromConfig.sameOrigin ? fromConfig.server : saved?.server || fromConfig.server);
      if (saved?.server && saved.signedIn) {
        await switchPendingOwner(`${saved.server}|${(saved.username ?? '').toLowerCase()}`);
        setAccount({ server: saved.server, username: saved.username, role: saved.role ?? null });
        setToken(tok);
        let m: StoredMedia | null = null;
        try {
          m = storedMedia ? (JSON.parse(storedMedia) as StoredMedia) : null;
        } catch {
          m = null;
        }
        setMedia(m && m.server === saved.server && Date.parse(m.expires_at) > Date.now() + 60_000 ? { token: m.token, expires_at: m.expires_at } : null);
        setStatus('signedIn');
      } else {
        setStatus('signedOut');
      }
    })();
  }, [setMedia]);

  const keepMedia = useCallback(
    async (server: string, m: Media) => {
      setMedia(m);
      await setSecret(MEDIA_KEY, m ? JSON.stringify({ server, ...m }) : null);
    },
    [setMedia],
  );

  const finish = useCallback(
    async (server: string, res: LoginResult) => {
      const { username, token: tok, role } = res;
      await switchPendingOwner(`${server}|${(username ?? '').toLowerCase()}`);
      await setSecret(TOKEN_KEY, tok);
      await save(ACCOUNT_KEY, { server, username, role: role ?? null, signedIn: true });
      // A server before 1.5.0 sends no picture token: images carry the sign-in, as they always did.
      await keepMedia(server, res.media_token && res.media_expires_at ? { token: res.media_token, expires_at: res.media_expires_at } : undefined);
      setSuggestedServer(server);
      setAccount({ server, username, role: role ?? null });
      setToken(tok);
      setStatus('signedIn');
    },
    [keepMedia],
  );

  const signIn = useCallback(
    async (serverInput: string, username: string, password: string, code?: string) => {
      const server = normalizeServer(serverInput);
      const client = new Client(server, null);
      await client.serverInfo();
      if (!username.trim() || !password) throw new Error('Enter your user name and password');
      const res = await client.login(username.trim(), password, deviceName(), code?.trim() || undefined);
      await finish(server, res);
    },
    [finish],
  );

  const setup = useCallback(
    async (serverInput: string, username: string, password: string, setupCode?: string) => {
      const server = normalizeServer(serverInput);
      const client = new Client(server, null);
      if (!username.trim() || !password) throw new Error('Choose a user name and a password');
      const res = await client.setup(username.trim(), password, deviceName(), setupCode?.trim() || undefined);
      await finish(server, res);
    },
    [finish],
  );

  // Keep a picture token: fetch one when there is none, renew it once it is a day old.
  useEffect(() => {
    if (status !== 'signedIn' || !account || !token || media === undefined) return;
    let live = true;
    let busy = false;
    const check = async () => {
      if (busy || (media && Date.parse(media.expires_at) - Date.now() > MEDIA_RENEW_MS)) return;
      busy = true;
      try {
        const m = await new Client(account.server, token).newMediaToken();
        if (live) await keepMedia(account.server, { token: m.token, expires_at: m.expires_at });
      } catch (e) {
        // 404: a server before 1.5.0. Anything else (offline, 401): try again later; a 401 signs out elsewhere.
        if (live && e instanceof ApiError && e.status === 404) await keepMedia(account.server, undefined);
      } finally {
        busy = false;
      }
    };
    void check();
    const timer = setInterval(() => void check(), media ? 3_600_000 : 30_000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void check();
    });
    return () => {
      live = false;
      clearInterval(timer);
      sub.remove();
    };
  }, [status, account, token, media, keepMedia]);

  const signOut = useCallback(async () => {
    if (account && token) void new Client(account.server, token).logout().catch(() => null); // ends this device's sign-in
    await setSecret(TOKEN_KEY, null);
    await keepMedia('', null);
    const server = account?.server ?? suggestedServer;
    await save(ACCOUNT_KEY, { server, username: account?.username ?? null, signedIn: false });
    setToken(null);
    setAccount(null);
    setStatus('signedOut');
  }, [account, token, suggestedServer, keepMedia]);

  const updateToken = useCallback(
    async (tok: string, username?: string | null) => {
      if (!account) return;
      const next = { ...account, username: username ?? account.username };
      await setSecret(TOKEN_KEY, tok);
      await save(ACCOUNT_KEY, { ...next, signedIn: true });
      setAccount(next);
      setToken(tok);
      if (media !== undefined) await keepMedia(account.server, null); // the old picture token ended with the old sign-in
    },
    [account, media, keepMedia],
  );

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) {
        void signOut();
        return t('Signed out. Sign in again.');
      }
      return e instanceof Error ? e.message : String(e);
    },
    [signOut],
  );

  const mediaState = media === undefined ? 'legacy' : media ? 'ready' : 'waiting';
  const client = useMemo(
    () => (account ? new Client(account.server, token, undefined, currentMediaToken) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mediaState: a new client only when picture tokens start or stop
    [account, token, mediaState],
  );

  const value = useMemo(
    () => ({ status, account, client, suggestedServer, sameOrigin, signIn, setup, signOut, updateToken, handleError }),
    [status, account, client, suggestedServer, sameOrigin, signIn, setup, signOut, updateToken, handleError],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

/** The API client of the signed-in session (screens behind the sign-in only). */
export function useClient(): Client {
  const { client } = useSession();
  if (!client) throw new Error('Not signed in');
  return client;
}
