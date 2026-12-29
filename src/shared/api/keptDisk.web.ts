/** Where kept answers live in the browser: IndexedDB (kept.ts). A private window may have none: then nothing is kept. */
import type { KeptDisk } from './keptDisk';

type Row = { folder: string; name: string; text: string; at: number };

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise((ok, no) => {
    const req = indexedDB.open('manhuareader-kept', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('answers', { keyPath: ['folder', 'name'] });
    req.onsuccess = () => ok(req.result);
    req.onerror = () => no(req.error);
    req.onblocked = () => no(new Error('blocked'));
  });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await db()).transaction('answers', mode);
  const req = work(tx.objectStore('answers'));
  return new Promise((ok, no) => {
    tx.oncomplete = () => ok(req.result);
    tx.onerror = () => no(tx.error);
    tx.onabort = () => no(tx.error);
  });
}

const all = (folder: string) => IDBKeyRange.bound([folder], [folder, []]);

export const keptDisk: KeptDisk = {
  async folders() {
    const keys = (await run('readonly', (s) => s.getAllKeys())) as [string, string][];
    return [...new Set(keys.map((k) => k[0]))];
  },
  async list(folder) {
    const rows = (await run('readonly', (s) => s.getAll(all(folder)))) as Row[];
    return rows.map((r) => ({ name: r.name, size: r.text.length, at: r.at }));
  },
  async read(folder, name) {
    return ((await run('readonly', (s) => s.get([folder, name]))) as Row | undefined)?.text ?? null;
  },
  async write(folder, name, text) {
    await run('readwrite', (s) => s.put({ folder, name, text, at: Date.now() } satisfies Row));
  },
  async remove(folder, name) {
    await run('readwrite', (s) => s.delete([folder, name]));
  },
  async drop(folder) {
    await run('readwrite', (s) => s.delete(all(folder)));
  },
};
