import { useState } from 'react';
import { useWindowDimensions } from 'react-native';

import { useNavMode, WIDE_SCREEN } from '@/shared/lib/screen';

/** Shelf geometry: covers at least 104px wide on phones, about 128px on wide screens. */
export function useShelfGrid(gap = 12, sidebar = true) {
  const { width: screen } = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  const mode = useNavMode();
  const wide = screen >= WIDE_SCREEN;
  const padding = wide ? 32 : 16;
  const besideSidebar = sidebar && mode === 'sidebar';
  const content = (measured || (besideSidebar ? screen - 248 : screen)) - padding * 2;
  const min = content < 600 ? 104 : 128;
  const cols = Math.max(3, Math.floor((content + gap) / (min + gap)));
  const tile = Math.floor((content - gap * (cols - 1)) / cols);
  return { cols, tile, gap, padding, wide, onLayout: (w: number) => setMeasured(Math.round(w)) };
}
