/**
 * The session the app opens with: the account, sign-in and picture token kept on the device. Never
 * throws, so the app never stays on its loader: storage that fails to read means signed out, and a
 * failure after the account was read keeps that last-known account.
 */
import type { Role } from '@/domains/account/model/types';

export type KeptAccount = { server: string; username: string | null; role?: Role | null; signedIn?: boolean };
type StoredMedia = { server: string; token: string; expires_at: string };

export type RestoreDeps = {
  loadAccount: () => Promise<KeptAccount | null>;
  loadToken: () => Promise<string | null>;
  loadMedia: () => Promise<string | null>;
  webDefault: () => Promise<{ server: string; sameOrigin: boolean }>;
  /** Puts the progress waiting to be sent under this account (pendingProgress.ts). */
  switchOwner: (owner: string) => Promise<void>;
};

export type Restored = {
  status: 'signedIn' | 'signedOut';
  account: { server: string; username: string | null; role: Role | null } | null;
  token: string | null;
  media: { token: string; expires_at: string } | null;
  suggestedServer: string;
  sameOrigin: boolean;
};

const settled = async <T>(p: () => Promise<T>, fallback: T): Promise<{ value: T; failed: boolean }> => {
  try {
    return { value: await p(), failed: false };
  } catch {
    return { value: fallback, failed: true };
  }
};

export async function restoreSession(deps: RestoreDeps): Promise<Restored> {
  const [saved, tok, web, storedMedia] = await Promise.all([
    settled(deps.loadAccount, null),
    settled(deps.loadToken, null),
    settled(deps.webDefault, { server: '', sameOrigin: false }),
    settled(deps.loadMedia, null),
  ]);
  const account = saved.value;
  const out: Restored = {
    status: 'signedOut',
    account: null,
    token: null,
    media: null,
    sameOrigin: web.value.sameOrigin,
    suggestedServer: web.value.sameOrigin ? web.value.server : account?.server || web.value.server,
  };
  // without the account or its sign-in there is nothing to restore: sign in again
  if (saved.failed || tok.failed || !account?.server || !account.signedIn) return out;
  try {
    await deps.switchOwner(`${account.server}|${(account.username ?? '').toLowerCase()}`);
  } catch {
    // the waiting progress stays where it was; the last-known account opens all the same
  }
  let m: StoredMedia | null = null;
  try {
    m = storedMedia.value ? (JSON.parse(storedMedia.value) as StoredMedia) : null;
  } catch {
    m = null;
  }
  return {
    ...out,
    status: 'signedIn',
    account: { server: account.server, username: account.username, role: account.role ?? null },
    token: tok.value,
    media: m && m.server === account.server && Date.parse(m.expires_at) > Date.now() + 60_000 ? { token: m.token, expires_at: m.expires_at } : null,
  };
}
