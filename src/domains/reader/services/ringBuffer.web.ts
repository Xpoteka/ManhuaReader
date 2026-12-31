/** Web has no background OS pre-staging tasks or persistent offline disk ring buffer. */
import type { Client } from '@/shared/api/client';

export const COMMUTE_TASK = 'manhuareader-commute-buffer';

export async function syncCommuteBuffer(
  _client: Client,
  _opts: { budgetMb: number; wifiOnly: boolean; background: boolean; onIndexChanged?: () => void; signal?: AbortSignal },
): Promise<{ staged: number; evicted: number }> {
  return { staged: 0, evicted: 0 };
}

export async function configureCommuteBackgroundTask(_enabled: boolean): Promise<void> {}

export function CommuteBufferWatcher(_props: { onIndexChanged?: () => void }) {
  return null;
}
