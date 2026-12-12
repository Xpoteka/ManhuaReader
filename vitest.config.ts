import { fileURLToPath } from 'node:url';

import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Two kinds of tests (docs/testing.md):
 * - `unit`: the app's logic (domain models, utils, hooks) in Node. `npm test`, `npm run test:watch`.
 * - `components`: every Storybook story drawn in Chromium, its `play` run, and on Linux its picture
 *   compared with the one in the repo. `npm run test:components`.
 */
export default defineConfig({
  define: { __DEV__: 'true' },
  test: {
    // the test server only listens on this machine, and may write files (the screenshots)
    api: { host: '127.0.0.1', allowWrite: true },
    projects: [
      {
        extends: true,
        resolve: {
          alias: [
            { find: /^@\/assets\/(.*)$/, replacement: here('./assets/$1') },
            { find: /^@\/(.*)$/, replacement: here('./src/$1') },
            // Metro's require.context does not exist here: read locales/ from disk instead
            {
              find: /^\.\/locales$/,
              replacement: here('./src/shared/i18n/locales.node.ts'),
            },
            { find: /^react-native$/, replacement: 'react-native-web' },
          ],
        },
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
          exclude: ['node_modules', 'e2e', 'server', 'dist'],
          environment: 'node',
          setupFiles: ['./test/setup.ts'],
          clearMocks: true,
        },
      },
      {
        plugins: [
          storybookTest({
            configDir: here('./.storybook'),
            storybookScript: 'npm run storybook -- --ci',
          }),
        ],
        test: {
          name: 'components',
          // pictures are compared where they were taken: in CI's Playwright image (docs/testing.md), or with VISUAL=1
          provide: { visual: !!process.env.CI || !!process.env.VISUAL },
          // the stories need the real stylesheet (Tailwind through PostCSS, the fonts)
          css: true,
          setupFiles: ['./.storybook/vitest.setup.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({
              launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
            }),
            instances: [{ browser: 'chromium' }],
            // a phone's width: the stories show how components look where most reading happens
            viewport: { width: 414, height: 896 },
            expect: {
              toMatchScreenshot: {
                comparatorName: 'pixelmatch',
                comparatorOptions: {
                  threshold: 0.1,
                  allowedMismatchedPixelRatio: 0.001,
                },
              },
            },
          },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/shared/**/*.ts', 'src/domains/**/*.ts'],
      exclude: ['src/**/*.web.ts', 'src/domains/reader/services/offline.ts', 'src/domains/account/services/secure.ts', 'src/**/*.test.ts', 'src/**/types.ts'],
    },
  },
});
