import { beforeEach, describe, expect, it, vi } from 'vitest';

import { offlineCover, resetOfflineCoverCache, warmOfflineCovers } from './offline';

const { statCalls, listCalls, files } = vi.hoisted(() => ({
  statCalls: { count: 0 },
  listCalls: { count: 0 },
  files: [] as { name: string; uri: string }[],
}));

vi.mock('expo-file-system', () => {
  class File {
    name: string;
    uri: string;
    size = 100;
    constructor(...parts: unknown[]) {
      const last = String(parts[parts.length - 1] ?? '');
      this.name = last;
      this.uri = `file:///doc/chapters/covers/${last}`;
    }
    get exists() {
      statCalls.count++;
      return files.some((f) => f.name === this.name);
    }
    delete() {}
    write() {}
  }
  class Directory {
    exists = true;
    create() {}
    delete() {}
    list() {
      listCalls.count++;
      return files.map((f) => new File(f.name));
    }
  }
  return { Directory, File, Paths: { document: '/doc', cache: '/cache' } };
});

beforeEach(() => {
  statCalls.count = 0;
  listCalls.count = 0;
  files.length = 0;
  resetOfflineCoverCache();
});

describe('offlineCover cache', () => {
  it('avoids per-render synchronous File.exists syscalls across hundreds of covers', async () => {
    files.push({ name: '7', uri: 'file:///doc/chapters/covers/7' }, { name: '42', uri: 'file:///doc/chapters/covers/42' });
    await warmOfflineCovers();
    for (let id = 1; id <= 500; id++) {
      const uri = offlineCover(id);
      if (id === 7) expect(uri).toBe('file:///doc/chapters/covers/7');
      else if (id === 42) expect(uri).toBe('file:///doc/chapters/covers/42');
      else expect(uri).toBeNull();
    }
    expect(listCalls.count).toBe(1);
    expect(statCalls.count).toBe(0);
  });
});
