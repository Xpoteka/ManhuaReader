/**
 * Every file in locales/, by language code (Vitest uses locales.node.ts; Storybook uses .storybook/stubs/locales.ts).
 *
 * English is bundled eagerly as the source fallback; every other language is loaded lazily as its own async chunk
 * so the web entry bundle and native Hermes startup do not parse ~600 KB of unused locale JSON.
 */
import en from '../../../locales/en.json';

type LazyContext = { keys(): string[]; (file: string): Promise<unknown> };
const files = (require as unknown as { context(dir: string, deep: boolean, match: RegExp, mode: 'lazy'): LazyContext }).context(
  '../../../locales',
  false,
  /^\.\/[a-z]{2,3}(-[A-Z]{2})?\.json$/,
  'lazy',
);

const fileByCode: Record<string, string> = {};
for (const file of files.keys()) fileByCode[file.replace(/^\.\/|\.json$/g, '')] = file;

export const languageCodes: string[] = Object.keys(fileByCode);
export const initialCatalogs: Record<string, unknown> = { en };

export async function loadCatalog(code: string): Promise<unknown | null> {
  if (code === 'en') return en;
  const file = fileByCode[code];
  if (!file) return null;
  const mod = await files(file);
  if (mod && typeof mod === 'object' && 'default' in mod) return (mod as { default: unknown }).default;
  return mod;
}
