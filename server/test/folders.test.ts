/** Adding libraries from Settings (1.22.0): the places offered, the folder browser, mounted folders. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { allowedPath, folderPlaces, mountHow, notMountedHelp, readMounts } from '../folders.ts';
import { readerServer, twoUsers } from './helpers.ts';

function mountInfo(points: [string, string][]): string {
  const dir = mkdtempSync(join(tmpdir(), 'mr-mounts-'));
  const lines = [
    '22 28 0:21 / /proc rw,relatime - proc proc rw',
    '28 1 254:0 / / rw,relatime - overlay overlay rw',
    '40 28 0:40 / /tmp rw - tmpfs tmpfs rw',
    '41 28 0:41 /etc/hosts /etc/hosts rw - ext4 /dev/sda1 rw',
    ...points.map(([p, t], i) => `${50 + i} 28 8:1 /x ${p.replace(/ /g, '\\040')} ro,relatime - ${t} /dev/sdb1 rw`),
  ];
  writeFileSync(join(dir, 'mountinfo'), lines.join('\n') + '\n');
  return join(dir, 'mountinfo');
}

describe('folders', () => {
  test('mountinfo: real mounts only, spaces decoded', () => {
    const f = mountInfo([
      ['/library', 'zfs'],
      ['/my manga', 'ext4'],
    ]);
    assert.deepEqual(readMounts(f), ['/etc/hosts', '/library', '/my manga']);
    assert.deepEqual(readMounts('/no/such/file'), []);
  });

  test('places: mounts and roots, never the data folder or the system', () => {
    const base = mkdtempSync(join(tmpdir(), 'mr-places-'));
    for (const d of ['lib', 'latest', 'data', 'lib/inner']) mkdirSync(join(base, d), { recursive: true });
    const o = {
      roots: [join(base, 'lib')],
      mounts: ['/etc/hosts', join(base, 'latest'), join(base, 'data'), join(base, 'lib/inner')],
      hidden: [join(base, 'data')],
    };
    assert.deepEqual(folderPlaces(o), [join(base, 'latest'), join(base, 'lib')]);
    assert.ok(allowedPath(join(base, 'latest'), o));
    assert.ok(allowedPath(join(base, 'lib/inner'), o));
    assert.ok(!allowedPath(join(base, 'data'), o));
    assert.ok(!allowedPath('/etc', o));
    assert.ok(!allowedPath(base, o));
    // no roots: any folder but the data folder
    assert.ok(allowedPath('/srv/x', { ...o, roots: [] }));
    assert.ok(!allowedPath(join(base, 'data', 'x'), { ...o, roots: [] }));
    assert.deepEqual(folderPlaces({ roots: [], mounts: [], hidden: [] }), ['/']);
  });

  test('help names the YAML line for a NAS folder', () => {
    assert.match(mountHow('/mnt/HDDs/Media/manga-latest'), /"- \/mnt\/HDDs\/Media\/manga-latest:\/manga-latest:ro"/);
    assert.match(notMountedHelp('/mnt/HDDs/Media/manga-latest', ['/library']), /It sees \/library\./);
    assert.match(mountHow('/elsewhere'), /mount it into ManhuaReader/);
  });

  test('an admin browses the mounted folders and adds one', async () => {
    const base = mkdtempSync(join(tmpdir(), 'mr-browse-'));
    const lib = join(base, 'library');
    const latest = join(base, 'latest');
    for (const d of [lib, latest, join(latest, 'Series B'), join(latest, 'Series A'), join(latest, '@eaDir'), join(latest, '.hidden'), join(base, 'outside')])
      mkdirSync(d, { recursive: true });
    writeFileSync(join(latest, 'notes.txt'), 'x');
    symlinkSync(join(base, 'outside'), join(latest, 'escape'));
    const r = await readerServer({
      lib: null,
      libraryRoots: [lib],
      mountInfo: mountInfo([[latest, 'zfs']]),
    });
    try {
      const { admin } = await twoUsers(r);
      const top = await r.call('GET', '/api/admin/folders', { token: admin });
      assert.equal(top.status, 200);
      assert.deepEqual(
        top.body.places.map((p: { path: string }) => p.path),
        [latest, lib],
      );
      const inLatest = await r.call('GET', `/api/admin/folders?path=${encodeURIComponent(latest)}`, { token: admin });
      assert.deepEqual(
        inLatest.body.folders.map((f: { name: string }) => f.name),
        ['escape', 'Series A', 'Series B'],
      );
      assert.equal(inLatest.body.parent, null);
      const inSeries = await r.call('GET', `/api/admin/folders?path=${encodeURIComponent(join(latest, 'Series A'))}`, { token: admin });
      assert.equal(inSeries.body.parent, latest);
      // outside the places, or through a link that leads out: refused
      assert.equal((await r.call('GET', `/api/admin/folders?path=${encodeURIComponent(base)}`, { token: admin })).status, 400);
      assert.equal((await r.call('GET', `/api/admin/folders?path=${encodeURIComponent(join(latest, 'escape'))}`, { token: admin })).status, 400);
      assert.equal(
        (
          await r.call('POST', '/api/admin/libraries', {
            token: admin,
            body: { path: join(latest, 'escape') },
          })
        ).status,
        400,
      );
      // not mounted: says how to mount it
      const missing = await r.call('POST', '/api/admin/libraries', {
        token: admin,
        body: { path: '/mnt/HDDs/Media/manga-latest' },
      });
      assert.equal(missing.status, 400);
      assert.match(missing.body.detail, /only sees the folders mounted into it/);
      assert.match(missing.body.detail, /manga-latest:\/manga-latest:ro/);
      // a mounted folder outside MANHUAREADER_LIBRARY_ROOTS can be added
      const added = await r.call('POST', '/api/admin/libraries', {
        token: admin,
        body: { path: latest },
      });
      assert.equal(added.status, 200);
      assert.deepEqual(
        added.body.libraries.map((l: { path: string }) => l.path),
        [latest],
      );
      const again = await r.call('GET', '/api/admin/folders', { token: admin });
      assert.equal(again.body.places[0].library.kind, 'comics');
      const inner = await r.call('GET', `/api/admin/folders?path=${encodeURIComponent(join(latest, 'Series A'))}`, { token: admin });
      assert.deepEqual(inner.body.overlaps, [latest]);
    } finally {
      await r.close();
    }
  });

  test('only admins browse', async () => {
    const r = await readerServer({ lib: null });
    try {
      assert.equal((await r.call('GET', '/api/admin/folders')).status, 401);
    } finally {
      await r.close();
    }
  });
});
