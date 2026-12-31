/**
 * When a page picture that did not arrive is asked for again (1.52.0). Pure, unit tested; the hook is
 * hooks/usePictureRetry.ts.
 *
 * Android's picture loader has no time limit of its own: a connection that dies quietly (Wi-Fi to mobile
 * data, a tunnel) never says "failed". So silence counts as a failure too.
 */

/** The waits before a picture is asked for again by itself (ms); after the last one the reader has to tap. */
export const RETRY_MS = [1_000, 3_000, 8_000] as const;
/**
 * Not a byte for this long: the request is given up and made again (ms).
 * Leaves headroom above the server's 12 s live crop wait (`WAIT_MS.crop`) plus analysis time on a slow NAS.
 */
export const STALL_MS = 18_000;
/** The connection came back: a request that has been silent this long was made on the old one (ms). */
export const STALE_MS = 2_000;

/** The wait before the next try after `failures` failures in a row, or null: only a tap helps now. */
export function retryDelay(failures: number): number | null {
  return RETRY_MS[failures - 1] ?? null;
}

/**
 * Maximum allowed ratio factor between a loaded slice's aspect ratio and its box's aspect ratio.
 * Catches even a 2-slice page returned un-cropped into a slice box (~1.47×–1.73×) while allowing slight rounding.
 */
export const SLICE_RATIO_LIMIT = 1.2;
/** Shortest expected box side (px/pt) below which 1–2 px integer rounding is exempt from ratio checks. */
export const SLICE_MIN_BOX = 40;

/** Whether a loaded image's aspect ratio is mismatched for a sliced page box. */
export function isSliceRatioMismatch(
  expectedWidth: number | undefined,
  expectedHeight: number | undefined,
  actualWidth: number | undefined,
  actualHeight: number | undefined,
): boolean {
  if (!expectedWidth || !expectedHeight || !actualWidth || !actualHeight) return false;
  if (expectedWidth <= 0 || expectedHeight <= 0 || actualWidth <= 0 || actualHeight <= 0) return false;
  if (expectedWidth < SLICE_MIN_BOX || expectedHeight < SLICE_MIN_BOX) return false;
  const actualRatio = actualHeight / actualWidth;
  const expectedRatio = expectedHeight / expectedWidth;
  return actualRatio / expectedRatio > SLICE_RATIO_LIMIT || expectedRatio / actualRatio > SLICE_RATIO_LIMIT;
}
