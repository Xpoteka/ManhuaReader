/** Adding series to the user's own library ("My library") and taking them out. */
import { useCallback, useState } from 'react';

import { useSession } from '@/shared/session/session';

export function useShelf() {
  const { client, handleError } = useSession();
  const [pending, setPending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Returns the new state, or null when the server refused (the error is in `error`). */
  const setInLibrary = useCallback(
    async (seriesId: number, inLibrary: boolean): Promise<boolean | null> => {
      if (!client) return null;
      setPending(seriesId);
      setError(null);
      try {
        return (await client.setInLibrary(seriesId, inLibrary)).in_library;
      } catch (e) {
        setError(handleError(e));
        return null;
      } finally {
        setPending(null);
      }
    },
    [client, handleError],
  );

  return { setInLibrary, pending, error, clearError: () => setError(null) };
}
