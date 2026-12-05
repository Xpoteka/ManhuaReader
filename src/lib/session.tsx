/**
 * Who is signed in to which ManhuaReader server. The token is kept in secure storage, the address
 * and user name in normal storage. A 401 from the server signs the app out.
 */
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';

import { ApiError, Client, normalizeServer, Role } from './api';
import { switchPendingOwner } from './progress';
import { getSecret, setSecret } from './secure';
import { loadRaw, save } from './store';

const TOKEN_KEY = 'manhuareader.token';
const ACCOUNT_KEY = 'manhuareader.account';

export type Account = { server: string; username: string | null; role?: Role | null };

type Status = 'loading' | 'signedOut' | 'signedIn';

type SessionValue = {
  status: Status;
  account: Account | null;
  client: Client | null;
  /** Server address to suggest on the sign-in screen (last used, or where the web app was loaded from). */
  suggestedServer: string;
  /** On the web app served by its own server: the address is that server, nothing to type. */
  sameOrigin: boolean;
  signIn: (server: string, username: string, password: string) => Promise<void>;
  /** Creates the first account (an admin) on a server that has none yet. */
  setup: (server: string, username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** After a password change: the server's new token for this device (and the name, if it changed). */
  updateToken: (token: string, username?: string | null) => Promise<void>;
  /** Call with any error from the API: signs out on 401. Returns the message to show. */
  handleError: (e: unknown) => string;
};

const SessionContext = createContext<SessionValue | null>(null);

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
  const [suggestedServer, setSuggestedServer] = useState('');
  const [sameOrigin, setSameOrigin] = useState(false);

  useEffect(() => {
    (async () => {
      const [saved, tok, fromConfig] = await Promise.all([
        loadRaw<(Account & { signedIn?: boolean }) | null>(ACCOUNT_KEY, null),
        getSecret(TOKEN_KEY),
        webDefaultServer(),
      ]);
      setSameOrigin(fromConfig.sameOrigin);
      setSuggestedServer(fromConfig.sameOrigin ? fromConfig.server : saved?.server || fromConfig.server);
      if (saved?.server && saved.signedIn) {
        await switchPendingOwner(`${saved.server}|${(saved.username ?? '').toLowerCase()}`);
        setAccount({ server: saved.server, username: saved.username, role: saved.role ?? null });
        setToken(tok);
        setStatus('signedIn');
      } else {
        setStatus('signedOut');
      }
    })();
  }, []);

  const finish = useCallback(async (server: string, username: string | null, tok: string | null, role?: Role | null) => {
    await switchPendingOwner(`${server}|${(username ?? '').toLowerCase()}`);
    await setSecret(TOKEN_KEY, tok);
    await save(ACCOUNT_KEY, { server, username, role: role ?? null, signedIn: true });
    setSuggestedServer(server);
    setAccount({ server, username, role: role ?? null });
    setToken(tok);
    setStatus('signedIn');
  }, []);

  const signIn = useCallback(
    async (serverInput: string, username: string, password: string) => {
      const server = normalizeServer(serverInput);
      const client = new Client(server, null);
      await client.serverInfo();
      if (!username.trim() || !password) throw new Error('Enter your user name and password');
      const res = await client.login(username.trim(), password, deviceName());
      await finish(server, res.username, res.token, res.role);
    },
    [finish],
  );

  const setup = useCallback(
    async (serverInput: string, username: string, password: string) => {
      const server = normalizeServer(serverInput);
      const client = new Client(server, null);
      if (!username.trim() || !password) throw new Error('Choose a user name and a password');
      const res = await client.setup(username.trim(), password, deviceName());
      await finish(server, res.username, res.token, res.role);
    },
    [finish],
  );

  const signOut = useCallback(async () => {
    if (account && token) void new Client(account.server, token).logout().catch(() => null); // ends this device's sign-in
    await setSecret(TOKEN_KEY, null);
    const server = account?.server ?? suggestedServer;
    await save(ACCOUNT_KEY, { server, username: account?.username ?? null, signedIn: false });
    setToken(null);
    setAccount(null);
    setStatus('signedOut');
  }, [account, token, suggestedServer]);

  const updateToken = useCallback(
    async (tok: string, username?: string | null) => {
      if (!account) return;
      const next = { ...account, username: username ?? account.username };
      await setSecret(TOKEN_KEY, tok);
      await save(ACCOUNT_KEY, { ...next, signedIn: true });
      setAccount(next);
      setToken(tok);
    },
    [account],
  );

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) {
        void signOut();
        return 'Signed out. Sign in again.';
      }
      return e instanceof Error ? e.message : String(e);
    },
    [signOut],
  );

  const client = useMemo(() => (account ? new Client(account.server, token) : null), [account, token]);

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
