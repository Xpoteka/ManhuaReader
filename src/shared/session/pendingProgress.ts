/**
 * Reading progress that could not be sent yet waits on the device (reader/services/progress.ts) and
 * belongs to the account that read it. Signing in (session.tsx) switches whose saves wait here.
 */
import { loadRaw, save } from '@/shared/lib/store';

/** Saves waiting to be sent, by chapter id (their shape is progress.ts's). */
type Waiting = Record<string, unknown>;

export const PENDING_KEY = 'manhuareader.pendingProgress';
/** Whose saves wait under PENDING_KEY ("server|user name"), so another account never sends them. */
export const PENDING_OWNER_KEY = 'manhuareader.pendingProgressOwner';
const stashKey = (owner: string) => `${PENDING_KEY}:${owner}`;

/**
 * Call when someone signs in. Saves still waiting for another account (it read offline, then someone
 * else signed in on this device) are put aside under that account, and the new account's own waiting
 * saves come back. Each account's progress is its own.
 */
export async function switchPendingOwner(owner: string): Promise<void> {
  const current = await loadRaw<string | null>(PENDING_OWNER_KEY, null);
  if (current === owner) return;
  if (current === null) {
    // ManhuaReader 0.2 and older kept no owner: what waits is from the one account it had.
    await save(PENDING_OWNER_KEY, owner);
    return;
  }
  const pending = await loadRaw<Waiting>(PENDING_KEY, {});
  if (current && Object.keys(pending).length) await save(stashKey(current), pending);
  const mine = await loadRaw<Waiting>(stashKey(owner), {});
  await save(PENDING_KEY, Object.keys(mine).length ? mine : null);
  await save(stashKey(owner), null);
  await save(PENDING_OWNER_KEY, owner);
}
