/**
 * The server's texts in the reader's language (1.24.0): its messages (errors the apps show), Discover's
 * reasons and chapter labels. The same files as the apps, `locales/<code>.json` (English text to
 * translated text; see src/shared/i18n/i18n.ts), read once at start. The apps send their language as
 * `Accept-Language`; a text a language lacks stays English.
 */
import { readdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';

type PluralEntry = Partial<Record<'zero' | 'one' | 'two' | 'few' | 'many', string>> & { other: string };
type Catalog = Record<string, string | PluralEntry>;

export const SOURCE_LANGUAGE = 'en';
const catalogs = new Map<string, Catalog>();

function loadAll(): void {
  // next to server/ in the repository and in the image (/app/locales)
  const dir = new URL('../locales/', import.meta.url);
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => /^[a-z]{2,3}(-[A-Z]{2})?\.json$/.test(f));
  } catch {
    return; // no translations: everything stays English
  }
  for (const f of files) {
    try {
      catalogs.set(f.replace(/\.json$/, ''), JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as Catalog);
    } catch (e) {
      console.error(`locales/${f}:`, (e as Error).message);
    }
  }
}
loadAll();

export const languages = (): string[] => [...catalogs.keys()];
export const isLanguage = (code: unknown): code is string => typeof code === 'string' && catalogs.has(code);

/** The language of a request: the first of its Accept-Language there is a file for, else English. */
export function requestLanguage(req: IncomingMessage | undefined): string {
  const header = String(req?.headers['accept-language'] ?? '');
  for (const part of header.split(',')) {
    const tag = part.split(';')[0].trim();
    if (!tag) continue;
    if (catalogs.has(tag)) return tag;
    const base = tag.toLowerCase().split(/[-_]/)[0];
    if (catalogs.has(base)) return base;
  }
  return SOURCE_LANGUAGE;
}

function fill(text: string, vars?: Record<string, unknown>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? '') : m));
}

function lookup(lang: string, key: string): { hit: string | PluralEntry | undefined; from: string } {
  const own = catalogs.get(lang)?.[key];
  if (own !== undefined && own !== '') return { hit: own, from: lang };
  return { hit: catalogs.get(SOURCE_LANGUAGE)?.[key], from: SOURCE_LANGUAGE };
}

/** A text in `lang`, `{names}` filled from `vars`. */
export function tr(lang: string, key: string, vars?: Record<string, unknown>): string {
  const { hit } = lookup(lang, key);
  if (typeof hit === 'object' && typeof vars?.n === 'number') return trn(lang, key, vars.n, vars);
  return fill(typeof hit === 'string' ? hit : hit ? hit.other : key, vars);
}

const RULES: Record<string, (n: number) => keyof PluralEntry> = {
  pt: (n) => (n === 0 || n === 1 ? 'one' : 'other'),
  fr: (n) => (n === 0 || n === 1 ? 'one' : 'other'),
  ru: (n) => {
    if (!Number.isInteger(n)) return 'other';
    const d = n % 10;
    const h = n % 100;
    if (d === 1 && h !== 11) return 'one';
    if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return 'few';
    return 'many';
  },
};

function pluralForm(lang: string, n: number): keyof PluralEntry {
  const rule = RULES[lang];
  if (rule) return rule(n);
  try {
    return new Intl.PluralRules(lang).select(n) as keyof PluralEntry;
  } catch {
    return n === 1 ? 'one' : 'other';
  }
}

/** A text that changes with a number (`{n}`). */
export function trn(lang: string, key: string, count: number, vars?: Record<string, unknown>): string {
  const { hit, from } = lookup(lang, key);
  const text = typeof hit === 'object' ? (hit[pluralForm(from, count)] ?? hit.other) : (hit ?? key);
  return fill(text, { n: count.toLocaleString(lang === 'en' ? 'en-GB' : lang), ...vars });
}

/** A text to say later in the language of whoever asks: an error's message (see HttpError). */
export type Msg = { key: string; vars?: Record<string, unknown> };
/** Marks a text kept in a table, said later with `tr()`. */
export const N_ = <S extends string>(key: S): S => key;

export const msg = (key: string, vars?: Record<string, unknown>): Msg => ({ key, vars });

/** A translator for one language (what foryou.ts and the like take). */
export type Say = (key: string, vars?: Record<string, unknown>) => string;
export const sayIn =
  (lang: string): Say =>
  (key, vars) =>
    tr(lang, key, vars);

/** "Chapter 12" made by library.ts, in `lang` (the JSON answers go through this; see sendJson). */
const CHAPTER = /^Chapter (\d+(?:\.\d+)?)$/;
export function chapterWords(lang: string): ((key: string, value: unknown) => unknown) | undefined {
  if (lang === SOURCE_LANGUAGE) return undefined;
  const words = tr(lang, 'Chapter {n}');
  if (words === 'Chapter {n}') return undefined;
  return (key, value) => {
    if (typeof value !== 'string' || (key !== 'label' && key !== 'released_chapter' && key !== 'arrived_chapter')) return value;
    const m = CHAPTER.exec(value);
    return m ? words.replace('{n}', m[1]) : value;
  };
}
