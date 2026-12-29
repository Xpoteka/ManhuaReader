/** Chapters fetched before they are opened: under a finger (`useWarmChapter`), and the one to go on with (`useWarmNext`). */
import { useCallback, useEffect, useRef } from 'react';
import { useWindowDimensions } from 'react-native';

import { warmChapter, type WarmScreen } from '../services/warmChapter';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { useSession } from '@/shared/session/session';

/** The covers on the screen come first (ms). */
const AFTER_MS = 400;

/** Call it when a finger lands on a chapter (`onPressIn`). The same function every time. */
export function useWarmChapter(): (chapterId: number, sure?: boolean) => void {
  const { client } = useSession();
  const { prefs, setupFor } = usePrefs();
  const { width, height } = useWindowDimensions();
  const live = useRef<WarmScreen>({ width, height, mode: () => 'vertical' });
  useEffect(() => {
    live.current = {
      width: prefs.maxWidth ? Math.min(width, prefs.maxWidth) : width,
      height,
      mode: (c) => setupFor(c.series_id, c.series_type).mode,
    };
  }, [prefs.maxWidth, width, height, setupFor]);
  return useCallback((id: number, sure?: boolean) => void warmChapter(client, id, live.current, sure), [client]);
}

/** Has the chapter to go on with ready once the screen has settled, and again each time it comes back into view. */
export function useWarmNext(chapterId: number | null | undefined): void {
  const warm = useWarmChapter();
  useEffect(() => {
    if (!chapterId) return;
    const timer = setTimeout(() => warm(chapterId, true), AFTER_MS);
    return () => clearTimeout(timer);
  }, [chapterId, warm]);
}
