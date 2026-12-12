import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Unit tests of the app's logic (domain models, utils, hooks without screens) in Node.
 * `npm test` runs them once, `npm run test:watch` while you write the test first.
 * Components are tested in Storybook (see docs/testing.md).
 */
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\/assets\/(.*)$/, replacement: here('./assets/$1') },
      { find: /^@\/(.*)$/, replacement: here('./src/$1') },
      // Metro's require.context does not exist here: read locales/ from disk instead
      { find: /^\.\/locales$/, replacement: here('./src/lib/locales.node.ts') },
      { find: /^react-native$/, replacement: 'react-native-web' },
    ],
  },
  define: { __DEV__: 'true' },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: ['node_modules', 'e2e', 'server', 'dist'],
    environment: 'node',
    setupFiles: ['./test/setup.ts'],
    clearMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/lib/**/*.ts'],
      exclude: ['src/lib/**/*.web.ts', 'src/lib/offline.ts', 'src/lib/secure.ts', 'src/**/*.test.ts'],
    },
  },
});
