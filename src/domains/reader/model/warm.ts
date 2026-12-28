/** Which pages of a chapter to have ready before it is opened (1.46.0). Pure, unit tested. */
import { fromPageProgress, type StripItem, stripItemHeight } from './layout';

type PageItem = StripItem & { kind: 'page' };

/** At most this many pictures (pages, or slices of a long page) of a chapter nobody has opened yet. */
export const WARM_PICTURES = 5;

/**
 * The pictures around the saved place: what fills the screen there and the screen after it, then the one
 * before it (for turning back). `screen`: the screen's height, `width`: how wide a page is shown.
 */
export function warmItems(items: StripItem[], place: { page: number; offset: number }, width: number, screen: number): PageItem[] {
  const at = fromPageProgress(items, 0, place.page, place.offset);
  const out: PageItem[] = [];
  const first = items[at.index];
  let below = first ? -at.offset * stripItemHeight(first, width) : 0;
  for (let i = at.index; i < items.length && out.length < WARM_PICTURES - 1 && below < screen * 2; i++) {
    const it = items[i];
    if (it.kind === 'end') break;
    if (it.kind === 'page') out.push(it);
    below += stripItemHeight(it, width);
  }
  for (let i = at.index - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== 'page') continue;
    out.push(it);
    break;
  }
  return out;
}
