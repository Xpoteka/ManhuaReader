/**
 * Where links go. Library and Updates are tabs that stay open, so a link carries what it wants shown
 * (`scope`, a search) and `t`, a fresh stamp that makes the tab apply it again even when it is the same as last time.
 */
import type { Href } from 'expo-router';

export type LibraryScope = 'mine' | 'server';
export type MoreKind = 'discover' | 'new-series' | 'short-reads' | 'read-again';

export function libraryHref(opts: { scope?: LibraryScope; q?: string; focus?: boolean; sort?: 'released' } = {}): Href {
  const params: Record<string, string> = { t: String(Date.now()) };
  if (opts.sort) params.sort = opts.sort;
  if (opts.scope) params.scope = opts.scope;
  if (opts.q !== undefined) params.q = opts.q;
  if (opts.focus) params.focus = '1';
  return { pathname: '/library', params };
}

/** The Calendar: what came out (`arrived`) or what is coming (`coming`), for my library or everything. */
export function calendarHref(scope: LibraryScope, view?: 'arrived' | 'coming'): Href {
  return { pathname: '/calendar', params: { scope, ...(view ? { view } : {}), t: String(Date.now()) } };
}

export function moreHref(kind: MoreKind): Href {
  return { pathname: '/more/[kind]', params: { kind } };
}

/**
 * Applies a link's wishes once per link: call during render with the tab's params; `apply` runs when `t`
 * changes (the pattern React documents for adjusting state when a prop changes).
 */
export function linkStamp(params: { t?: string | string[] }): string | undefined {
  return Array.isArray(params.t) ? params.t[0] : params.t;
}
