import { afterEach, expect, it } from 'vitest';

import { pagesSettled, setPagesLoading } from './pagesLoading';

afterEach(() => setPagesLoading(false));

it('waits while pages load, and no longer once cancelled', async () => {
  await pagesSettled();
  setPagesLoading(true);
  let through = 0;
  const abort = new AbortController();
  const a = pagesSettled().then(() => through++);
  const b = pagesSettled(abort.signal).then(() => through++);
  await Promise.resolve();
  expect(through).toBe(0);
  abort.abort();
  await b;
  expect(through).toBe(1);
  setPagesLoading(false);
  await a;
  expect(through).toBe(2);
});
