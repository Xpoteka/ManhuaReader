/** When a swipe down closes a bottom sheet, and how fast it goes the rest of the way (1.11.0). Worklets: they run in gestures. */

/** Let go after a swipe down: close when the sheet went down a third of its height (220 points at most), or the finger was flicked down. */
export function shouldDismiss(y: number, velocity: number, height: number) {
  'worklet';
  return y > Math.min(height / 3, 220) || (velocity > 0.5 && y > 12);
}

/** How long the rest of the way down takes at the speed the finger let go (points per millisecond). */
export function closeDuration(left: number, velocity: number) {
  'worklet';
  if (velocity <= 0.2) return 200;
  return Math.max(90, Math.min(220, left / velocity));
}

/**
 * Let go after a swipe right on a page of a sheet (1.19.0): back to the first page when the page went a third
 * of the way across, or the finger was flicked right. Less springs the page back into place.
 */
export function shouldGoBack(x: number, velocity: number, width: number) {
  'worklet';
  return x > width / 3 || (velocity > 0.4 && x > 16);
}
