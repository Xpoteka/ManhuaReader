/**
 * The end-to-end tests in parts that run side by side (npm run e2e:parallel). Every part has a server,
 * stand-ins, a library folder and a database of its own, so no part can disturb another; every test of
 * `npm run e2e` runs, on both screens. The tests mostly wait, so four parts take about a third of the time.
 *
 *   npm run e2e:parallel                     everything
 *   npm run e2e:parallel -- home reading     only these specs
 *   E2E_PARTS=3 npm run e2e:parallel         parts per screen (by default 2, or 3 with memory to spare)
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Seconds a spec takes, about: only to share the specs out evenly. One that is not listed counts 10. */
const SECONDS: Record<string, number> = {
  library: 46, reading: 33, books: 31, accounts: 30, settings: 24, gestures: 22, series: 18, home: 16,
  'easter-eggs': 16, saving: 15, requests: 10, languages: 9, taste: 8, 'resilient-reading': 6,
};

function freeMb(): number {
  try {
    return Number(/MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'))?.[1] ?? 0) / 1024;
  } catch {
    return 0;
  }
}

const only = process.argv.slice(2).map((a) => a.replace(/^e2e\//, '').replace(/\.spec\.ts$/, ''));
const specs = readdirSync('e2e')
  .filter((f) => f.endsWith('.spec.ts'))
  .map((f) => f.replace(/\.spec\.ts$/, ''))
  .filter((s) => !only.length || only.includes(s))
  .sort((a, b) => (SECONDS[b] ?? 10) - (SECONDS[a] ?? 10));
if (!specs.length || only.some((o) => !specs.includes(o))) throw new Error(`No such spec: ${only.join(', ')}`);

const perScreen = Math.min(specs.length, Number(process.env.E2E_PARTS) || (freeMb() > 4000 ? 3 : 2));
const parts = Array.from({ length: perScreen }, () => ({ specs: [] as string[], seconds: 0 }));
for (const s of specs) {
  const least = parts.reduce((a, b) => (b.seconds < a.seconds ? b : a));
  least.specs.push(s);
  least.seconds += SECONDS[s] ?? 10;
}

const root = mkdtempSync(join(tmpdir(), 'manhuareader-e2e-'));
const running = new Set<ReturnType<typeof spawn>>();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => running.forEach((c) => c.kill(signal)));

const runs = ['desktop', 'phone'].flatMap((screen, p) =>
  parts.map((part, i) => {
    const name = `${screen}-${i + 1}`;
    const port = 8810 + (p * perScreen + i) * 10;
    return new Promise<{ name: string; code: number; out: string }>((done) => {
      const child = spawn('npx', ['playwright', 'test', `--project=${screen}`, 'upgrade.setup.ts', ...part.specs.map((s) => `e2e/${s}.spec.ts`)], {
        env: {
          ...process.env,
          E2E_ROOT: join(root, name),
          E2E_PORT: String(port),
          MANHUASCRAPER_PORT: String(port + 1),
          CHAPTARR_PORT: String(port + 2),
          E2E_OUTPUT: `test-results/${name}`,
        },
      });
      running.add(child);
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      child.on('close', (code) => {
        running.delete(child);
        done({ name, code: code ?? 1, out });
      });
    });
  }),
);
const results = await Promise.all(runs);
rmSync(root, { recursive: true, force: true });
for (const r of results) console.log(`== ${r.name}\n${r.out}`);
for (const r of results) console.log(`${r.code ? 'FAILED' : 'ok'}  ${r.name}  ${/\d+ passed.*/.exec(r.out)?.[0] ?? ''}`);
process.exit(results.some((r) => r.code) ? 1 : 0);
