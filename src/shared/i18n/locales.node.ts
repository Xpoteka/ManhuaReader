/** locales.ts for Vitest, which has no require.context: reads the same folder from disk. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(__dirname, '../../../locales');

export const catalogFiles: Record<string, unknown> = {};
for (const file of readdirSync(dir)) {
  const m = /^([a-z]{2,3}(-[A-Z]{2})?)\.json$/.exec(file);
  if (m) catalogFiles[m[1]] = JSON.parse(readFileSync(join(dir, file), 'utf8'));
}
