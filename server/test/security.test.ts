/** 1.5.0: what changes when ManhuaReader is on the internet (tunnel or reverse proxy in front). */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import { ACCOUNT_MAX_WAIT_MS, Accounts } from '../auth.ts';
import { isPrivateIp, normalizeIp } from '../net.ts';
import { codeAt, stepAt } from '../totp.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

let r: Reader;
beforeEach(async () => {
  r = await readerServer();
});
afterEach(async () => {
  await r.close();
});

/** A request as Cloudflare Tunnel or Caddy forwards it from a visitor at `ip`. */
const internet = (ip = '203.0.113.7') => ({ 'X-Forwarded-For': ip, 'X-Forwarded-Proto': 'https', 'CF-Connecting-IP': ip });

describe('where requests come from', () => {
  test('private addresses', () => {
    for (const ip of ['10.10.10.47', '192.168.1.2', '172.20.0.1', '127.0.0.1', '::1', '::ffff:10.0.0.5', 'fd12::1', 'fe80::1%eth0', '100.101.102.103'])
      assert.ok(isPrivateIp(ip), ip);
    for (const ip of ['203.0.113.7', '8.8.8.8', '172.32.0.1', '2001:db8::1', '::ffff:8.8.8.8', 'nonsense']) assert.ok(!isPrivateIp(ip), ip);
    assert.equal(normalizeIp('[::FFFF:10.0.0.5]'), '10.0.0.5');
  });

  test('every answer carries the security headers; the web app a content policy; robots are turned away', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mr-web-'));
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>x</title>');
    mkdirSync(join(root, '_expo'));
    const web = await readerServer({ webRoot: root, lib: null });
    try {
      const page = await fetch(`${web.url}/library`);
      assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);
      assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
      for (const [h, v] of [
        ['x-content-type-options', 'nosniff'],
        ['x-frame-options', 'DENY'],
        ['referrer-policy', 'no-referrer'],
      ])
        assert.equal(page.headers.get(h), v);
      assert.match(page.headers.get('x-robots-tag') ?? '', /noindex/);
      assert.equal(page.headers.get('strict-transport-security'), null); // plain http at home
      const api = await fetch(`${web.url}/api/server`, { headers: internet() });
      assert.match(api.headers.get('content-security-policy') ?? '', /default-src 'none'/);
      assert.match(api.headers.get('strict-transport-security') ?? '', /max-age=/);
      const robots = await fetch(`${web.url}/robots.txt`);
      assert.equal(await robots.text(), 'User-agent: *\nDisallow: /\n');
    } finally {
      await web.close();
    }
  });
});

describe('first account', () => {
  test('from the internet it needs the setup code from the log; at home it does not', async () => {
    const info = await r.call('GET', '/api/server', { headers: internet() });
    assert.equal(info.body.setup_required, true);
    assert.equal(info.body.setup_code_required, true);
    assert.equal((await r.call('GET', '/api/server')).body.setup_code_required, false);
    const body = { username: 'owner', password: 'owner-pass' };
    const no = await r.call('POST', '/api/setup', { body, headers: internet() });
    assert.equal(no.status, 403);
    assert.equal(no.body.setup_code_required, true);
    assert.equal((await r.call('POST', '/api/setup', { body: { ...body, setup_code: 'wrong' }, headers: internet() })).status, 403);
    const code = r.app.setupCode();
    assert.match(code ?? '', /^[0-9a-f]{12}$/);
    const ok = await r.call('POST', '/api/setup', { body: { ...body, setup_code: code!.toUpperCase() }, headers: internet() });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.media_token);
    assert.equal(r.app.setupCode(), null);
  });
});

describe('wrong passwords behind a proxy', () => {
  test('the lockout counts the visitor, not the proxy', async () => {
    await twoUsers(r);
    for (let i = 0; i < 10; i++) await r.call('POST', '/api/login', { body: { username: `nobody${i}`, password: 'nope' }, headers: internet('198.51.100.1') });
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' }, headers: internet('198.51.100.1') })).status, 429);
    // Someone else, through the same tunnel, still gets in.
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' }, headers: internet('198.51.100.2') })).status, 200);
  });

  test('one account slows down after five wrong passwords, from any address, without a hard lock', () => {
    const a = r.app.accounts;
    const t = 1_000_000;
    for (let i = 0; i < 4; i++) a.failed(`192.0.2.${i}`, 'Alice', t);
    assert.equal(a.accountWait('alice', t), 0);
    a.failed('192.0.2.9', 'ALICE', t);
    assert.equal(a.accountWait('alice', t), 1000);
    assert.equal(a.accountWait('alice', t + 1000), 0);
    for (let i = 0; i < 20; i++) a.failed('192.0.2.10', 'alice', t);
    assert.equal(a.accountWait('alice', t), ACCOUNT_MAX_WAIT_MS);
    a.succeeded('192.0.2.10', 'alice');
    assert.equal(a.accountWait('alice', t), 0);
  });

  test('a flood of addresses forgets the oldest, not everything', () => {
    const a = r.app.accounts;
    for (let i = 0; i < 10; i++) a.failed('192.0.2.200', null, 5_000);
    for (let i = 0; i < 9_000; i++) a.failed(`10.${i >> 8}.${i & 255}.1`, null, 5_000);
    assert.ok(a.lockedOut('192.0.2.200', 5_000) > 0);
  });
});

describe('picture tokens', () => {
  test('pictures load with a picture token; the sign-in itself only works in a picture address at home', async () => {
    const { admin } = await twoUsers(r);
    const login = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } });
    const { token, media_token } = login.body;
    assert.match(media_token, /^m1\./);
    const cover = (q: string, headers = {}) => r.call('GET', `/api/series/3/cover?token=${encodeURIComponent(q)}`, { headers });
    assert.equal((await cover(media_token, internet())).status, 200);
    assert.equal((await cover(token)).status, 200); // old apps on the home network
    assert.equal((await cover(token, internet())).status, 401); // never from the internet
    assert.equal((await r.call('GET', `/api/me?token=${media_token}`)).status, 401); // only pictures
    assert.equal((await r.call('GET', '/api/me', { token: media_token })).status, 401);
    const fresh = await r.call('GET', '/api/media-token', { token });
    assert.equal(fresh.status, 200);
    assert.equal((await cover(fresh.body.token, internet())).status, 200);
    // Tampered, another user's id, expired: refused.
    const parts = media_token.split('.');
    assert.equal((await cover([parts[0], '1', ...parts.slice(2)].join('.'))).status, 401);
    assert.equal(r.app.accounts.mediaSession(media_token, Date.now() + 49 * 3_600_000), null);
    // Signing out ends its picture tokens too.
    await r.call('POST', '/api/logout', { token });
    assert.equal((await cover(media_token)).status, 401);
    assert.ok(admin);
  });

  test('18+ stays hidden through picture tokens', async () => {
    const { reader } = await twoUsers(r);
    const media = (await r.call('GET', '/api/media-token', { token: reader })).body.token;
    assert.equal((await r.call('GET', `/api/chapters/10/pages/0?token=${media}`)).status, 404);
    assert.equal((await r.call('GET', `/api/chapters/30/pages/0?token=${media}`)).status, 200);
  });
});

describe('admin pages from the internet', () => {
  test('need two-step sign-in, or are home-only when the admin says so', async () => {
    const { admin } = await twoUsers(r);
    assert.equal((await r.call('GET', '/api/users', { token: admin })).status, 200); // home network
    const away = await r.call('GET', '/api/users', { token: admin, headers: internet() });
    assert.equal(away.status, 403);
    assert.equal(away.body.admin_needs, 'two_factor');
    assert.equal((await r.call('GET', '/api/me', { token: admin, headers: internet() })).body.admin_here, false);
    // Turn on two-step sign-in (at home), sign in again with a code: admin works from anywhere.
    const start = await r.call('POST', '/api/me/two-factor', { token: admin, body: { current_password: 'owner-pass' } });
    const step = stepAt();
    await r.call('POST', '/api/me/two-factor/confirm', { token: admin, body: { code: codeAt(start.body.secret, step) } });
    const login = await r.call('POST', '/api/login', { body: { username: 'owner', password: 'owner-pass', code: codeAt(start.body.secret, step + 1) }, headers: internet() });
    assert.equal(login.status, 200);
    assert.equal((await r.call('GET', '/api/users', { token: login.body.token, headers: internet() })).status, 200);
    assert.equal((await r.call('GET', '/api/me', { token: login.body.token, headers: internet() })).body.admin_here, true);
    // The webhook never answers from the internet.
    const secret = (await r.call('GET', '/api/settings', { token: admin })).body.library_hook.secret;
    assert.equal((await r.call('POST', '/api/library/changed', { token: secret, body: {}, headers: internet() })).status, 403);
    assert.equal((await r.call('POST', '/api/library/changed', { token: secret, body: {} })).status, 200);
    // Home only.
    assert.equal((await r.call('PUT', '/api/settings', { token: admin, body: { admin_remote: 'never' } })).status, 200);
    const never = await r.call('GET', '/api/users', { token: login.body.token, headers: internet() });
    assert.equal(never.status, 403);
    assert.equal(never.body.admin_needs, 'home');
  });

  test('without a saved public address, forwarded host names are not trusted', async () => {
    const { admin } = await twoUsers(r);
    const s = await r.call('GET', '/api/settings', { token: admin });
    assert.equal(s.body.lists.mal.callback_url, `${r.url}/api/lists/mal/callback`);
    assert.equal((await r.call('PUT', '/api/settings', { token: admin, body: { public_url: 'not an address' } })).status, 400);
    const p = await r.call('PUT', '/api/settings', { token: admin, body: { public_url: 'https://read.example.com/' } });
    assert.equal(p.body.public_url, 'https://read.example.com');
  });
});

describe('two-step sign-in', () => {
  test('turn on, sign in with a code, a used code and recovery codes, turn off', async () => {
    const { reader } = await twoUsers(r);
    assert.equal((await r.call('POST', '/api/me/two-factor', { token: reader, body: { current_password: 'bad' } })).status, 400);
    const start = await r.call('POST', '/api/me/two-factor', { token: reader, body: { current_password: 'alice-pass' } });
    assert.equal(start.status, 200);
    assert.match(start.body.otpauth_url, /^otpauth:\/\/totp\/ManhuaReader:alice\?secret=[A-Z2-7]+&issuer=ManhuaReader/);
    const secret = start.body.secret;
    assert.equal((await r.call('POST', '/api/me/two-factor/confirm', { token: reader, body: { code: '000000' } })).status, 400);
    const step = stepAt();
    const on = await r.call('POST', '/api/me/two-factor/confirm', { token: reader, body: { code: codeAt(secret, step) } });
    assert.equal(on.status, 200);
    assert.equal(on.body.two_factor, true);
    assert.equal(on.body.recovery_codes.length, 10);
    // Password alone: asks for the code.
    const ask = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } });
    assert.equal(ask.status, 401);
    assert.equal(ask.body.two_factor_required, true);
    // The code used to turn it on can't be used again.
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass', code: codeAt(secret, step) } })).status, 401);
    const ok = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass', code: codeAt(secret, step + 1) } });
    assert.equal(ok.status, 200);
    // A recovery code works once.
    const rc = on.body.recovery_codes[0];
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass', code: rc } })).status, 200);
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass', code: rc } })).status, 401);
    assert.equal((await r.call('GET', '/api/me', { token: ok.body.token })).body.recovery_codes_left, 9);
    // Turning off needs the password and a code.
    assert.equal((await r.call('POST', '/api/me/two-factor/disable', { token: ok.body.token, body: { current_password: 'alice-pass', code: '123' } })).status, 400);
    const off = await r.call('POST', '/api/me/two-factor/disable', { token: ok.body.token, body: { current_password: 'alice-pass', code: on.body.recovery_codes[1] } });
    assert.equal(off.status, 200);
    assert.equal(off.body.two_factor, false);
    assert.equal((await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass' } })).status, 200);
  });

  test('an admin can turn it off for someone who lost their phone', async () => {
    const { admin, reader, readerId } = await twoUsers(r);
    const start = await r.call('POST', '/api/me/two-factor', { token: reader, body: { current_password: 'alice-pass' } });
    await r.call('POST', '/api/me/two-factor/confirm', { token: reader, body: { code: codeAt(start.body.secret, stepAt()) } });
    assert.equal((await r.call('GET', '/api/users', { token: admin })).body.find((u: any) => u.id === readerId).two_factor, true);
    const res = await r.call('PUT', `/api/users/${readerId}`, { token: admin, body: { reset_two_factor: true } });
    assert.equal(res.body.two_factor, false);
  });
});

describe('devices', () => {
  test('a list of signed-in devices; sign one out; unused for 90 days ends it', async () => {
    const { reader } = await twoUsers(r);
    const phone = (await r.call('POST', '/api/login', { body: { username: 'alice', password: 'alice-pass', device: 'iPhone' }, headers: internet('198.51.100.9') })).body.token;
    const list = await r.call('GET', '/api/me/sessions', { token: reader });
    assert.equal(list.body.length, 2);
    const iphone = list.body.find((s: any) => s.device === 'iPhone');
    assert.equal(iphone.ip, '198.51.100.9');
    assert.equal(iphone.current, false);
    assert.equal(list.body.find((s: any) => s.current).device !== 'iPhone', true);
    assert.equal((await r.call('DELETE', `/api/me/sessions/${iphone.id}`, { token: reader })).status, 200);
    assert.equal((await r.call('GET', '/api/me', { token: phone })).status, 401);
    assert.equal((await r.call('DELETE', '/api/me/sessions/0000000000000000', { token: reader })).status, 404);
    // 91 days unused.
    r.app.db.prepare('UPDATE sessions SET last_used_at = ?').run(new Date(Date.now() - 91 * 86_400_000).toISOString());
    assert.equal((await r.call('GET', '/api/me', { token: reader })).status, 401);
  });
});

describe('security log', () => {
  test('sign-ins, wrong passwords and admin changes; admins only', async () => {
    const { admin, reader } = await twoUsers(r);
    await r.call('POST', '/api/login', { body: { username: 'alice', password: 'wrong' }, headers: internet('198.51.100.20') });
    await r.call('PUT', '/api/settings', { token: admin, body: { show_adult_default: true, scraper_api_key: 'abcd' } });
    const log = await r.call('GET', '/api/admin/security-log', { token: admin });
    const events = log.body.map((e: any) => e.event);
    for (const e of ['setup', 'user_created', 'login', 'login_failed', 'settings_changed']) assert.ok(events.includes(e), e);
    const failed = log.body.find((e: any) => e.event === 'login_failed');
    assert.equal(failed.ip, '198.51.100.20');
    assert.equal(failed.username, 'alice');
    const settings = log.body.find((e: any) => e.event === 'settings_changed');
    assert.match(settings.detail, /scraper_api_key \(hidden\)/);
    assert.ok(!settings.detail.includes('abcd'));
    assert.equal((await r.call('GET', '/api/admin/security-log', { token: reader })).status, 403);
  });
});

describe('libraries and 18+', () => {
  test('libraries only inside the mounted folders', async () => {
    const lib = mkdtempSync(join(tmpdir(), 'mr-root-'));
    mkdirSync(join(lib, 'more'));
    const rr = await readerServer({ lib: null, libraryRoots: [lib] });
    try {
      const { admin } = await twoUsers(rr);
      assert.equal((await rr.call('POST', '/api/admin/libraries', { token: admin, body: { path: '/etc' } })).status, 400);
      assert.equal((await rr.call('POST', '/api/admin/libraries', { token: admin, body: { path: `${lib}/../` } })).status, 400);
      assert.equal((await rr.call('POST', '/api/admin/libraries', { token: admin, body: { path: join(lib, 'more') } })).status, 200);
    } finally {
      await rr.close();
    }
  });

  test('the 18+ check lists unflagged series that might be 18+', async () => {
    const { admin, reader } = await twoUsers(r);
    r.app.db
      .prepare("INSERT INTO series_meta (series_id, matched_by, data) VALUES (2, 'sidecar', ?) ON CONFLICT(series_id) DO UPDATE SET data = excluded.data")
      .run(JSON.stringify({ title: 'Paged Saga', alt_titles: [], adult: false, genres: ['Drama', 'Mature'], tags: [] }));
    const check = await r.call('GET', '/api/admin/adult-check', { token: admin });
    const titles = check.body.series.map((s: any) => s.title);
    assert.ok(titles.includes('Paged Saga'));
    assert.ok(!titles.includes('Night Garden')); // flagged already
    assert.deepEqual(check.body.series.find((s: any) => s.title === 'Paged Saga').reasons, ['Genres: Mature']);
    assert.equal((await r.call('POST', '/api/admin/adult', { token: admin, body: { series_ids: [2], adult: true } })).body.changed, 1);
    assert.equal((await r.call('GET', '/api/series/2', { token: reader })).status, 404);
    const again = await r.call('GET', '/api/admin/adult-check', { token: admin });
    assert.ok(!again.body.series.some((s: any) => s.title === 'Paged Saga'));
    assert.equal((await r.call('GET', '/api/admin/adult-check', { token: reader })).status, 403);
    assert.ok(Accounts);
  });
});
