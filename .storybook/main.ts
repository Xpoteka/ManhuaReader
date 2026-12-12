import type { StorybookConfig } from '@storybook/react-native-web-vite';
import tailwind from 'tailwindcss';

/**
 * Storybook for the Ink & Seal components, on the web through React Native Web (docs/testing.md).
 * Every story is also a component test (`npm run test:components`), with a screenshot compared to the
 * one in the repo.
 */
const config: StorybookConfig = {
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y', '@storybook/addon-vitest'],
  framework: {
    name: '@storybook/react-native-web-vite',
    options: {
      modulesToTranspile: [
        'react-native-reanimated',
        'react-native-worklets',
        'nativewind',
        'react-native-css-interop',
        'expo-image',
        'expo-modules-core',
        'expo-font',
        'expo-asset',
        'expo-constants',
      ],
      pluginReactOptions: {
        jsxImportSource: 'nativewind',
        babel: { plugins: ['react-native-worklets/plugin'] },
      },
    },
  },
  // fonts, and made-up covers where the app asks its server for them (/api/series/{id}/cover)
  staticDirs: [{ from: '../assets/fonts', to: '/fonts' }, './public'],
  async viteFinal(config) {
    config.css = { ...config.css, postcss: { plugins: [tailwind()] } };
    const stub = (file: string) => new URL(`./stubs/${file}`, import.meta.url).pathname;
    const alias = [
      {
        find: '@react-native/assets-registry/registry',
        replacement: stub('assets-registry.ts'),
      },
      { find: /^\.\/locales$/, replacement: stub('locales.ts') },
      { find: /^expo-router$/, replacement: stub('expo-router.tsx') },
    ];
    const existing = config.resolve?.alias ?? [];
    config.resolve = {
      ...config.resolve,
      alias: Array.isArray(existing)
        ? [...alias, ...existing]
        : [
            ...alias,
            ...Object.entries(existing).map(([find, replacement]) => ({
              find,
              replacement,
            })),
          ],
    };
    config.define = {
      ...config.define,
      'process.env.EXPO_OS': JSON.stringify('web'),
    };
    return config;
  },
};
export default config;
