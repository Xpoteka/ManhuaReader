// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

/** Imports a layer may not make (docs/architecture.md). Types from a domain's model are fine anywhere. */
const restrict = (groups, message) => ({
  '@typescript-eslint/no-restricted-imports': ['error', { patterns: [{ group: groups, allowTypeImports: true, message }] }],
});

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'storybook-static/*'],
  },
  {
    // shared code is what every domain builds on, so it never reaches into a domain
    files: ['src/shared/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/*.stories.tsx'],
    rules: restrict(['@/domains/*', '**/domains/**'], 'src/shared may not import from src/domains (types excepted).'),
  },
  {
    // atomic design: atoms are made of nothing bigger
    files: ['src/shared/ui/atoms/**/*.{ts,tsx}'],
    ignores: ['**/*.stories.tsx'],
    rules: restrict(
      ['@/domains/*', '**/domains/**', '@/shared/ui/molecules/*', '@/shared/ui/organisms/*', '../molecules/*', '../organisms/*'],
      'An atom may only use other atoms.',
    ),
  },
  {
    files: ['src/shared/ui/molecules/**/*.{ts,tsx}'],
    ignores: ['**/*.stories.tsx'],
    rules: restrict(['@/domains/*', '**/domains/**', '@/shared/ui/organisms/*', '../organisms/*'], 'A molecule may use atoms and molecules, not organisms.'),
  },
]);
