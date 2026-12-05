import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import type { Client } from './api';
import { useSession } from './session';

/**
 * Loads data from the API when the screen comes into view (so progress made in the reader shows up
 * when coming back). Keeps the last data while reloading.
 */
export function useApi<T>(key: string, load: (client: Client) => Promise<T>) {
  const { client, handleError } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);

  const run = useCallback(
    async (pull = false) => {
      if (!client) return;
      const mine = ++seq.current;
      if (pull) setRefreshing(true);
      try {
        const result = await load(client);
        if (mine === seq.current) {
          setData(result);
          setError(null);
        }
      } catch (e) {
        if (mine === seq.current) setError(handleError(e));
      } finally {
        if (mine === seq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    // `key` names what `load` fetches, so a new inline `load` each render doesn't refetch
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, key, handleError],
  );

  useFocusEffect(
    useCallback(() => {
      void run();
    }, [run]),
  );

  return { data, error, loading: loading && data === null, refreshing, reload: run, setData };
}
