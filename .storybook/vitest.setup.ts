/**
 * Runs before the component tests (the `components` project in vitest.config.ts).
 *
 * After each story has drawn and its `play` has passed, the story is photographed and compared with
 * its picture in `__screenshots__/` next to the story file: the free, self-hosted version of
 * Chromatic's visual tests. Pictures differ between systems (fonts are drawn differently), so the
 * comparison runs on Linux only, where CI runs; elsewhere the stories are still tested, without it.
 * New or intended changes: `npm run test:components -- --update`, look at the pictures, commit them.
 * A story opts out with `parameters: { visual: false }` (an animation that never stands still).
 */
// NativeWind maps className to styles only once its components are registered, which it skips when
// NODE_ENV is "test" (as it is under Vitest): register them here.
import 'react-native-css-interop/dist/runtime/components';
import { afterEach, expect } from 'vitest';
import { page, server } from 'vitest/browser';

const compare = server.platform === 'linux' && !server.config.browser?.ui;

afterEach(async ({ task }) => {
  if (!compare || task.result?.state === 'fail') return;
  // the story with the page colour around it (the decorator in preview.tsx; missing when it opted out)
  const root = document.querySelector('[data-testid="story"]');
  if (!root) return;
  await document.fonts.ready;
  await expect(page.elementLocator(root)).toMatchScreenshot();
});
