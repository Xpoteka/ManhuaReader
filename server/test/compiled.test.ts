import assert from 'node:assert/strict';
import { test } from 'node:test';

import { skipped } from '../../scripts/compiled.mts';

/**
 * A component the React Compiler leaves alone keeps its old texts after a language change, unless it listens
 * for one itself (src/shared/i18n/stamp.ts). Fails with the ones to add `useLanguageStamp()` to.
 */
test('every app component the compiler skips listens to the language (1.48.0)', () => {
  const deaf = skipped().filter((s) => /^[A-Z]/.test(s.name) && !/Provider$/.test(s.name) && !s.text.includes('useLanguageStamp()'));
  assert.deepEqual(deaf.map((s) => `${s.file}:${s.line} ${s.name}`), []);
});
