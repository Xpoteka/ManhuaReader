/** The Loader's beat (ui/loader.tsx): one clock for every Loader, the wall clock's seconds. */

/** One beat, in milliseconds. */
export const BEAT = 1000;
/** Each dot starts this much after the one before it. */
export const STEP = 150;
const RISE = 300;
const LOW = 0.25;

/** Ease in and out (the cubic of Easing.inOut(Easing.ease)), kept here so this file needs no React Native. */
function ease(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * A dot's strength over one beat, as points for `interpolate`: it starts `delay` ms into the beat, rises from
 * 25% to 100% in 300ms, falls back in 300ms and rests. The curve is drawn with points 50ms apart, because the
 * native driver draws straight lines between the points it is given.
 */
export function beatCurve(delay: number): { inputRange: number[]; outputRange: number[] } {
  const at = new Map<number, number>([
    [0, LOW],
    [BEAT, LOW],
  ]);
  for (let t = 0; t <= 2 * RISE; t += 50) {
    const part = t <= RISE ? t / RISE : (2 * RISE - t) / RISE;
    at.set(Math.min(BEAT, delay + t), LOW + (1 - LOW) * ease(part));
  }
  const times = [...at.keys()].sort((a, b) => a - b);
  return { inputRange: times.map((t) => t / BEAT), outputRange: times.map((t) => at.get(t) ?? LOW) };
}
