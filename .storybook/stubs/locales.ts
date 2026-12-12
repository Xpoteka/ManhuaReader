/** locales.ts for Storybook (Vite has no require.context): the same files, through import.meta.glob. */
const files = import.meta.glob<{ default: unknown }>('../../locales/*.json', { eager: true });

export const catalogFiles: Record<string, unknown> = {};
for (const [path, mod] of Object.entries(files)) {
  const m = /([a-z]{2,3}(-[A-Z]{2})?)\.json$/.exec(path);
  if (m) catalogFiles[m[1]] = mod.default;
}
