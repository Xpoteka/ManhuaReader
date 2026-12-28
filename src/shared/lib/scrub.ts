/** The sums behind a progress bar you can drag (1.49.0). Pure, unit tested. */

/** Which of `count` places the finger is at, `x` along a bar `width` wide; from the right when `rtl`. */
export function placeAt(x: number, width: number, count: number, rtl = false): number {
  if (width <= 0 || count <= 1) return 0;
  const part = Math.min(1, Math.max(0, x / width));
  return Math.round((rtl ? 1 - part : part) * (count - 1));
}

/** Where place `index` of `count` lies on the bar, 0 to 1 from the side reading starts on. */
export const partOf = (index: number, count: number): number => (count <= 1 ? 1 : Math.min(1, Math.max(0, index / (count - 1))));

/** Where the label over the finger stands, so that all of it stays on the bar. */
export function labelLeft(x: number, width: number, label: number): number {
  return Math.min(Math.max(0, width - label), Math.max(0, x - label / 2));
}
