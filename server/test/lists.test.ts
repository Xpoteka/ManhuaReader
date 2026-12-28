/** AniList and MyAnimeList sync (0.9.0): linking, saved series, progress both ways, ratings. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { after, before, beforeEach, describe, test } from 'node:test';

import { openDb } from '../db.ts';
import { normalizeTitle } from '../listsync.ts';
import { fakeLists, type FakeLists } from './fakelists.ts';
import { sidecar, writeJson } from './fixtures.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

let sites: FakeLists;
let r: Reader;
let admin: string;
let alice: string;

before(async () => {
  sites = await fakeLists();
});
after(async () => {
  await r?.close();
  await sites.close();
});
beforeEach(async () => {
  await r?.close();
  sites.al.list = [];
  sites.al.saves = [];
  sites.al.token = 'al-token';
  sites.mal.list = [];
  sites.mal.saves = [];
  sites.mal.token = 'mal-token';
  sites.al.redirect = null;
  sites.mal.redirect = null;
  sites.al.others = [];
  sites.mal.others = [];
  r = await readerServer({ trackerUrls: sites.urls });
  ({ admin, reader: alice } = await twoUsers(r));
  const s = await r.call('PUT', '/api/settings', {
    token: admin,
    body: { anilist_client_id: '42', anilist_client_secret: 'al-secret', mal_client_id: 'mal-id' },
  });
  assert.equal(s.status, 200, JSON.stringify(s.body));
});

/** The cookie the browser that started linking keeps (1.34.0), as a Cookie header. */
const jar = (start: { headers: Headers }) => ({ Cookie: (start.headers.get('set-cookie') ?? '').split(';')[0] });

/** Goes through the sign-in like a browser would: the site sends the reader back with a code and the state. */
async function link(service: 'anilist' | 'mal', token = alice, web = false) {
  const start = await r.call('POST', `/api/lists/${service}/link`, { token, body: { web } });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const url = new URL(start.body.url);
  const state = url.searchParams.get('state')!;
  if (service === 'mal') sites.mal.verifier = url.searchParams.get('code_challenge');
  const back = await fetch(`${r.url}/api/lists/${service}/callback?code=${service === 'mal' ? 'mal-code' : 'al-code'}&state=${encodeURIComponent(state)}`, {
    redirect: 'manual',
    headers: jar(start),
  });
  await r.app.lists.idle();
  return { url, back, text: await back.text() };
}

const lists = async (token = alice) => (await r.call('GET', '/api/lists', { token })).body as any[];
/** As 1.19.0 apps ask: every linked account, not one row per site. */
const accounts = async (token = alice) => (await r.call('GET', '/api/lists?accounts=1', { token })).body as any[];

/** Another AniList account of the same reader: its own sign-in code, token and list. */
function otherAl(name: string, list: FakeLists['al']['list'] = []) {
  const o = { code: `code-${name}`, token: `token-${name}`, id: 100 + sites.al.others.length, name, list, saves: [] as Record<string, unknown>[] };
  sites.al.others.push(o);
  return o;
}

/** Signs in with `code` (which account the site says it is) and comes back; `content`: what the new account syncs. */
async function linkAs(service: 'anilist' | 'mal', code: string, token = alice, content?: string, web = false) {
  const start = await r.call('POST', `/api/lists/${service}/link`, { token, body: { web, content } });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const url = new URL(start.body.url);
  if (service === 'mal') sites.mal.verifier = url.searchParams.get('code_challenge');
  const back = await fetch(`${r.url}/api/lists/${service}/callback?code=${code}&state=${encodeURIComponent(url.searchParams.get('state')!)}`, {
    redirect: 'manual',
    headers: jar(start),
  });
  const text = await back.text();
  await r.app.lists.idle();
  return { back, text };
}

describe('setting up', () => {
  test('admins register the apps; the redirect address is shown and the secret never comes back', async () => {
    // No public address yet: straight from the home network, the address this request came to.
    const s = await r.call('GET', '/api/settings', { token: admin });
    assert.equal(s.body.lists.anilist.client_id, '42');
    assert.equal(s.body.lists.anilist.client_secret_set, true);
    assert.equal(s.body.lists.anilist.ready, true);
    assert.equal(s.body.lists.mal.ready, true); // MyAnimeList works without a secret
    assert.equal(s.body.lists.anilist.redirect_url, `${r.url}/api/lists/anilist/callback`);
    assert.ok(!JSON.stringify(s.body).includes('al-secret'));
    const p = await r.call('PUT', '/api/settings', { token: admin, body: { public_url: 'https://manga.example.com/' } });
    assert.equal(p.body.lists.mal.redirect_url, 'https://manga.example.com/api/lists/mal/callback');
    assert.equal((await r.call('PUT', '/api/settings', { token: alice, body: { anilist_client_id: 'x' } })).status, 403);
  });

  test('a site no admin set up cannot be linked', async () => {
    await r.call('PUT', '/api/settings', { token: admin, body: { anilist_client_id: '' } });
    const l = await lists();
    assert.equal(l.find((x) => x.service === 'anilist').available, false);
    const start = await r.call('POST', '/api/lists/anilist/link', { token: alice, body: {} });
    assert.equal(start.status, 409);
    assert.match(start.body.detail, /admin adds it in Settings/);
    assert.equal((await r.call('POST', '/api/lists/kitsu/link', { token: alice, body: {} })).status, 404);
  });
});

describe('linking', () => {
  test('AniList: the sign-in page, the way back, and the account name', async () => {
    const { url, back, text } = await link('anilist');
    assert.equal(url.origin + url.pathname, `${sites.urls.anilistAuth}/authorize`);
    assert.equal(url.searchParams.get('client_id'), '42');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.match(url.searchParams.get('redirect_uri')!, /\/api\/lists\/anilist\/callback$/);
    assert.equal(back.status, 200);
    assert.match(text, /AniList is linked/);
    assert.match(text, /alice_al/);
    const al = (await lists()).find((x) => x.service === 'anilist');
    assert.equal(al.linked, true);
    assert.equal(al.account, 'alice_al');
    assert.ok(al.last_sync_at, 'synced right after linking');
    // The admin's own account is not linked
    assert.equal((await lists(admin)).find((x) => x.service === 'anilist').linked, false);
  });

  test('MyAnimeList uses PKCE and keeps the refresh token; the web app is sent back to Settings', async () => {
    const { url, back } = await link('mal', alice, true);
    assert.equal(url.searchParams.get('code_challenge_method'), 'plain');
    assert.ok(url.searchParams.get('code_challenge')!.length >= 43);
    assert.equal(back.status, 302);
    assert.equal(back.headers.get('location'), '/settings/lists?list=mal&linked=1&account=alice_mal');
    assert.equal((await lists()).find((x) => x.service === 'mal').account, 'alice_mal');
  });

  test('a used or made-up state is refused', async () => {
    const start = await r.call('POST', '/api/lists/anilist/link', { token: alice, body: {} });
    const state = new URL(start.body.url).searchParams.get('state')!;
    const first = await fetch(`${r.url}/api/lists/anilist/callback?code=al-code&state=${state}`, { headers: jar(start) });
    assert.equal(first.status, 200);
    const again = await fetch(`${r.url}/api/lists/anilist/callback?code=al-code&state=${state}`, { headers: jar(start) });
    assert.equal(again.status, 400);
    assert.match(await again.text(), /expired/);
    const denied = await fetch(`${r.url}/api/lists/anilist/callback?error=access_denied&state=x`);
    assert.match(await denied.text(), /didn&#39;t allow|didn't allow/);
  });

  test('unlinking forgets the account and what its list held', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 1, score: 0 }];
    await link('anilist');
    const del = await r.call('DELETE', '/api/lists/anilist', { token: alice });
    assert.equal(del.body.linked, false);
    assert.equal((r.app.db.prepare('SELECT COUNT(*) AS n FROM tracker_entries').get() as { n: number }).n, 0);
  });
});

describe('linking from a server only reachable at home', () => {
  const linkedAs = async (k: string) => (await lists()).find((x) => x.service === k).account;

  test('the redirect URL registered on the site is sent as is, and the reader pastes the address they land on', async () => {
    sites.mal.redirect = 'https://xpoteka.me/';
    const set = await r.call('PUT', '/api/settings', { token: admin, body: { mal_redirect_url: 'https://xpoteka.me/' } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.lists.mal.redirect_url, 'https://xpoteka.me/');
    assert.equal(set.body.lists.mal.registered_url, 'https://xpoteka.me/');
    assert.match(set.body.lists.mal.callback_url, /\/api\/lists\/mal\/callback$/);
    assert.equal(set.body.lists.mal.paste, true);
    assert.equal(set.body.lists.anilist.paste, false);

    const start = await r.call('POST', '/api/lists/mal/link', { token: alice, body: {} });
    assert.equal(start.body.paste, true);
    const url = new URL(start.body.url);
    assert.equal(url.searchParams.get('redirect_uri'), 'https://xpoteka.me/');
    sites.mal.verifier = url.searchParams.get('code_challenge');
    const landed = `https://xpoteka.me/?code=mal-code&state=${encodeURIComponent(url.searchParams.get('state')!)}`;
    const done = await r.call('POST', '/api/lists/mal/finish', { token: alice, body: { input: `  ${landed}\n` } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.linked, true);
    assert.equal(await linkedAs('mal'), 'alice_mal');
    await r.app.lists.idle();
  });

  test('the code alone is enough: it goes with the latest sign-in started', async () => {
    const pin = `${sites.urls.anilistAuth}/pin`;
    sites.al.redirect = pin;
    await r.call('PUT', '/api/settings', { token: admin, body: { anilist_redirect_url: pin } });
    await r.call('POST', '/api/lists/anilist/link', { token: alice, body: {} });
    const start = await r.call('POST', '/api/lists/anilist/link', { token: alice, body: {} });
    assert.equal(start.body.paste, true);
    assert.equal(new URL(start.body.url).searchParams.get('redirect_uri'), pin);
    // Someone else's sign-in is not used
    assert.equal((await r.call('POST', '/api/lists/anilist/finish', { token: admin, body: { input: 'al-code' } })).status, 400);
    const done = await r.call('POST', '/api/lists/anilist/finish', { token: alice, body: { input: 'al-code' } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(await linkedAs('anilist'), 'alice_al');
    await r.app.lists.idle();
  });

  test('AniList with only a client ID: its pin page shows the token, which is pasted', async () => {
    sites.al.token = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';
    await r.call('PUT', '/api/settings', { token: admin, body: { anilist_client_id: '', anilist_client_secret: '' } }); // clears the secret too
    let s = await r.call('PUT', '/api/settings', { token: admin, body: { anilist_client_id: '42' } });
    assert.equal(s.body.lists.anilist.ready, false, 'no secret and no pin page: not ready');
    s = await r.call('PUT', '/api/settings', { token: admin, body: { anilist_redirect_url: s.body.lists.anilist.pin_url } });
    assert.equal(s.body.lists.anilist.ready, true);
    const start = await r.call('POST', '/api/lists/anilist/link', { token: alice, body: {} });
    const url = new URL(start.body.url);
    assert.equal(url.searchParams.get('response_type'), 'token');
    assert.equal(start.body.paste, true);
    const bad = await r.call('POST', '/api/lists/anilist/finish', { token: alice, body: { input: 'eyJx.eyJy.wrong' } });
    assert.equal(bad.status, 400);
    assert.match(bad.body.detail, /didn't accept that token/);
    const done = await r.call('POST', '/api/lists/anilist/finish', { token: alice, body: { input: sites.al.token } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(await linkedAs('anilist'), 'alice_al');
    const row = r.app.db.prepare("SELECT expires_at FROM trackers WHERE service = 'anilist'").get() as { expires_at: string };
    assert.ok(Date.parse(row.expires_at) > Date.now() + 300 * 86_400_000, 'a year');
    await r.app.lists.idle();
  });

  test('a redirect URL that is not a whole address is refused', async () => {
    const bad = await r.call('PUT', '/api/settings', { token: admin, body: { mal_redirect_url: 'https:xpoteka.me' } });
    assert.equal(bad.status, 400);
    assert.match(bad.body.detail, /isn't a whole web address/);
    const cleared = await r.call('PUT', '/api/settings', { token: admin, body: { mal_redirect_url: '' } });
    assert.equal(cleared.body.lists.mal.registered_url, '');
    assert.equal(cleared.body.lists.mal.paste, false);
  });

  test('when the site refuses the redirect URL, the page says what to check', async () => {
    sites.mal.redirect = 'https://somewhere.else/cb';
    const start = await r.call('POST', '/api/lists/mal/link', { token: alice, body: {} });
    const url = new URL(start.body.url);
    sites.mal.verifier = url.searchParams.get('code_challenge');
    const back = await fetch(`${r.url}/api/lists/mal/callback?code=mal-code&state=${encodeURIComponent(url.searchParams.get('state')!)}`, { headers: jar(start) });
    assert.equal(back.status, 400);
    const text = await back.text();
    assert.match(text, /Client authentication failed/);
    assert.match(text, /redirect URL there is exactly the one registered on MyAnimeList/);

    sites.al.redirect = 'https://somewhere.else/cb';
    const al = await r.call('POST', '/api/lists/anilist/link', { token: alice, body: {} });
    const pasted = await r.call('POST', '/api/lists/anilist/finish', {
      token: alice,
      body: { input: `${new URL(al.body.url).searchParams.get('redirect_uri')}?code=al-code` },
    });
    assert.equal(pasted.status, 400);
    assert.match(pasted.body.detail, /redirect_uri.*must be exactly the one registered on AniList/s);
  });

  test('pasting a refusal or an address without a code says so', async () => {
    await r.call('POST', '/api/lists/mal/link', { token: alice, body: {} });
    const no = await r.call('POST', '/api/lists/mal/finish', { token: alice, body: { input: 'https://xpoteka.me/?error=access_denied' } });
    assert.match(no.body.detail, /didn't allow/);
    const empty = await r.call('POST', '/api/lists/mal/finish', { token: alice, body: { input: '' } });
    assert.equal(empty.status, 400);
    const none = await r.call('POST', '/api/lists/mal/finish', { token: admin, body: { input: 'mal-code' } });
    assert.equal(none.status, 400);
    assert.match(none.body.detail, /expired or was started elsewhere/);
  });
});

describe('saved series', () => {
  test('entries on the list go into My library, matched by id or by title', async () => {
    sites.al.list = [
      { mediaId: 1003, status: 'CURRENT', progress: 0, score: 0 }, // AniList id ManhuaScraper knows
      { mediaId: 1002, status: 'PLANNING', progress: 0, score: 0 }, // MyAnimeList id ManhuaScraper knows
      { mediaId: 1004, status: 'DROPPED', progress: 0, score: 0 }, // by title, but dropped: not imported
      { mediaId: 1099, status: 'CURRENT', progress: 0, score: 0 }, // not on this server
    ];
    await link('anilist');
    const mine = (await r.call('GET', '/api/library?scope=mine&all=true', { token: alice })).body as { id: number }[];
    assert.deepEqual(mine.map((s) => s.id).sort(), [2, 3]);
    const al = (await lists()).find((x) => x.service === 'anilist');
    assert.equal(al.entries, 4);
    assert.equal(al.unmatched, 1);
    assert.equal(al.last_summary.added, 2);
    const un = (await r.call('GET', '/api/lists/anilist/entries?only=unmatched', { token: alice })).body;
    assert.deepEqual(
      un.map((e: any) => e.title),
      ['Not Downloaded Anywhere'],
    );
    assert.equal(un[0].url, 'https://anilist.co/manga/1099');
    const all = (await r.call('GET', '/api/lists/anilist/entries', { token: alice })).body;
    assert.equal(all.find((e: any) => e.remote_id === 1004).matched_by, 'title');
  });

  test('a series taken out of My library is not put back; it is once it lands on the server', async () => {
    sites.al.list = [
      { mediaId: 1003, status: 'CURRENT', progress: 0, score: 0 },
      { mediaId: 1099, status: 'CURRENT', progress: 0, score: 0 },
    ];
    await link('anilist');
    await r.call('DELETE', '/api/shelf/3', { token: alice });
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    let mine = (await r.call('GET', '/api/library?scope=mine&all=true', { token: alice })).body as { id: number }[];
    assert.deepEqual(
      mine.map((s) => s.id),
      [],
    );
    // A folder for it shows up later (ManhuaScraper added it): the next sync finds it
    mkdirSync(join(r.lib, 'Not Downloaded Anywhere'));
    writeJson(join(r.lib, 'Not Downloaded Anywhere', 'manhua.json'), sidecar({ title: 'Not Downloaded Anywhere', scraperId: 9 }));
    await r.app.library.scan();
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    mine = (await r.call('GET', '/api/library?scope=mine&all=true', { token: alice })).body;
    assert.deepEqual(
      mine.map((s) => s.id),
      [9],
    );
  });

  test("the statuses to bring over are the reader's choice", async () => {
    sites.al.list = [{ mediaId: 1004, status: 'DROPPED', progress: 0, score: 0 }];
    await link('anilist');
    const put = await r.call('PUT', '/api/lists/anilist', { token: alice, body: { import_statuses: ['reading', 'dropped'] } });
    assert.deepEqual(put.body.import_statuses, ['reading', 'dropped']);
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    const mine = (await r.call('GET', '/api/library?scope=mine&all=true', { token: alice })).body as { id: number }[];
    assert.deepEqual(
      mine.map((s) => s.id),
      [4],
    );
    assert.equal((await r.call('PUT', '/api/lists/anilist', { token: alice, body: { import_statuses: ['watching'] } })).status, 400);
  });

  test('adding to My library puts the series on the list as planning', async () => {
    await link('anilist');
    await r.call('PUT', '/api/shelf/3', { token: alice });
    await r.app.lists.idle();
    assert.deepEqual(sites.al.list, [{ mediaId: 1003, status: 'PLANNING', progress: 0, score: 0 }]);
    // A series the library has no AniList id for is looked up by its title: one exact hit is taken
    await r.call('PUT', '/api/shelf/4', { token: alice });
    await r.app.lists.idle();
    assert.deepEqual(sites.al.list[1], { mediaId: 1004, status: 'PLANNING', progress: 0, score: 0 });
    const al = (await r.call('GET', '/api/series/4/lists', { token: alice })).body.lists.find((x: any) => x.service === 'anilist');
    assert.equal(al.matched_by, 'search');
    // ... and the next sync keeps that match although the library still has no id for it
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    const entries = (await r.call('GET', '/api/lists/anilist/entries', { token: alice })).body;
    assert.equal(entries.find((e: any) => e.remote_id === 1004).series_id, 4);
  });

  test('a series not found by its exact title stays off the list, and is not looked up again right away', async () => {
    sites.al.media.find((m) => m.id === 1004)!.title = 'Waiting Room';
    try {
      await link('anilist');
      await r.call('PUT', '/api/shelf/4', { token: alice });
      await r.app.lists.idle();
      assert.equal(sites.al.list.length, 0);
      const searches = sites.calls.length;
      await r.call('PUT', '/api/shelf/4', { token: alice });
      await r.app.lists.idle();
      assert.equal(sites.calls.length, searches);
    } finally {
      sites.al.media.find((m) => m.id === 1004)!.title = 'Waiting';
    }
  });

  test('without list-site ids in manhua.json titles still match', async () => {
    writeJson(join(r.lib, 'Tower of Tests', 'manhua.json'), sidecar({ title: 'Tower of Tests' }));
    await r.app.library.scan();
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 0, score: 0 }];
    await link('anilist');
    const all = (await r.call('GET', '/api/lists/anilist/entries', { token: alice })).body;
    assert.equal(all[0].series_id, 3);
    assert.equal(all[0].matched_by, 'title');
  });
});

describe('taking a series out of My library', () => {
  test('never read: it comes off both lists, and the next sync does not bring it back', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'PLANNING', progress: 0, score: 0 }];
    sites.mal.list = [{ id: 3003, status: 'plan_to_read', num_chapters_read: 0, score: 0 }];
    await link('anilist');
    await link('mal');
    assert.ok((await r.call('GET', '/api/library?scope=mine', { token: alice })).body.some((s: any) => s.id === 3));
    await r.call('DELETE', '/api/shelf/3', { token: alice });
    await r.app.lists.idle();
    assert.deepEqual(sites.al.list, []);
    assert.deepEqual(sites.mal.list, []);
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    await r.call('POST', '/api/lists/mal/sync', { token: alice });
    assert.ok(!(await r.call('GET', '/api/library?scope=mine', { token: alice })).body.some((s: any) => s.id === 3));
    assert.equal((await r.call('GET', '/api/series/3/lists', { token: alice })).body.lists[0].on_list, false);
    // Put back: on the list again
    await r.call('PUT', '/api/shelf/3', { token: alice });
    await r.app.lists.idle();
    assert.deepEqual(sites.al.list, [{ mediaId: 1003, status: 'PLANNING', progress: 0, score: 0 }]);
  });

  test('partly read: marked Dropped with what was read; put back, it is Reading again', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 1, score: 0 }];
    await link('anilist');
    await r.call('PUT', '/api/progress/31', { token: alice, body: { page: 3, pages: 4 } });
    await r.call('DELETE', '/api/shelf/3', { token: alice });
    await r.app.lists.idle();
    assert.deepEqual(sites.al.list, [{ mediaId: 1003, status: 'DROPPED', progress: 2, score: 0 }]);
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    assert.ok(!(await r.call('GET', '/api/library?scope=mine', { token: alice })).body.some((s: any) => s.id === 3));
    await r.call('PUT', '/api/shelf/3', { token: alice });
    await r.app.lists.idle();
    assert.equal(sites.al.list[0].status, 'CURRENT');
  });

  test('completed series are left alone, and so is everything when "Keep my library" is off', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'COMPLETED', progress: 3, score: 0 }];
    sites.mal.list = [{ id: 3003, status: 'plan_to_read', num_chapters_read: 0, score: 0 }];
    await link('anilist');
    await link('mal');
    await r.call('PUT', '/api/lists/mal', { token: alice, body: { add_to_list: false } });
    await r.app.lists.idle();
    sites.al.saves = [];
    sites.mal.saves = [];
    await r.call('DELETE', '/api/shelf/3', { token: alice });
    await r.app.lists.idle();
    assert.equal(sites.al.list[0].status, 'COMPLETED');
    assert.equal(sites.mal.list.length, 1);
    assert.equal(sites.al.saves.length + sites.mal.saves.length, 0);
  });

  test('taken out and put back before it was sent: nothing changes on the list', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'PLANNING', progress: 0, score: 0 }];
    await link('anilist');
    r.app.lists.pushDelayMs = 60_000;
    await r.call('DELETE', '/api/shelf/3', { token: alice });
    await r.call('PUT', '/api/shelf/3', { token: alice });
    await r.app.lists.idle();
    assert.deepEqual(sites.al.list, [{ mediaId: 1003, status: 'PLANNING', progress: 0, score: 0 }]);
    assert.deepEqual(sites.al.saves, []);
  });

  test('without a wait: reading sends progress by itself a moment later', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'PLANNING', progress: 0, score: 0 }];
    await link('anilist');
    r.app.lists.pushDelayMs = 20;
    await r.call('PUT', '/api/progress/30', { token: alice, body: { page: 3, pages: 4 } });
    for (let i = 0; i < 50 && sites.al.list[0].progress === 0; i++) await new Promise((res) => setTimeout(res, 20));
    assert.deepEqual(sites.al.list[0], { mediaId: 1003, status: 'CURRENT', progress: 1, score: 0 });
  });
});

describe('my status', () => {
  const status = async (id: number) => (await r.call('GET', `/api/series/${id}`, { token: alice })).body.my_status;
  const finished = () =>
    writeJson(
      join(r.lib, 'Tower of Tests', 'manhua.json'),
      sidecar({
        title: 'Tower of Tests',
        scraperId: 3,
        ids: { anilist: 1003 },
        status: 'completed',
        latest: 3,
        chapters: [1, 2, 3].map((n) => ({ file: `Chapter ${n}.cbz`, number: n, scraper_chapter_id: 29 + n })),
      }),
    );

  test('added: Plan to read; a chapter read: Reading; an ongoing series read to the end stays Reading', async () => {
    assert.equal(await status(3), null);
    assert.equal((await r.call('PUT', '/api/shelf/3', { token: alice })).body.my_status, 'planning');
    assert.equal(await status(3), 'planning');
    await r.call('PUT', '/api/progress/30', { token: alice, body: { page: 3, pages: 4 } });
    assert.equal(await status(3), 'reading');
    await r.call('POST', '/api/progress', { token: alice, body: { series_id: 3, read: true } });
    assert.equal(await status(3), 'reading');
    const mine = (await r.call('GET', '/api/library?scope=mine', { token: alice })).body;
    assert.equal(mine.find((x: any) => x.id === 3).my_status, 'reading');
  });

  test('a finished series read to its end is Completed, and reading never moves it back; by hand it can', async () => {
    finished();
    await r.app.library.scan();
    await r.call('PUT', '/api/shelf/3', { token: alice });
    await r.call('POST', '/api/progress', { token: alice, body: { series_id: 3, read: true } });
    assert.equal(await status(3), 'completed');
    await r.call('POST', '/api/progress', { token: alice, body: { chapter_ids: [32], read: false } });
    await r.call('PUT', '/api/progress/32', { token: alice, body: { page: 3, pages: 4 } });
    assert.equal(await status(3), 'completed');
    assert.equal((await r.call('PUT', '/api/shelf/3/status', { token: alice, body: { status: 'dropped' } })).body.my_status, 'dropped');
    assert.equal(await status(3), 'dropped');
    assert.equal((await r.call('PUT', '/api/shelf/3/status', { token: alice, body: { status: 'later' } })).status, 400);
  });

  test('dropped, then read again: Reading; setting a status puts the series in My library', async () => {
    const put = await r.call('PUT', '/api/shelf/2/status', { token: alice, body: { status: 'dropped' } });
    assert.equal(put.body.in_library, true);
    assert.ok((await r.call('GET', '/api/library?scope=mine', { token: alice })).body.some((x: any) => x.id === 2));
    await r.call('PUT', '/api/progress/20', { token: alice, body: { page: 4, pages: 5 } });
    assert.equal(await status(2), 'reading');
  });

  test('the status goes to the lists, and a status changed on the site comes here', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'PLANNING', progress: 0, score: 0 }];
    sites.mal.list = [{ id: 3003, status: 'plan_to_read', num_chapters_read: 0, score: 0 }];
    await link('anilist');
    await link('mal');
    assert.equal(await status(3), 'planning');
    await r.call('PUT', '/api/shelf/3/status', { token: alice, body: { status: 'paused' } });
    await r.app.lists.idle();
    assert.equal(sites.al.list[0].status, 'PAUSED');
    assert.equal(sites.mal.list[0].status, 'on_hold');
    // Reading a chapter: Reading here and there
    await r.call('PUT', '/api/progress/30', { token: alice, body: { page: 3, pages: 4 } });
    await r.app.lists.idle();
    assert.equal(await status(3), 'reading');
    assert.deepEqual(sites.al.list[0], { mediaId: 1003, status: 'CURRENT', progress: 1, score: 0 });
    assert.equal(sites.mal.list[0].status, 'reading');
    // Dropped on AniList: comes here at the next sync, then goes on to MyAnimeList
    sites.al.list[0].status = 'DROPPED';
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    assert.equal(await status(3), 'dropped');
    await r.app.lists.idle();
    assert.equal(sites.mal.list[0].status, 'dropped');
    // No ping-pong
    const saves = sites.al.saves.length;
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    assert.equal(sites.al.saves.length, saves);
  });

  test('a series brought in from a list keeps its status there', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'PAUSED', progress: 0, score: 0 }];
    await link('anilist');
    assert.equal(await status(3), 'paused');
  });
});

describe('reading progress', () => {
  test('chapters read on AniList are marked read here', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 2, score: 0 }];
    await link('anilist');
    const s = (await r.call('GET', '/api/series/3', { token: alice })).body;
    assert.deepEqual(
      s.chapter_list.map((c: any) => !!c.progress?.completed),
      [true, true, false],
    );
    assert.equal((await lists()).find((x) => x.service === 'anilist').last_summary.read_here, 2);
    // Marking one unread here does not get it marked read again by the next sync
    await r.call('POST', '/api/progress', { token: alice, body: { chapter_ids: [31], read: false } });
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    const again = (await r.call('GET', '/api/series/3', { token: alice })).body;
    assert.equal(again.chapter_list[1].progress, null);
  });

  test('finishing a chapter here moves the list forward, and completes it at the last chapter', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'PLANNING', progress: 0, score: 0 }];
    sites.mal.list = [{ id: 3003, status: 'plan_to_read', num_chapters_read: 0, score: 0 }];
    await link('anilist');
    await link('mal');
    await r.call('PUT', '/api/progress/30', { token: alice, body: { page: 3, pages: 4 } });
    await r.app.lists.idle();
    assert.deepEqual(sites.al.list[0], { mediaId: 1003, status: 'CURRENT', progress: 1, score: 0 });
    // MyAnimeList has Tower of Tests as 3003, which ManhuaScraper doesn't know: matched by title
    assert.equal(sites.mal.list[0].num_chapters_read, 1);
    assert.equal(sites.mal.list[0].status, 'reading');
    // Half a chapter does not count
    await r.call('PUT', '/api/progress/31', { token: alice, body: { page: 1, pages: 4, offset: 0.2 } });
    await r.app.lists.idle();
    assert.equal(sites.al.list[0].progress, 1);
    await r.call('POST', '/api/progress', { token: alice, body: { series_id: 3, read: true } });
    await r.app.lists.idle();
    assert.deepEqual(sites.al.list[0], { mediaId: 1003, status: 'COMPLETED', progress: 3, score: 0 });
    assert.equal(sites.mal.list[0].status, 'completed');
  });

  test('progress never goes backwards on the list', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 2, score: 0 }];
    await link('anilist');
    await r.call('POST', '/api/progress', { token: alice, body: { chapter_ids: [30, 31], read: false } });
    await r.app.lists.idle();
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    assert.equal(sites.al.list[0].progress, 2);
    assert.equal(sites.al.saves.length, 0);
  });

  test('progress sync can be switched off', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 2, score: 0 }];
    await link('anilist');
    await r.call('PUT', '/api/lists/anilist', { token: alice, body: { sync_progress: false } });
    await r.call('PUT', '/api/progress/32', { token: alice, body: { page: 3, pages: 4 } });
    await r.app.lists.idle();
    assert.equal(sites.al.list[0].progress, 2);
  });
});

describe('ratings', () => {
  test('a rating here goes to both lists, in their own scales', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 0, score: 0 }];
    sites.mal.list = [{ id: 3003, status: 'reading', num_chapters_read: 0, score: 0 }];
    await link('anilist');
    await link('mal');
    const put = await r.call('PUT', '/api/series/3/rating', { token: alice, body: { score: 85 } });
    assert.equal(put.body.rating, 85);
    await r.app.lists.idle();
    assert.equal(sites.al.list[0].score, 85);
    assert.equal(sites.mal.list[0].score, 9); // MyAnimeList: whole points out of 10
    assert.equal((await r.call('GET', '/api/series/3', { token: alice })).body.my_rating, 85);
    // No ping-pong: MyAnimeList's 90 is not taken back as a change
    const before = sites.mal.saves.length + sites.al.saves.length;
    await r.call('POST', '/api/lists/mal/sync', { token: alice });
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    assert.equal(sites.mal.saves.length + sites.al.saves.length, before);
    assert.equal((await r.call('GET', '/api/series/3/lists', { token: alice })).body.rating, 85);
    // Clearing it clears it there
    await r.call('PUT', '/api/series/3/rating', { token: alice, body: { score: null } });
    await r.app.lists.idle();
    assert.equal(sites.al.list[0].score, 0);
    assert.equal((await r.call('PUT', '/api/series/3/rating', { token: alice, body: { score: 101 } })).status, 400);
  });

  test('a score changed on AniList comes here, then goes on to MyAnimeList', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 0, score: 70 }];
    sites.mal.list = [{ id: 3003, status: 'reading', num_chapters_read: 0, score: 0 }];
    await link('anilist');
    assert.equal((await r.call('GET', '/api/series/3', { token: alice })).body.my_rating, 70);
    await link('mal'); // first sight: MyAnimeList has none, ours goes there
    assert.equal(sites.mal.list[0].score, 7);
    sites.al.list[0].score = 40;
    await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    assert.equal((await r.call('GET', '/api/series/3', { token: alice })).body.my_rating, 40);
    await r.call('POST', '/api/lists/mal/sync', { token: alice });
    assert.equal(sites.mal.list[0].score, 4);
  });
});

describe('one series', () => {
  test('what each list says, picking an entry by hand, and "not on this site"', async () => {
    await link('anilist');
    let t = (await r.call('GET', '/api/series/2/lists', { token: alice })).body;
    const al = t.lists.find((x: any) => x.service === 'anilist');
    assert.equal(al.linked, true);
    assert.equal(al.remote_id, null); // ManhuaScraper only knows Paged Saga's MyAnimeList id
    const found = (await r.call('GET', '/api/lists/anilist/search?q=paged', { token: alice })).body;
    assert.deepEqual(
      found.map((x: any) => x.remote_id),
      [1002],
    );
    t = (await r.call('PUT', '/api/series/2/lists/anilist', { token: alice, body: { remote_id: 1002 } })).body;
    await r.app.lists.idle();
    assert.equal(t.lists.find((x: any) => x.service === 'anilist').remote_id, 1002);
    assert.equal(t.lists.find((x: any) => x.service === 'anilist').matched_by, 'manual');
    // Tower of Tests: ManhuaScraper says AniList 1003, the reader says it isn't on AniList
    t = (await r.call('PUT', '/api/series/3/lists/anilist', { token: alice, body: { remote_id: null } })).body;
    assert.equal(t.lists.find((x: any) => x.service === 'anilist').matched_by, 'none');
    await r.call('PUT', '/api/shelf/3', { token: alice });
    await r.app.lists.idle();
    assert.ok(!sites.al.list.some((e) => e.mediaId === 1003));
  });

  test('an AniList sign-in that ended says so', async () => {
    await link('anilist');
    sites.al.token = 'new-token';
    const s = await r.call('POST', '/api/lists/anilist/sync', { token: alice });
    assert.equal(s.status, 409);
    assert.match(s.body.detail, /sign-in has ended/);
    assert.match((await lists()).find((x) => x.service === 'anilist').last_error, /Link it again/);
  });

  test('MyAnimeList tokens are refreshed when refused', async () => {
    await link('mal');
    sites.mal.token = 'mal-token-2'; // the old one stops working; the refresh token gives the new one
    const s = await r.call('POST', '/api/lists/mal/sync', { token: alice });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const row = r.app.db.prepare("SELECT access_token FROM trackers WHERE service = 'mal'").get() as { access_token: string };
    assert.equal(row.access_token, 'mal-token-2');
  });

  test('removing an account removes its links and ratings', async () => {
    await link('anilist');
    await r.call('PUT', '/api/series/3/rating', { token: alice, body: { score: 50 } });
    await r.app.lists.idle();
    const users = (await r.call('GET', '/api/users', { token: admin })).body as { id: number; username: string }[];
    await r.call('DELETE', `/api/users/${users.find((u) => u.username === 'alice')!.id}`, { token: admin });
    for (const t of ['trackers', 'tracker_entries', 'ratings']) {
      assert.equal((r.app.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n, 0, t);
    }
  });
});

describe('18+ series', () => {
  beforeEach(async () => {
    await r.call('PUT', '/api/settings', { token: admin, body: { show_adult_default: true } });
    await r.call('PUT', '/api/me', { token: admin, body: { reset_show_adult: true } }); // a new account hides 18+ (1.47.0)
  });
  test('switched off: 18+ entries are not brought over and nothing syncs for them; switched on, they catch up', async () => {
    sites.al.list = [
      { mediaId: 1001, status: 'CURRENT', progress: 1, score: 90 }, // Night Garden: 18+ in ManhuaScraper
      { mediaId: 1666, status: 'CURRENT', progress: 3, score: 0 }, // 18+ on AniList, not on the server
      { mediaId: 1003, status: 'CURRENT', progress: 0, score: 0 },
    ];
    const start = await r.call('POST', '/api/lists/anilist/link', { token: admin, body: {} }); // the admin may see 18+
    const state = new URL(start.body.url).searchParams.get('state')!;
    // switch 18+ off before the first sync runs
    const linked = fetch(`${r.url}/api/lists/anilist/callback?code=al-code&state=${state}`, { headers: jar(start) });
    await (await linked).text();
    await r.app.lists.idle();
    await r.call('PUT', '/api/lists/anilist', { token: admin, body: { sync_adult: false } });
    await r.call('DELETE', '/api/shelf/1', { token: admin });
    await r.call('POST', '/api/progress', { token: admin, body: { chapter_ids: [10], read: false } });
    await r.call('PUT', '/api/series/1/rating', { token: admin, body: { score: null } });
    r.app.db.prepare('DELETE FROM tracker_entries').run();
    const s = await r.call('POST', '/api/lists/anilist/sync', { token: admin });
    assert.equal(s.body.sync_adult, false);
    assert.equal(s.body.summary.skipped_adult, 2);
    let mine = (await r.call('GET', '/api/library?scope=mine&all=true', { token: admin })).body as { id: number }[];
    assert.deepEqual(
      mine.map((x) => x.id),
      [3],
    );
    assert.equal((await r.call('GET', '/api/series/1', { token: admin })).body.my_rating, null);
    assert.equal(s.body.unmatched, 0); // Spicy Elsewhere isn't listed as missing either
    assert.deepEqual(
      (await r.call('GET', '/api/lists/anilist/entries', { token: admin })).body.map((e: any) => e.remote_id),
      [1003],
    );
    // Reading or rating it here doesn't reach AniList
    await r.call('PUT', '/api/progress/10', { token: admin, body: { page: 1, pages: 2 } });
    await r.call('PUT', '/api/series/1/rating', { token: admin, body: { score: 40 } });
    await r.call('PUT', '/api/shelf/1', { token: admin });
    await r.app.lists.idle();
    assert.ok(!sites.al.saves.some((x) => x.mediaId === 1001));
    const t = (await r.call('GET', '/api/series/1/lists', { token: admin })).body;
    assert.equal(t.lists.find((x: any) => x.service === 'anilist').adult_off, true);
    // On again: treated as first seen; ours wins for the rating set here, progress catches up
    await r.call('PUT', '/api/lists/anilist', { token: admin, body: { sync_adult: true } });
    const again = await r.call('POST', '/api/lists/anilist/sync', { token: admin });
    assert.equal(again.body.summary.skipped_adult, 0);
    assert.equal(sites.al.list.find((e) => e.mediaId === 1001)!.score, 40);
    assert.equal(again.body.unmatched, 1);
  });

  test("MyAnimeList's 18+ flag counts too", async () => {
    sites.mal.list = [{ id: 1111, status: 'reading', num_chapters_read: 0, score: 0 }];
    await r.call('PUT', '/api/series/1/adult', { token: admin, body: { adult: false } }); // only MyAnimeList says it is 18+
    await link('mal', admin);
    await r.call('PUT', '/api/lists/mal', { token: admin, body: { sync_adult: false } });
    r.app.db.prepare('DELETE FROM tracker_entries').run();
    await r.call('DELETE', '/api/shelf/1', { token: admin });
    const s = await r.call('POST', '/api/lists/mal/sync', { token: admin });
    assert.equal(s.body.summary.skipped_adult, 1);
    assert.equal((await r.call('GET', '/api/library?scope=mine&all=true', { token: admin })).body.length, 0);
  });
});

describe('several accounts of one site', () => {
  test('a second AniList account is a link of its own, with its own list and choices', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 0, score: 0 }];
    const alt = otherAl('alice_alt', [{ mediaId: 1004, status: 'PLANNING', progress: 0, score: 0 }]);
    await link('anilist');
    const second = await linkAs('anilist', alt.code);
    assert.match(second.text, /Signed in as alice_alt/);
    // Apps from before 1.19.0 keep seeing one row per site: the first account
    const old = await lists();
    assert.deepEqual(
      old.map((x) => [x.service, x.account, x.accounts]),
      [
        ['anilist', 'alice_al', 2],
        ['mal', null, 0],
      ],
    );
    const all = await accounts();
    assert.deepEqual(
      all.map((x) => [x.service, x.account, x.linked]),
      [
        ['anilist', 'alice_al', true],
        ['anilist', 'alice_alt', true],
        ['mal', null, false],
      ],
    );
    const [one, two] = all;
    assert.ok(one.id && two.id && one.id !== two.id);
    // Both lists came into the one library
    const mine = (await r.call('GET', '/api/library?scope=mine&all=true', { token: alice })).body as { id: number }[];
    assert.deepEqual(mine.map((s) => s.id).sort(), [3, 4]);
    assert.deepEqual([one.entries, two.entries], [1, 2]); // the second one got Tower of Tests from the library too
    assert.ok(alt.list.some((e) => e.mediaId === 1003));
    // Choices are per account
    const put = await r.call('PUT', `/api/lists/${two.id}`, { token: alice, body: { sync_progress: false } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual([put.body.id, put.body.account, put.body.sync_progress], [two.id, 'alice_alt', false]);
    assert.equal((await accounts())[0].sync_progress, true);
    await r.call('PUT', '/api/progress/30', { token: alice, body: { page: 3, pages: 4 } });
    await r.app.lists.idle();
    assert.equal(sites.al.list.find((e) => e.mediaId === 1003)!.progress, 1);
    assert.equal(alt.list.find((e) => e.mediaId === 1003)!.progress, 0);
    // One account's list, by its id
    const held = (await r.call('GET', `/api/lists/${two.id}/entries`, { token: alice })).body;
    assert.deepEqual(held.map((e: any) => e.remote_id).sort(), [1003, 1004]);
    const synced = await r.call('POST', `/api/lists/${two.id}/sync`, { token: alice });
    assert.deepEqual([synced.status, synced.body.account], [200, 'alice_alt']);
    // Somebody else's link is not theirs to touch
    assert.equal((await r.call('PUT', `/api/lists/${two.id}`, { token: admin, body: { sync_ratings: false } })).status, 404);
    assert.equal((await r.call('POST', `/api/lists/${two.id}/sync`, { token: admin })).status, 404);
    // Unlinking one leaves the other as it was
    const gone = await r.call('DELETE', `/api/lists/${two.id}`, { token: alice });
    assert.deepEqual([gone.body.account, gone.body.accounts], ['alice_al', 1]);
    assert.deepEqual(
      (await accounts()).map((x) => x.account),
      ['alice_al', null],
    );
    assert.equal((r.app.db.prepare('SELECT COUNT(*) AS n FROM tracker_entries WHERE tracker_id = ?').get(one.id) as { n: number }).n, 1);
    assert.equal((r.app.db.prepare('SELECT COUNT(*) AS n FROM tracker_entries WHERE tracker_id = ?').get(two.id) as { n: number }).n, 0);
  });

  test('signing in as an account that is linked already renews it and says so', async () => {
    await link('anilist');
    await r.call('PUT', '/api/lists/anilist', { token: alice, body: { sync_ratings: false } });
    sites.al.token = 'al-token-renewed';
    const again = await linkAs('anilist', 'al-code', alice, 'adult');
    assert.match(again.text, /alice_al was linked already/);
    assert.match(again.text, /sign out on AniList/);
    const all = await accounts();
    assert.deepEqual(
      all.map((x) => [x.account, x.content, x.sync_ratings]),
      [
        ['alice_al', 'all', false], // its choices stay; "18+ only" was for a new account
        [null, 'all', true],
      ],
    );
    const rows = r.app.db.prepare('SELECT access_token FROM trackers').all() as { access_token: string }[];
    assert.deepEqual(
      rows.map((x) => x.access_token),
      ['al-token-renewed'],
    );
    // In the browser the way back says so too
    const web = await linkAs('anilist', 'al-code', alice, undefined, true);
    assert.equal(web.back.headers.get('location'), '/settings/lists?list=anilist&linked=1&account=alice_al&again=1');
  });

  test('a second MyAnimeList account, pasted in: the answer is that account', async () => {
    await r.call('PUT', '/api/settings', { token: admin, body: { mal_redirect_url: 'https://example.com/back' } });
    sites.mal.others.push({ code: 'code-mal-2', token: 'mal-token-2nd', id: 56, name: 'alice_mal2', list: [], saves: [] });
    const first = await r.call('POST', '/api/lists/mal/link', { token: alice, body: {} });
    sites.mal.verifier = new URL(first.body.url).searchParams.get('code_challenge');
    const one = await r.call('POST', '/api/lists/mal/finish', { token: alice, body: { input: 'mal-code' } });
    assert.deepEqual([one.status, one.body.account, one.body.again], [200, 'alice_mal', false]);
    await r.app.lists.idle();
    const start = await r.call('POST', `/api/lists/${one.body.id}/link`, { token: alice, body: { content: 'adult' } }); // by the first one's id works too
    sites.mal.verifier = new URL(start.body.url).searchParams.get('code_challenge');
    const two = await r.call('POST', '/api/lists/mal/finish', { token: alice, body: { input: 'code-mal-2' } });
    assert.deepEqual([two.status, two.body.account, two.body.again, two.body.content, two.body.accounts], [200, 'alice_mal2', false, 'adult', 2]);
    await r.app.lists.idle();
    assert.equal((await r.call('POST', '/api/lists/mal/link', { token: alice, body: { content: 'everything' } })).status, 400);
  });

  test('an entry picked by hand for one account counts for the other account of that site', async () => {
    const alt = otherAl('alice_alt');
    await link('anilist');
    await linkAs('anilist', alt.code);
    const [one, two] = await accounts();
    // Paged Saga: the library only knows its MyAnimeList id; the reader picks it on the first account
    let t = (await r.call('PUT', `/api/series/2/lists/${one.id}?accounts=1`, { token: alice, body: { remote_id: 1002 } })).body;
    await r.app.lists.idle();
    assert.deepEqual(
      t.lists.map((x: any) => [x.id, x.account, x.remote_id]),
      [
        [one.id, 'alice_al', 1002],
        [two.id, 'alice_alt', 1002],
        [null, null, 2002],
      ],
    );
    assert.ok(sites.al.list.some((e) => e.mediaId === 1002));
    assert.ok(alt.list.some((e) => e.mediaId === 1002)); // sent to the other account as well
    await r.call('POST', `/api/lists/${two.id}/sync`, { token: alice });
    t = (await r.call('GET', '/api/series/2/lists?accounts=1', { token: alice })).body;
    assert.deepEqual([t.lists[1].on_list, t.lists[1].matched_by], [true, 'sibling']);
    // Without ?accounts=1: one row per site, as before
    t = (await r.call('GET', '/api/series/2/lists', { token: alice })).body;
    assert.deepEqual(
      t.lists.map((x: any) => x.service),
      ['anilist', 'mal'],
    );
  });
});

describe('an account for 18+ series only', () => {
  beforeEach(async () => {
    await r.call('PUT', '/api/settings', { token: admin, body: { show_adult_default: true } });
    await r.call('PUT', '/api/me', { token: admin, body: { reset_show_adult: true } }); // a new account hides 18+ (1.47.0)
  });

  test('one account without 18+, one with only 18+: each series syncs with the account it belongs on', async () => {
    sites.al.list = [{ mediaId: 1003, status: 'CURRENT', progress: 0, score: 0 }];
    const spicy = otherAl('owner_spicy', [
      { mediaId: 1001, status: 'CURRENT', progress: 0, score: 90 }, // Night Garden: 18+ in the library
      { mediaId: 1666, status: 'CURRENT', progress: 3, score: 0 }, // 18+ on AniList, not on the server
      { mediaId: 1004, status: 'PLANNING', progress: 0, score: 0 }, // Waiting: not 18+
    ]);
    // What each account is for is said when linking, so the first sync already keeps to it
    await linkAs('anilist', 'al-code', admin, 'safe');
    await linkAs('anilist', spicy.code, admin, 'adult');
    const [main, adult] = await accounts(admin);
    assert.deepEqual([main.content, main.sync_adult, adult.content, adult.sync_adult], ['safe', false, 'adult', true]);
    const mine = (await r.call('GET', '/api/library?scope=mine&all=true', { token: admin })).body as { id: number }[];
    assert.deepEqual(mine.map((s) => s.id).sort(), [1, 3]); // Waiting stays out: the 18+ account's other series are left alone
    assert.equal(adult.last_summary.skipped_other, 1);
    assert.equal(adult.last_summary.skipped_adult, 0);
    assert.deepEqual([adult.entries, adult.unmatched], [2, 1]); // Waiting isn't counted; Spicy Elsewhere is missing here
    assert.equal((await r.call('GET', '/api/series/1', { token: admin })).body.my_rating, 90);
    // Nothing of the library went onto the wrong account
    assert.ok(!spicy.saves.some((x) => x.mediaId === 1003));
    assert.ok(!sites.al.saves.some((x) => x.mediaId === 1001));
    // Reading: each series moves on its own account only
    await r.call('PUT', '/api/progress/10', { token: admin, body: { page: 1, pages: 2 } });
    await r.call('PUT', '/api/progress/30', { token: admin, body: { page: 3, pages: 4 } });
    await r.app.lists.idle();
    assert.equal(spicy.list.find((e) => e.mediaId === 1001)!.progress, 1);
    assert.equal(sites.al.list.find((e) => e.mediaId === 1003)!.progress, 1);
    assert.ok(!spicy.list.some((e) => e.mediaId === 1003));
    assert.ok(!sites.al.list.some((e) => e.mediaId === 1001));
    // A series page says which account it syncs with
    const night = (await r.call('GET', '/api/series/1/lists?accounts=1', { token: admin })).body.lists;
    assert.deepEqual(
      night.slice(0, 2).map((x: any) => [x.account, x.left_out, x.on_list]),
      [
        ['alice_al', 'adult', false],
        ['owner_spicy', null, true],
      ],
    );
    const tower = (await r.call('GET', '/api/series/3/lists?accounts=1', { token: admin })).body.lists;
    assert.deepEqual(
      tower.slice(0, 2).map((x: any) => [x.account, x.left_out, x.adult_off, x.on_list]),
      [
        ['alice_al', null, false, true],
        ['owner_spicy', 'other', true, false],
      ],
    );
    // A series added to the library goes on the account it belongs on
    await r.call('PUT', '/api/shelf/4', { token: admin });
    await r.app.lists.idle();
    assert.ok(sites.al.list.some((e) => e.mediaId === 1004));
    assert.ok(!spicy.saves.some((x) => x.mediaId === 1004));
    // Everything after all: what was left out counts as first seen
    const put = await r.call('PUT', `/api/lists/${adult.id}`, { token: admin, body: { content: 'all' } });
    assert.deepEqual([put.body.content, put.body.sync_adult], ['all', true]);
    const s = await r.call('POST', `/api/lists/${adult.id}/sync`, { token: admin });
    assert.equal(s.body.summary.skipped_other, 0);
    assert.equal(s.body.entries, 4); // Tower of Tests was put on it too
    assert.ok(spicy.list.some((e) => e.mediaId === 1003));
  });

  test('the switch of older apps still means with or without 18+, and leaves "18+ only" alone when it says the same', async () => {
    await link('anilist', admin);
    const [one] = await accounts(admin);
    let put = await r.call('PUT', '/api/lists/anilist', { token: admin, body: { sync_adult: false } });
    assert.equal(put.body.content, 'safe');
    put = await r.call('PUT', '/api/lists/anilist', { token: admin, body: { sync_adult: true } });
    assert.equal(put.body.content, 'all');
    put = await r.call('PUT', `/api/lists/${one.id}`, { token: admin, body: { content: 'adult' } });
    assert.deepEqual([put.body.content, put.body.sync_adult], ['adult', true]);
    put = await r.call('PUT', '/api/lists/anilist', { token: admin, body: { sync_adult: true, sync_ratings: false } }); // an older app saving another switch
    assert.deepEqual([put.body.content, put.body.sync_ratings], ['adult', false]);
    assert.equal((await r.call('PUT', `/api/lists/${one.id}`, { token: admin, body: { content: 'none' } })).status, 400);
  });

  test('on an 18+ only account, a series only the site calls 18+ still counts as 18+', async () => {
    await r.call('PUT', '/api/series/1/adult', { token: admin, body: { adult: false } }); // the library doesn't know
    sites.mal.list = [{ id: 1111, status: 'reading', num_chapters_read: 1, score: 0 }];
    const start = await r.call('POST', '/api/lists/mal/link', { token: admin, body: { content: 'adult' } });
    const url = new URL(start.body.url);
    sites.mal.verifier = url.searchParams.get('code_challenge');
    await (await fetch(`${r.url}/api/lists/mal/callback?code=mal-code&state=${url.searchParams.get('state')}`, { headers: jar(start) })).text();
    await r.app.lists.idle();
    const [, mal] = await accounts(admin);
    assert.deepEqual([mal.content, mal.entries, mal.last_summary.added, mal.last_summary.read_here], ['adult', 1, 1, 1]);
  });
});

describe('upgrading from before 1.19.0', () => {
  test('links and what their lists held are kept, each under its own id', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'mr-lists-')), 'reader.db');
    const old = openDb(path, 11);
    old
      .prepare(
        "INSERT INTO users (id, username, role, created_at) VALUES (1, 'owner', 'admin', '2026-12-01T00:00:00Z'), (2, 'alice', 'reader', '2026-12-01T00:00:00Z')",
      )
      .run();
    old
      .prepare(
        `INSERT INTO trackers (user_id, service, remote_user_id, remote_name, access_token, refresh_token, import_statuses, sync_ratings, sync_adult, linked_at, last_sync_at)
         VALUES (1, 'mal', '55', 'owner_mal', 'tok-mal', 'ref-mal', 'reading', 0, 1, '2026-12-06T22:56:00Z', '2026-12-09T10:00:00Z'),
                (1, 'anilist', '77', 'owner_al', 'tok-al', NULL, 'reading,planning', 1, 0, '2026-12-06T22:55:00Z', NULL),
                (2, 'anilist', '78', 'alice_al', 'tok-alice', NULL, 'reading', 1, 1, '2026-12-07T08:00:00Z', NULL)`,
      )
      .run();
    old
      .prepare(
        `INSERT INTO tracker_entries (user_id, service, remote_id, series_id, matched_by, title, status, progress, score, local_score, imported, synced_at, adult)
         VALUES (1, 'anilist', 1003, 3, 'id', 'Tower of Tests', 'reading', 2, 80, 80, 1, '2026-12-09T10:00:00Z', 0),
                (1, 'anilist', -2, NULL, 'manual', '', NULL, 0, NULL, NULL, 0, '2026-12-09T10:00:00Z', 0),
                (1, 'mal', 3003, 3, 'title', 'Tower of Tests', 'reading', 2, 80, 80, 1, '2026-12-09T10:00:00Z', 0),
                (2, 'anilist', 1003, 3, 'id', 'Tower of Tests', 'planning', 0, NULL, NULL, 1, '2026-12-09T10:00:00Z', 0)`,
      )
      .run();
    old.close();
    const db = openDb(path);
    const links = db
      .prepare(
        'SELECT id, user_id, service, remote_name, access_token, refresh_token, import_statuses, sync_ratings, sync_adult, only_adult, last_sync_at FROM trackers ORDER BY id',
      )
      .all();
    assert.deepEqual(
      links.map((l: any) => ({ ...l })),
      [
        {
          id: 1,
          user_id: 1,
          service: 'anilist',
          remote_name: 'owner_al',
          access_token: 'tok-al',
          refresh_token: null,
          import_statuses: 'reading,planning',
          sync_ratings: 1,
          sync_adult: 0,
          only_adult: 0,
          last_sync_at: null,
        },
        {
          id: 2,
          user_id: 1,
          service: 'mal',
          remote_name: 'owner_mal',
          access_token: 'tok-mal',
          refresh_token: 'ref-mal',
          import_statuses: 'reading',
          sync_ratings: 0,
          sync_adult: 1,
          only_adult: 0,
          last_sync_at: '2026-12-09T10:00:00Z',
        },
        {
          id: 3,
          user_id: 2,
          service: 'anilist',
          remote_name: 'alice_al',
          access_token: 'tok-alice',
          refresh_token: null,
          import_statuses: 'reading',
          sync_ratings: 1,
          sync_adult: 1,
          only_adult: 0,
          last_sync_at: null,
        },
      ],
    );
    const held = db
      .prepare('SELECT tracker_id, user_id, remote_id, series_id, matched_by, status, progress, score FROM tracker_entries ORDER BY tracker_id, remote_id')
      .all();
    assert.deepEqual(
      held.map((e: any) => Object.values(e)),
      [
        [1, 1, -2, null, 'manual', null, 0, null],
        [1, 1, 1003, 3, 'id', 'reading', 2, 80],
        [2, 1, 3003, 3, 'title', 'reading', 2, 80],
        [3, 2, 1003, 3, 'id', 'planning', 0, null],
      ],
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE '%_old'").get()!.n, 0);
    // Removing a reader still takes their links and entries along
    db.prepare('DELETE FROM users WHERE id = 2').run();
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM tracker_entries WHERE tracker_id = 3').get() as { n: number }).n, 0);
    db.close();
  });
});

test('titles are compared without case, accents or punctuation', () => {
  assert.equal(normalizeTitle('Solo Leveling: Ragnarök!'), normalizeTitle('solo leveling ragnarok'));
  assert.notEqual(normalizeTitle('Tower of God'), normalizeTitle('Tower of Gods'));
});

describe('a sign-in comes back to another browser (1.34.0)', () => {
  test('nothing is linked until the reader confirms whose account it goes to', async () => {
    const start = await r.call('POST', '/api/lists/anilist/link', { token: alice, body: {} });
    assert.match(start.headers.get('set-cookie') ?? '', /^mr_link_anilist=[\w-]+; Path=\/api\/lists; Max-Age=900; HttpOnly; SameSite=Lax/);
    assert.equal(start.body.bind, undefined);
    const state = new URL(start.body.url).searchParams.get('state')!;
    // no cookie (another browser), or somebody else's: a page that asks, naming the ManhuaReader account
    const back = await fetch(`${r.url}/api/lists/anilist/callback?code=al-code&state=${state}`, { headers: { Cookie: 'mr_link_anilist=not-it' } });
    assert.equal(back.status, 200);
    const page = await back.text();
    assert.match(page, /ManhuaReader account alice/);
    assert.equal((await lists()).find((x) => x.service === 'anilist').linked, false);
    // the same state again is refused while it waits
    assert.equal((await fetch(`${r.url}/api/lists/anilist/callback?code=al-code&state=${state}`)).status, 400);
    const nonce = /name="nonce" value="([^"]+)"/.exec(page)![1];
    const confirm = (n: string) =>
      fetch(`${r.url}/api/lists/anilist/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `state=${state}&nonce=${n}` });
    assert.equal((await confirm('wrong-nonce-wrong-nonce1')).status, 400);
    const ok = await confirm(nonce);
    assert.equal(ok.status, 200);
    await ok.text();
    await r.app.lists.idle();
    assert.equal((await lists()).find((x) => x.service === 'anilist').linked, true);
    assert.equal((await confirm(nonce)).status, 400); // once
  });
});
