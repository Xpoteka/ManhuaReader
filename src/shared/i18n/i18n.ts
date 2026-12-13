/**
 * The app in the reader's language (1.24.0). Every text on screen is written in English in the code and
 * goes through `t()`; `locales/<code>.json` holds each language, English text to translated text. A text a
 * language has no translation for shows in English, so a new text never breaks a screen.
 *
 * - `t('Library')`, `t('Last read {when}', { when })`: a text, with `{names}` filled in.
 * - `tn('{n} chapters', count)`: a text that changes with a number; `locales/en.json` holds its forms
 *   (`{"one": "{n} chapter", "other": "{n} chapters"}`), other languages as many forms as they need
 *   (Russian: one, few, many, other). `{n}` is the number, written the language's way.
 * - `tj('Signed in as {name}', { name: <Text>...</Text> })`: the same, with parts that are elements.
 * - `N_('Paper')`: a text kept in a list or table before it is shown; show it with `t(value)`.
 *
 * Adding a language is one file: copy `locales/en.json` to `locales/<code>.json` (an ISO 639-1 code),
 * set `@name` to the language's own name and translate the values. `npm run i18n` lists what is missing.
 *
 * The language is chosen once, before the screens draw (see LanguageProvider); choosing another draws the
 * app again from the start, so `t()` is a plain function and texts made outside components translate too.
 */
import { cloneElement, isValidElement, type ReactNode } from 'react';

import { initialCatalogs, languageCodes, loadCatalog } from './locales';

/** A text with forms by number: CLDR plural categories. */
export type PluralEntry = Partial<Record<'zero' | 'one' | 'two' | 'few' | 'many', string>> & { other: string };
export type Catalog = { '@name': string } & Record<string, string | PluralEntry>;

const catalogs: Record<string, Catalog> = { ...(initialCatalogs as Record<string, Catalog>) };
const knownCodes = new Set<string>(languageCodes);

export const SOURCE_LANGUAGE = 'en';

/** Own names of shipped languages so Settings can list them without eagerly importing every locale JSON. */
const NATIVE_NAMES: Record<string, string> = {
  de: 'Deutsch',
  en: 'English',
  es: 'Español',
  fr: 'Français',
  it: 'Italiano',
  pt: 'Português',
  ru: 'Русский',
};

function ownName(code: string): string {
  const loaded = catalogs[code]?.['@name'];
  if (loaded) return loaded;
  if (NATIVE_NAMES[code]) return NATIVE_NAMES[code];
  try {
    const dn = new Intl.DisplayNames([code], { type: 'language' }).of(code);
    if (dn) return dn.charAt(0).toLocaleUpperCase(code) + dn.slice(1);
  } catch {}
  return code;
}

/** Every language there is a file for: code and own name ("Deutsch"), English first, then by name. */
export const LANGUAGES: { code: string; name: string }[] = [...knownCodes]
  .map((code) => ({ code, name: ownName(code) }))
  .sort((a, b) => (a.code === SOURCE_LANGUAGE ? -1 : b.code === SOURCE_LANGUAGE ? 1 : a.name.localeCompare(b.name, 'en')));

let current = SOURCE_LANGUAGE;
const inflight = new Map<string, Promise<void>>();

export const language = (): string => current;
export const isLanguage = (code: unknown): boolean => typeof code === 'string' && knownCodes.has(code);

/** Loads a language's catalog chunk on demand (instant if already loaded or English). */
export function ensureLanguage(code: string): Promise<void> {
  if (!knownCodes.has(code) || catalogs[code]) return Promise.resolve();
  const pending = inflight.get(code);
  if (pending) return pending;
  const p = loadCatalog(code)
    .then((cat) => {
      if (cat && typeof cat === 'object') {
        const loaded = cat as Catalog;
        catalogs[code] = loaded;
        if (loaded['@name']) {
          const entry = LANGUAGES.find((l) => l.code === code);
          if (entry) entry.name = loaded['@name'];
        }
      }
    })
    .finally(() => {
      inflight.delete(code);
    });
  inflight.set(code, p);
  return p;
}

/** Switches every later `t()` (the caller draws the app again). */
export function setLanguage(code: string): void {
  current = isLanguage(code) ? code : SOURCE_LANGUAGE;
}

/** The first of the device's languages there is a file for (the device's order), else English. */
export function pickLanguage(tags: readonly (string | null | undefined)[]): string {
  for (const tag of tags) {
    if (!tag) continue;
    if (isLanguage(tag)) return tag;
    const base = tag.toLowerCase().split(/[-_]/)[0];
    if (isLanguage(base)) return base;
  }
  return SOURCE_LANGUAGE;
}

/** For dates and numbers: English as written in Britain (the app's English: "3 December"), else the language. */
export const locale = (): string => (current === 'en' ? 'en-GB' : current);

function fill(text: string, vars?: Record<string, unknown>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? '') : m));
}

/** A key may carry a context for translators ("verb::Read"): the English shows without it. */
const bare = (key: string) => {
  const i = key.indexOf('::');
  return i < 0 ? key : key.slice(i + 2);
};

function lookup(key: string): string | PluralEntry | undefined {
  const hit = catalogs[current]?.[key];
  if (hit !== undefined && hit !== '') return hit;
  return catalogs[SOURCE_LANGUAGE]?.[key];
}

/** A text in the reader's language, `{names}` filled from `vars`. */
export function t(key: string, vars?: Record<string, unknown>): string {
  const hit = lookup(key);
  const text = typeof hit === 'string' ? hit : hit ? hit.other : bare(key);
  return fill(text, vars);
}

/** Marks a text to translate where it is kept, for `t()` to show later. */
export const N_ = <S extends string>(key: S): S => key;

// Hermes (iOS, Android) has no Intl.PluralRules: the rules of the languages we have, then Intl where there is one
const RULES: Record<string, (n: number) => keyof PluralEntry> = {
  en: (n) => (n === 1 ? 'one' : 'other'),
  de: (n) => (n === 1 ? 'one' : 'other'),
  it: (n) => (n === 1 ? 'one' : 'other'),
  es: (n) => (n === 1 ? 'one' : 'other'),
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

export function pluralForm(code: string, n: number): keyof PluralEntry {
  const rule = RULES[code];
  if (rule) return rule(n);
  try {
    return new Intl.PluralRules(code).select(n) as keyof PluralEntry;
  } catch {
    return n === 1 ? 'one' : 'other';
  }
}

let numbers: { code: string; f: Intl.NumberFormat } | null = null;
/** A number written the language's way ("1,234", "1.234", "1 234"). */
export function num(n: number): string {
  if (!numbers || numbers.code !== current) numbers = { code: current, f: new Intl.NumberFormat(locale()) };
  return numbers.f.format(n);
}

/** A text that changes with a number: `{n}` is the number. */
export function tn(key: string, count: number, vars?: Record<string, unknown>): string {
  const hit = lookup(key);
  let text: string;
  if (typeof hit === 'object') {
    const form = pluralForm(typeof catalogs[current]?.[key] === 'object' ? current : SOURCE_LANGUAGE, count);
    text = hit[form] ?? hit.other;
  } else text = hit ?? bare(key);
  return fill(text, { n: num(count), ...vars });
}

/** `t()` with elements among the values: the text as a list of strings and elements, for a <Text>. */
export function tj(key: string, vars: Record<string, ReactNode>): ReactNode[] {
  const text = t(key);
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const v = m[1] in vars ? vars[m[1]] : m[0];
    out.push(isValidElement(v) ? cloneElement(v, { key: `v${i++}` }) : v);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** "A, B and C" in the language. */
export function andList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return t('{list} and {last}', { list: items.slice(0, -1).join(', '), last: items[items.length - 1] });
}

/**
 * A table of choices kept at the top of a file, with its texts (written with `N_()`) shown in the language
 * of the moment: each of `keys` reads `t(english)` when it is read.
 */
export function translated<T extends object>(list: T[], keys: (keyof T)[] = ['label' as keyof T]): T[] {
  return list.map((o) => {
    const out = { ...o };
    for (const k of keys) {
      const english = o[k];
      if (typeof english === 'string') Object.defineProperty(out, k, { get: () => t(english), enumerable: true });
    }
    return out;
  });
}

/** `translated()` for a table by key: `{ pending: { label: N_('Waiting') } }`. */
export function translatedMap<K extends string, T extends object>(map: Record<K, T>, keys: (keyof T)[] = ['label' as keyof T]): Record<K, T> {
  const out = {} as Record<K, T>;
  for (const k of Object.keys(map) as K[]) out[k] = translated([map[k]], keys)[0];
  return out;
}
