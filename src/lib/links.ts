/**
 * Where links go. Library and Updates are tabs that stay open, so a link carries what it wants shown
 * (`scope`, a search) and `t`, a fresh stamp that makes the tab apply it again even when it is the same as last time.
 */
import type { Href } from 'expo-router';

export type LibraryScope = 'mine' | 'server';
export type MoreKind = 'discover' | 'new-series' | 'short-reads' | 'read-again';

/** `kind`: only that media (the Library mixes them since 1.10.0; left out, the media filter stays as it is). `tag` (1.8.0): only that tag, other filters off. */
export function libraryHref(
  opts: { scope?: LibraryScope; q?: string; focus?: boolean; sort?: 'released' | 'added'; kind?: 'comics' | 'ebook' | 'audiobook'; tag?: string } = {},
): Href {
  const params: Record<string, string> = { t: String(Date.now()) };
  if (opts.kind) params.kind = opts.kind;
  if (opts.tag) params.tag = opts.tag;
  if (opts.sort) params.sort = opts.sort;
  if (opts.scope) params.scope = opts.scope;
  if (opts.q !== undefined) params.q = opts.q;
  if (opts.focus) params.focus = '1';
  return { pathname: '/library', params };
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
