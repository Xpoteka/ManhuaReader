/** Every file in locales/, by language code: Metro bundles each one (Vitest uses locales.node.ts). */
type Context = { keys(): string[]; (file: string): unknown };
const files = (require as unknown as { context(dir: string, deep: boolean, match: RegExp): Context }).context(
  '../../../locales',
  false,
  /^\.\/[a-z]{2,3}(-[A-Z]{2})?\.json$/,
);

export const catalogFiles: Record<string, unknown> = {};
for (const file of files.keys()) catalogFiles[file.replace(/^\.\/|\.json$/g, '')] = files(file);
