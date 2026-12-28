/**
 * Which components and hooks the React Compiler leaves alone (1.48.0). The compiled ones draw again by
 * themselves when the language changes (src/shared/i18n/stamp.ts); one it leaves alone does so only when it
 * says so with `useLanguageStamp()`. `npm test` fails for one that shows texts and doesn't
 * (server/test/compiled.test.ts).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const babel = require('@babel/core') as typeof import('@babel/core');
const root = new URL('..', import.meta.url).pathname;

function files(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.(test|stories|d)\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

export type Skipped = { file: string; line: number; name: string; why: string; text: string };

/** Every component or hook in `src` the compiler did not take, with its source. */
export function skipped(): Skipped[] {
  const out: Skipped[] = [];
  for (const file of files(join(root, 'src'))) {
    const code = readFileSync(file, 'utf8');
    if (!/\b(use[A-Z]\w*|<[A-Z])/.test(code)) continue;
    const lines = code.split('\n');
    const seen = new Set<number>();
    babel.transformSync(code, {
      filename: file,
      configFile: false,
      babelrc: false,
      code: false,
      parserOpts: { plugins: ['typescript', 'jsx'] },
      plugins: [
        [
          require.resolve('babel-plugin-react-compiler'),
          {
            panicThreshold: 'none',
            logger: {
              logEvent(_: string, e: { kind: string; fnLoc?: { start: { line: number }; end: { line: number } } | null; detail?: unknown; reason?: string }) {
                if (!['CompileError', 'CompileSkip', 'PipelineError'].includes(e.kind) || !e.fnLoc || seen.has(e.fnLoc.start.line)) return;
                seen.add(e.fnLoc.start.line);
                const text = lines.slice(e.fnLoc.start.line - 1, e.fnLoc.end.line).join('\n');
                const d = e.detail as { reason?: string; options?: { reason?: string } } | undefined;
                out.push({
                  file: file.slice(root.length),
                  line: e.fnLoc.start.line,
                  name: /(?:function|const)\s+(\w+)/.exec(text)?.[1] ?? '?',
                  why: e.reason ?? d?.options?.reason ?? d?.reason ?? e.kind,
                  text,
                });
              },
            },
          },
        ],
      ],
    });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) for (const s of skipped()) console.log(`${s.file}:${s.line} ${s.name}: ${s.why}`);
