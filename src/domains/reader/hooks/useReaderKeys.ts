/**
 * The reader's keys, on the web and with hardware keyboards on tablets: Escape closes, M shows or hides
 * the bars, the arrows turn pages (paged) or open the previous or next chapter (vertical).
 */
import { type RefObject, useEffect } from 'react';
import { Platform } from 'react-native';

import type { ReaderHandle } from '../components/VerticalReader';

export function useReaderKeys({
  reader,
  mode,
  direction,
  chapter,
  onClose,
  onToggleChrome,
  onOpenChapter,
}: {
  reader: RefObject<ReaderHandle | null>;
  mode: 'vertical' | 'paged';
  direction: 'ltr' | 'rtl';
  chapter: { prev: { id: number } | null; next: { id: number } | null } | null;
  onClose: () => void;
  onToggleChrome: () => void;
  onOpenChapter: (chapterId: number) => void;
}) {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      const rtl = direction === 'rtl';
      if (e.key === 'Escape') onClose();
      else if (e.key === 'm') onToggleChrome();
      else if (mode === 'paged') {
        if (e.key === 'ArrowRight') reader.current?.go(rtl ? 'prev' : 'next');
        else if (e.key === 'ArrowLeft') reader.current?.go(rtl ? 'next' : 'prev');
        else return;
        e.preventDefault();
      } else if (e.key === 'ArrowRight' && chapter?.next) onOpenChapter(chapter.next.id);
      else if (e.key === 'ArrowLeft' && chapter?.prev) onOpenChapter(chapter.prev.id);
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [reader, direction, mode, chapter, onClose, onToggleChrome, onOpenChapter]);
}
