import { expect, test, vi } from 'vitest';

import { createReadingPlace } from './readingPlace';

test('listeners hear a new page, not the same one again', () => {
  const place = createReadingPlace();
  const heard = vi.fn();
  const stop = place.subscribe(heard);
  place.set({ seg: 0, page: 1 });
  place.set({ seg: 0, page: 1 });
  place.set({ seg: 1, page: 1 });
  expect(heard.mock.calls.map((c) => c[0])).toEqual([
    { seg: 0, page: 1 },
    { seg: 1, page: 1 },
  ]);
  stop();
  place.set({ seg: 1, page: 2 });
  expect(heard).toHaveBeenCalledTimes(2);
  expect(place.get()).toEqual({ seg: 1, page: 2 });
});
