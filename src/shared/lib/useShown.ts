import { useEffect } from 'react';

import { shown, TIMING } from './timing';

/** Marks `what` as on the screen once `ready` (timing.ts; a normal build does nothing). */
export function useShown(what: string, ready: boolean): void {
  useEffect(() => {
    if (TIMING && ready) requestAnimationFrame(() => shown(what));
  }, [what, ready]);
}
