/**
 * The page being read, for the reader's chrome (page number, progress bar, chapter title). It changes
 * on every page, so it lives outside React state: only the chrome listens to it (ReaderChrome), and the
 * strip of pages is not drawn again when a page turns.
 */
export type ReadingPlace = { seg: number; page: number };

export type ReadingPlaceStore = {
  get: () => ReadingPlace;
  set: (next: ReadingPlace) => void;
  subscribe: (listener: (place: ReadingPlace) => void) => () => void;
};

export function createReadingPlace(initial: ReadingPlace = { seg: 0, page: 0 }): ReadingPlaceStore {
  let current = initial;
  const listeners = new Set<(place: ReadingPlace) => void>();
  return {
    get: () => current,
    set(next) {
      if (next.seg === current.seg && next.page === current.page) return;
      current = next;
      for (const l of listeners) l(current);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
