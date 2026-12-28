/**
 * The sums behind zooming a page with the fingers (1.49.0; Android, iOS zooms by itself). Pure, unit tested,
 * and worklets: they run on the thread that draws, while the fingers move.
 *
 * A zoomed page is moved by (x, y) and scaled by `scale` around the middle of the screen.
 */
export type Zoom = { scale: number; x: number; y: number };

export const MAX_ZOOM = 4;
/** What a double tap zooms to. */
export const TAP_ZOOM = 2.2;
/** Let go below this and the page goes back to its own size. */
export const ZOOM_SNAP = 1.08;

/** How far a picture `size` wide, scaled, can be moved on a screen `screen` wide without showing an edge. */
export function reach(size: number, screen: number, scale: number): number {
  'worklet';
  return Math.max(0, (size * scale - screen) / 2);
}

export function clampTo(v: number, most: number): number {
  'worklet';
  return Math.min(most, Math.max(-most, v));
}

/**
 * The zoom after the fingers spread by `by` around a point that was at `from` and is at `to` now: what was
 * between the fingers stays between them. `picture`: the picture's size on the screen before zooming.
 */
export function zoomAround(
  z: Zoom,
  by: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  screen: { w: number; h: number },
  picture: { w: number; h: number },
): Zoom {
  'worklet';
  const scale = Math.min(MAX_ZOOM, Math.max(1, z.scale * by));
  const k = scale / z.scale;
  const x = to.x - screen.w / 2 - k * (from.x - screen.w / 2 - z.x);
  const y = to.y - screen.h / 2 - k * (from.y - screen.h / 2 - z.y);
  return { scale, x: clampTo(x, reach(picture.w, screen.w, scale)), y: clampTo(y, reach(picture.h, screen.h, scale)) };
}

/** The size a page is drawn at on the screen ("contain"); the whole screen when its size is not known. */
export function pictureSize(page: { width?: number | null; height?: number | null } | null, w: number, h: number): { w: number; h: number } {
  if (!page?.width || !page.height) return { w, h };
  const k = Math.min(w / page.width, h / page.height);
  return { w: page.width * k, h: page.height * k };
}

/**
 * The strip zooms from its top left corner: how far it moves sideways and where it is scrolled to, so that
 * what is under (fx, fy) stays there. `x` is never above 0 (the left edge stays on or left of the screen's).
 */
export function zoomStrip(
  z: { scale: number; x: number; scroll: number },
  by: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  width: number,
): { scale: number; x: number; scroll: number } {
  'worklet';
  const scale = Math.min(MAX_ZOOM, Math.max(1, z.scale * by));
  const at = (from.x - z.x) / z.scale;
  const down = z.scroll + from.y / z.scale;
  return { scale, x: Math.min(0, Math.max(width - width * scale, to.x - at * scale)), scroll: Math.max(0, down - to.y / scale) };
}
