/**
 * Runs the server's tests (server/test/*.test.ts) with a temporary folder of their own, removed afterwards.
 * The tests make a library, a data folder and book files for every test (mkdtemp under os.tmpdir()); without
 * this they stayed in /tmp after each run and a few runs in a row could fill it.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'manhuareader-server-tests-'));
const tests = readdirSync('server/test')
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => join('server/test', f));
const extra = process.argv.slice(2);

const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--test', ...extra, ...(extra.some((a) => a.endsWith('.ts')) ? [] : tests)], {
  stdio: 'inherit',
  env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
});

const clean = () => rmSync(root, { recursive: true, force: true });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => {
  clean();
  process.exit(code ?? (signal ? 1 : 0));
});
