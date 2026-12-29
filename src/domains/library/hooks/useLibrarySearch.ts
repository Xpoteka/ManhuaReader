/**
 * The Library's search (1.15.0): what the field holds, the links that fill it, the server's answer (other
 * titles, people, tags), and on phones the bar the field lives in.
 */
import { useFocusEffect } from 'expo-router';
import { type RefObject, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform } from 'react-native';

import type { SearchInput } from '../components/LibrarySearch';
import { type LibraryScope, type LibraryView, type MediaKind, NO_FILTERS } from '../model/library';
import { linkStamp } from '../model/links';
import type { SearchResult } from '../model/types';
import { setSearchBarOpen } from './searchBar';
import type { Client } from '@/shared/api/client';

const KINDS: MediaKind[] = ['comics', 'ebook', 'audiobook'];

/** What a link to the Library can say (linkStamp). */
export type LibraryParams = {
  q?: string;
  scope?: LibraryScope;
  focus?: string;
  kind?: MediaKind;
  tag?: string;
  t?: string;
};

export function useLibrarySearch({
  params,
  view,
  setLibraryView,
  client,
}: {
  params: LibraryParams;
  view: LibraryView;
  setLibraryView: (view: LibraryView) => void;
  client: Client | null;
}) {
  // The search (1.15.0): what the field holds. The list follows when the phone has a moment (`query`), so
  // the field answers each key at once. `searchOut`: on phones the field is out, in the tab bar's place.
  const [text, setText] = useState('');
  const [searchOut, setSearchOut] = useState(false);
  const query = useDeferredValue(text.trim());
  const field = useRef<SearchInput>(null);

  // A link says what to show; Library stays open as a tab, so each link carries a fresh stamp `t` and is
  // applied once. Its search takes the place of the one that was there; the navigation's search (`focus`
  // alone) keeps the field as it is.
  const stamp = linkStamp(params);
  const [linked, setLinked] = useState<string | undefined>(undefined);
  if (stamp !== linked) {
    setLinked(stamp);
    if (stamp) {
      const next = params.focus && params.q === undefined ? text : (params.q ?? '');
      setText(next);
      setSearchOut(!!params.focus || !!next.trim());
    }
  }
  // (applied once: a tab out of view runs its effects again when it comes back, 1.11.0)
  const applied = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!stamp || applied.current === stamp) return;
    applied.current = stamp;
    const patch: Partial<typeof view> = {};
    const kind = params.kind && KINDS.includes(params.kind) ? params.kind : null;
    if (params.scope === 'mine' || params.scope === 'server') patch.scope = params.scope;
    if (params.tag) {
      // a tag on a series page: everything with that tag, nothing else filtered (the sort stays)
      Object.assign(patch, { scope: 'server', filters: { ...NO_FILTERS, tags: [params.tag], media: kind ? [kind] : [] } });
    } else if (kind && !params.q) {
      patch.filters = { ...view.filters, media: [kind] };
    }
    if (Object.keys(patch).length) setLibraryView({ ...view, ...patch });
    // only when a link asks: `view` changes as the reader works with the Library
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  // The server also finds series by other titles, people and tags: asked a moment after typing stops.
  const [server, setServer] = useState<{ q: string; result: SearchResult | null } | null>(null);
  useEffect(() => {
    if (!client || query.length < 2) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      client
        .search(query, ctl.signal)
        .then((result) => setServer({ q: query, result }))
        .catch(() => {
          // offline, or an older server without a search: titles still work
          if (!ctl.signal.aborted) setServer({ q: query, result: null });
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [client, query]);
  const extra = server && server.q === query ? server.result : null;
  const found = useMemo(() => (extra ? new Set(extra.series.map((s) => s.id)) : undefined), [extra]);

  /** The server has had its say about this search (or can't): only then is it known that it finds nothing. */
  const answered = query.length < 2 || server?.q === query;

  return { text, setText, searchOut, setSearchOut, query, field, stamp, extra, found, answered };
}

/**
 * Phones: the search field is a bar in the tab bar's place, out while there is a search (or one is asked
 * for); the tab bar steps aside (AppNav). Wide screens have the field in the header.
 */
export function useLibrarySearchBar({
  wide,
  text,
  setText,
  searchOut,
  setSearchOut,
  field,
  listShown,
  stamp,
  focus,
  ready,
}: {
  wide: boolean;
  text: string;
  setText: (text: string) => void;
  searchOut: boolean;
  setSearchOut: (out: boolean) => void;
  field: RefObject<SearchInput | null>;
  /** The list is up: the loading and "no answer" screens have no bar, and must keep the tab bar. */
  listShown: boolean;
  stamp: string | undefined;
  /** The link asks for the field. */
  focus: string | undefined;
  /** The Library has loaded (the field may be drawn only then). */
  ready: boolean;
}) {
  const searchBar = !wide && (searchOut || !!text);
  // (only while the list is up: the loading and "no answer" screens have no bar, and must keep the tab bar)
  const barUp = searchBar && listShown;
  useLayoutEffect(() => {
    setSearchBarOpen(barUp);
    return () => setSearchBarOpen(false);
  }, [barUp]);
  const closeSearch = useCallback(() => {
    field.current?.blur();
    setText('');
    setSearchOut(false);
  }, [field, setText, setSearchOut]);
  const dropKeyboard = useCallback(() => field.current?.blur(), [field]);
  // Leaving the Library with the field out but nothing in it ends the search, so the tab bar is there on the way back
  const typed = useRef(text);
  useEffect(() => {
    typed.current = text;
  }, [text]);
  useFocusEffect(
    useCallback(
      () => () => {
        if (!typed.current.trim()) setSearchOut(false);
      },
      [setSearchOut],
    ),
  );
  // Android's back button closes the search first
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android' || !barUp) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        closeSearch();
        return true;
      });
      return () => sub.remove();
    }, [barUp, closeSearch]),
  );
  // A link that asks for the field (the navigation's search, Home's): put the cursor in it, once it is drawn
  // (the Library may still be loading). Once per link: a tab out of view runs its effects again.
  const focused = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!stamp || !focus || focused.current === stamp || !field.current) return;
    focused.current = stamp;
    field.current.focus();
  }, [stamp, focus, ready, searchBar, field]);

  return { searchBar, closeSearch, dropKeyboard };
}
