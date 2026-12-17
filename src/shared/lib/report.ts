/**
 * Where the app tells about a crash it caught (an error boundary, a failed start). There is no crash
 * reporter yet: in development the error goes to the console. A reporter (Sentry or the like) plugs in
 * with `setErrorReporter` at start, without touching the places that call `reportError`.
 */
export type ErrorReporter = (error: unknown, context?: Record<string, unknown>) => void;

let reporter: ErrorReporter | null = null;

/** Plugs a crash reporter in (null takes it out). */
export function setErrorReporter(next: ErrorReporter | null): void {
  reporter = next;
}

/** Tells about an error; never throws. */
export function reportError(error: unknown, context?: Record<string, unknown>): void {
  if (typeof __DEV__ !== 'undefined' && __DEV__) console.error('[ManhuaReader]', error, context ?? '');
  try {
    reporter?.(error, context);
  } catch {
    // a broken reporter must not break the screen that reports
  }
}
