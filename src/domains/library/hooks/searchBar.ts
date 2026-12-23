/**
 * Whether the Library's search field is out on a phone (1.15.0). It sits where the tab bar is, so the tab
 * bar steps aside while it shows: the Library says so here, AppNav listens. And the place the search was
 * started from (1.42.0): AppNav says so here, the field keeps it at hand in the round button beside it.
 */
import { useSyncExternalStore } from 'react';

let open = false;
let from: string | null = null;
const listeners = new Set<() => void>();

const tellAll = () => {
  for (const tell of listeners) tell();
};

export function setSearchBarOpen(next: boolean) {
  if (open === next) return;
  open = next;
  if (!next) from = null; // the next search says anew where it starts
  tellAll();
}

/** The search button was pressed in this tab. */
export function setSearchFrom(place: string) {
  if (from === place) return;
  from = place;
  tellAll();
}

function subscribe(tell: () => void) {
  listeners.add(tell);
  return () => {
    listeners.delete(tell);
  };
}

export function useSearchBarOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => false,
  );
}

/** The tab the search was started from; null when a link opened it. */
export function useSearchFrom(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => from,
    () => null,
  );
}
