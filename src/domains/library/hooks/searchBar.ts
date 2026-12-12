/**
 * Whether the Library's search field is out on a phone (1.15.0). It sits where the tab bar is, so the tab
 * bar steps aside while it shows: the Library says so here, AppNav listens.
 */
import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

export function setSearchBarOpen(next: boolean) {
  if (open === next) return;
  open = next;
  for (const tell of listeners) tell();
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
