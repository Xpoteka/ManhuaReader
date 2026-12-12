/**
 * The app's texts (1.24.0): finds every text the apps and the server show, keeps `locales/en.json` (the
 * English source) in step with the code, and checks every other language against it.
 *
 *   npm run i18n           update locales/en.json, then list what each language misses
 *   npm run i18n -- --check   only check (CI): exits 1 when en.json is behind the code or a language has
 *                             a text en.json doesn't, a missing `{name}`, or a plural without `other`
 *
 * A text is the first argument of t(), tn(), tj(), N_(), msg() or say(), or the second of tr() and trn(),
 * written as a plain string. Texts of tn() and trn() (and msg()/say()/tr() given a number `n`) change with a
 * number: en.json holds them as {"one": "...", "other": "..."}.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';

const root = new URL('..', import.meta.url).pathname;
const LOCALES = join(root, 'locales');

type Found = { key: string; plural: boolean; where: string };

function files(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!['node_modules', '__tests__', 'test'].includes(e.name)) files(p, out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

const FIRST = new Set(['t', 'tn', 'tj', 'N_', 'msg', 'say']);
const SECOND = new Set(['tr', 'trn']);

export function findTexts(): Found[] {
  const out: Found[] = [];
  for (const file of [...files(join(root, 'src')), ...files(join(root, 'server'))]) {
    const src = readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const fn = n.expression.text;
        const at = FIRST.has(fn) ? 0 : SECOND.has(fn) ? 1 : -1;
        const arg = at >= 0 ? n.arguments[at] : undefined;
        if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) {
          const vars = n.arguments[at + 1];
          const givesN =
            !!vars &&
            ts.isObjectLiteralExpression(vars) &&
            vars.properties.some((p) => p.name && ts.isIdentifier(p.name) && p.name.text === 'n' && /\{n\}/.test(arg.text));
          const plural = fn === 'tn' || fn === 'trn' || (givesN && ['msg', 'say', 'tr'].includes(fn) && !/^\d/.test(arg.text));
          out.push({ key: arg.text, plural, where: `${file.slice(root.length)}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}` });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

type Entry = string | Record<string, string>;
type Catalog = Record<string, Entry>;

const read = (code: string): Catalog => JSON.parse(readFileSync(join(LOCALES, `${code}.json`), 'utf8')) as Catalog;
const languages = () =>
  readdirSync(LOCALES)
    .filter((f) => /^[a-z]{2,3}(-[A-Z]{2})?\.json$/.test(f))
    .map((f) => f.replace(/\.json$/, ''));
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const texts = (e: Entry) => (typeof e === 'string' ? [e] : Object.values(e));

/** English for a key: as it is, or its plural forms (a guess for "one" the first time, to check by hand). */
function english(key: string, plural: boolean, old: Entry | undefined): Entry {
  const bare = key.includes('::') ? key.slice(key.indexOf('::') + 2) : key;
  if (!plural) return typeof old === 'string' && old !== bare ? old : bare;
  if (old && typeof old === 'object' && old.other) return old;
  const one = bare
    .replace(/\{n\} (\w+?)(ies)\b/, '{n} $1y')
    .replace(/\{n\} (\w+?)(sses)\b/, '{n} $1ss')
    .replace(/\{n\} (\w+?[^s])s\b/, '{n} $1')
    .replace(/\{n\} (\S+ )(\w+?[^s])s\b/, '{n} $1$2');
  return { one, other: bare };
}

export function check(found = findTexts()): string[] {
  const problems: string[] = [];
  const en = read('en');
  const keys = new Map(found.map((f) => [f.key, f]));
  for (const [k, f] of keys) if (!(k in en)) problems.push(`en.json: missing "${k}" (${f.where}); run npm run i18n`);
  for (const k of Object.keys(en)) if (k !== '@name' && !keys.has(k)) problems.push(`en.json: "${k}" is not used any more; run npm run i18n`);
  for (const code of languages()) {
    const cat = read(code);
    if (!cat['@name']) problems.push(`${code}.json: "@name" (the language's own name) is missing`);
    for (const [k, v] of Object.entries(cat)) {
      if (k === '@name') continue;
      if (!(k in en)) {
        problems.push(`${code}.json: "${k}" is not in en.json`);
        continue;
      }
      if (typeof v === 'object' && !v.other) problems.push(`${code}.json: "${k}" has no "other" form`);
      const want = names(k.includes('::') ? k.slice(k.indexOf('::') + 2) : k).filter((x) => x !== 'n');
      for (const text of texts(v)) {
        const have = names(text).filter((x) => x !== 'n');
        for (const n of want) if (!have.includes(n)) problems.push(`${code}.json: "${k}" lost {${n}}`);
        for (const n of have) if (!want.includes(n)) problems.push(`${code}.json: "${k}" has {${n}}, which nothing fills`);
      }
    }
  }
  return problems;
}

function update(): void {
  const found = findTexts();
  const old = read('en');
  const plural = new Map<string, boolean>();
  for (const f of found) plural.set(f.key, (plural.get(f.key) ?? false) || f.plural);
  const next: Catalog = { '@name': (old['@name'] as string) || 'English' };
  for (const k of [...plural.keys()].sort((a, b) => a.localeCompare(b, 'en'))) next[k] = english(k, plural.get(k)!, old[k]);
  writeFileSync(join(LOCALES, 'en.json'), JSON.stringify(next, null, 2) + '\n');
  const total = Object.keys(next).length - 1;
  console.log(`locales/en.json: ${total} texts`);
  for (const code of languages().filter((c) => c !== 'en')) {
    const cat = read(code);
    const missing = Object.keys(next).filter((k) => k !== '@name' && !(k in cat));
    console.log(`locales/${code}.json: ${total - missing.length} of ${total}${missing.length ? `, missing ${missing.length}` : ''}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--check')) {
    const problems = check();
    for (const p of problems) console.error(p);
    process.exit(problems.length ? 1 : 0);
  } else update();
}
