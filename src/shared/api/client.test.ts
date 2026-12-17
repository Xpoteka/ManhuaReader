import { describe, expect, it, vi } from 'vitest';

import { ApiError, Client, compareVersions, normalizeServer } from './client';
import { mutationsSettled } from './cache';

describe('normalizeServer', () => {
  it.each([
    ['10.10.10.47:8787', 'http://10.10.10.47:8787'],
    ['  http://nas:8787/  ', 'http://nas:8787'],
    ['https://manga.example.com/scraper/', 'https://manga.example.com/scraper'],
    ['http://nas:8787/api/library', 'http://nas:8787'],
    ['HTTP://Nas:8787', 'http://nas:8787'],
  ])('%s -> %s', (input, out) => expect(normalizeServer(input)).toBe(out));

  it('refuses empty and odd input', () => {
    expect(() => normalizeServer(' ')).toThrow('Enter the address');
    expect(() => normalizeServer('ftp://nas')).toThrow('http');
    expect(() => normalizeServer('http://')).toThrow('not a web address');
  });
});

describe('compareVersions', () => {
  it('compares numerically', () => {
    expect(compareVersions('2.10.0', '2.9.1')).toBe(1);
    expect(compareVersions('2.1.0', '2.1')).toBe(0);
    expect(compareVersions('1.9.9', '2.0.0')).toBe(-1);
  });
});

function fakeFetch(answers: Record<string, { status?: number; body?: unknown }>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const key = `${init?.method ?? 'GET'} ${url.replace('http://nas', '')}`;
    const a = answers[key];
    if (!a) throw new TypeError('Failed to fetch');
    const status = a.status ?? 200;
    return { ok: status < 400, status, json: async () => a.body } as Response;
  };
  return { impl, calls };
}

describe('Client', () => {
  it('keeps track of a change until it is answered, but not of loads (1.32.0)', async () => {
    let answer!: (r: Response) => void;
    const impl = (_url: string, init?: RequestInit) =>
      init?.method === 'PUT' ? new Promise<Response>((done) => (answer = done)) : Promise.resolve({ ok: true, status: 200, json: async () => [] } as Response);
    const c = new Client('http://nas', 't', impl);
    await c.library('server');
    expect(mutationsSettled(c)).toBeNull();
    const put = c.setMyStatus(1, 'dropped');
    const busy = mutationsSettled(c);
    expect(busy).not.toBeNull();
    answer({ ok: true, status: 200, json: async () => ({ series_id: 1, in_library: true, my_status: 'dropped' }) } as Response);
    await put;
    await busy;
    expect(mutationsSettled(c)).toBeNull();
  });

  it('sends the token as a bearer header and in image URLs', async () => {
    const { impl, calls } = fakeFetch({ 'GET /api/library?scope=server': { body: [] } });
    const c = new Client('http://nas', 'tok en', impl);
    await c.library();
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer tok en');
    expect(c.imageUrl('/api/chapters/1/pages/0?v=1')).toBe('http://nas/api/chapters/1/pages/0?v=1&token=tok%20en');
    expect(c.imageUrl('/x')).toBe('http://nas/x?token=tok%20en');
    expect(new Client('http://nas', null).imageUrl('/x')).toBe('http://nas/x');
    expect(c.url('file:///local/p0')).toBe('file:///local/p0');
  });

  it('asks for the own library or the server library, and adds or removes series', async () => {
    const { impl, calls } = fakeFetch({
      'GET /api/library?scope=mine': { body: [] },
      'GET /api/library?scope=server&all=true': { body: [] },
      'GET /api/updates?limit=10&scope=mine': { body: [] },
      'PUT /api/shelf/4': { body: { series_id: 4, in_library: true, added_at: 'x' } },
      'DELETE /api/shelf/4': { body: { series_id: 4, in_library: false, added_at: null } },
    });
    const c = new Client('http://nas', 't', impl);
    await c.library('mine');
    await c.library('server', true);
    await c.updates(10, 'mine');
    expect((await c.setInLibrary(4, true)).in_library).toBe(true);
    expect((await c.setInLibrary(4, false)).in_library).toBe(false);
    expect(calls.map((x) => x.init?.method)).toEqual(['GET', 'GET', 'GET', 'PUT', 'DELETE']);
  });

  it('turns errors into messages', async () => {
    const { impl } = fakeFetch({
      'GET /api/me': { status: 401, body: { detail: 'Log in first' } },
      'GET /api/series/9': { status: 404, body: {} },
      'POST /api/login': { status: 409, body: { detail: { message: 'Create a login' } } },
    });
    const c = new Client('http://nas', null, impl, undefined, { retryDelayMs: 0 });
    await expect(c.me()).rejects.toMatchObject({ status: 401, message: 'Log in first' });
    await expect(c.series(9)).rejects.toMatchObject({ status: 404, message: 'Not found' });
    await expect(c.login('a', 'b')).rejects.toMatchObject({ message: 'Create a login' });
    await expect(c.library()).rejects.toMatchObject({ status: 0, message: expect.stringContaining("Can't reach") });
  });

  it('explains an address that is not a ManhuaReader server (ManhuaScraper, Komga ...)', async () => {
    // ManhuaScraper 3 answers 401 on /api/server without its API key; 2.x answered 404
    const scraper = new Client('http://nas', null, fakeFetch({ 'GET /api/server': { status: 401, body: { detail: 'Log in first' } } }).impl);
    await expect(scraper.serverInfo()).rejects.toThrow('not a ManhuaReader server');
    const old = new Client('http://nas', null, fakeFetch({ 'GET /api/server': { status: 404, body: { detail: 'Not Found' } } }).impl);
    await expect(old.serverInfo()).rejects.toThrow('port 8788');
    const other = new Client('http://nas', null, fakeFetch({ 'GET /api/server': { body: { app: 'Komga' } } }).impl);
    await expect(other.serverInfo()).rejects.toBeInstanceOf(ApiError);
    const ok = new Client(
      'http://nas',
      null,
      fakeFetch({ 'GET /api/server': { body: { app: 'ManhuaReader', version: '0.5.0', setup_required: true, authenticated: false } } }).impl,
    );
    expect((await ok.serverInfo()).setup_required).toBe(true);
  });

  it('creates the first account and manages users and the ManhuaScraper connection', async () => {
    const { impl, calls } = fakeFetch({
      'POST /api/setup': { body: { token: 't', expires_at: 'x', version: '0.5.0', user: { id: 1, username: 'owner', role: 'admin' } } },
      'GET /api/users': { body: [] },
      'POST /api/users': { body: { id: 2 } },
      'PUT /api/users/2': { body: { id: 2 } },
      'POST /api/users/2/logout': { body: { ok: true } },
      'DELETE /api/users/2': { body: { ok: true } },
      'PUT /api/settings': { body: { scraper_url: 'http://nas:8787' } },
      'POST /api/settings/test': { body: { ok: true, app: 'ManhuaScraper', version: '4.0.0' } },
      'POST /api/admin/library/scan': { body: { counts: { series: 3 } } },
      'POST /api/requests': { body: { id: 1, status: 'pending' } },
    });
    const c = new Client('http://nas', 't', impl);
    expect(await c.setup('owner', 'owner-pass')).toMatchObject({ token: 't', username: 'owner', role: 'admin', user_id: 1 });
    await c.users();
    await c.addUser({ username: 'a', password: 'a-password', role: 'reader', allow_adult: false });
    await c.updateUser(2, { allow_adult: true });
    await c.signOutUser(2);
    await c.removeUser(2);
    await c.updateSettings({ scraper_url: 'nas:8787', scraper_api_key: 'k' });
    expect((await c.testScraper()).version).toBe('4.0.0');
    expect((await c.scanLibrary(true)).counts.series).toBe(3);
    expect((await c.requestSeries({ indexer_id: '60001', title: 'Lone' })).status).toBe('pending');
    expect(calls.map((x) => `${x.init?.method} ${x.url.replace('http://nas', '')}`)).toEqual([
      'POST /api/setup',
      'GET /api/users',
      'POST /api/users',
      'PUT /api/users/2',
      'POST /api/users/2/logout',
      'DELETE /api/users/2',
      'PUT /api/settings',
      'POST /api/settings/test',
      'POST /api/admin/library/scan',
      'POST /api/requests',
    ]);
  });

  it('searches every site for a series to ask for, and understands a server that only knows MangaUpdates', async () => {
    const row = {
      indexer: 'mangadex',
      indexer_id: 'a-1',
      title: 'Lone',
      alt_titles: [],
      year: null,
      type: null,
      cover: null,
      adult: false,
      url: '',
      series_id: null,
      request: null,
    };
    const answer = { results: [{ ...row, source: 'MangaDex', also: [] }], sources: [{ key: 'mangadex', name: 'MangaDex', ok: true, found: 1 }], own: false };
    const now = new Client('http://nas', 't', fakeFetch({ 'GET /api/discover?q=lone%20wolf&sources=all': { body: answer } }).impl);
    expect(await now.discover('lone wolf')).toEqual(answer);
    // before 1.18.0 the server answers with a list (MangaUpdates alone)
    const old = new Client('http://nas', 't', fakeFetch({ 'GET /api/discover?q=lone&sources=all': { body: [row] } }).impl);
    expect(await old.discover('lone')).toEqual({ results: [row], sources: [], own: false });
    // a series is asked for on the site it was found on; without one, on MangaUpdates as before
    const { impl, calls } = fakeFetch({ 'POST /api/requests': { body: { id: 1, status: 'pending' } } });
    const c = new Client('http://nas', 't', impl);
    await c.requestSeries({ indexer: 'mangadex', indexer_id: 'a-1', title: 'Lone' });
    await c.requestSeries({ indexer_id: '60001', title: 'Lone' });
    expect(calls.map((x) => JSON.parse(String(x.init?.body)).indexer)).toEqual(['mangadex', 'mangaupdates']);
  });

  it("changes the user's own settings", async () => {
    const me = { username: 'alice', version: '0.5.0', show_adult: true, allow_adult: true, show_adult_choice: true };
    const { impl, calls } = fakeFetch({ 'PUT /api/me': { body: { ...me, token: 'new' } } });
    const c = new Client('http://nas', 'old', impl);
    const res = await c.updateMe({ password: 'new password', current_password: 'old password' });
    expect(res.token).toBe('new');
    expect(calls[0].init?.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ password: 'new password', current_password: 'old password' });
  });

  it('saves progress and marks chapters', async () => {
    const { impl, calls } = fakeFetch({
      'PUT /api/progress/5': { body: { page: 2, pages: 10, completed: false } },
      'POST /api/progress': { body: { changed: 3 } },
    });
    const c = new Client('http://nas', 't', impl);
    await c.saveProgress(5, 2, 10);
    expect(JSON.parse(calls[0].init!.body as string)).toEqual({ page: 2, pages: 10, completed: null });
    await c.saveProgress(5, 2, 10, undefined, 0.5);
    expect(JSON.parse(calls[1].init!.body as string)).toEqual({ page: 2, pages: 10, completed: null, offset: 0.5 });
    expect(await c.mark({ series_id: 1, up_to: 3, read: true })).toEqual({ changed: 3 });
  });
});

describe('Client: slow, broken and odd answers', () => {
  const ok = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
  const fast = { retryDelayMs: 0 };

  it('gives up after its time limit with a clear error, not the caller’s abort', async () => {
    vi.useFakeTimers();
    try {
      let seen: AbortSignal | undefined;
      const impl = (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          seen = init?.signal ?? undefined;
          init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
      const c = new Client('http://nas', 't', impl, undefined, { timeoutMs: 1000, ...fast });
      const p = c.setMyStatus(1, 'reading');
      const check = expect(p).rejects.toMatchObject({ name: 'ApiError', status: 0, message: expect.stringContaining('too long'), body: { timeout: true } });
      await vi.advanceTimersByTimeAsync(1000);
      await check;
      expect(seen?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes the caller’s abort on as it is, and never tries again after it', async () => {
    const caller = new AbortController();
    let calls = 0;
    const impl = (_url: string, init?: RequestInit) => {
      calls++;
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    };
    const c = new Client('http://nas', 't', impl, undefined, fast);
    const p = c.request('/api/library', { signal: caller.signal });
    caller.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(1);
  });

  it('tries a load once more after a network error or a 502/503/504', async () => {
    for (const first of ['network', 502, 503, 504] as const) {
      let calls = 0;
      const impl = async () => {
        if (calls++ === 0) {
          if (first === 'network') throw new TypeError('Network request failed');
          return ok({ detail: 'bad gateway' }, first);
        }
        return ok([{ id: 1 }]);
      };
      const c = new Client('http://nas', 't', impl, undefined, fast);
      await expect(c.request('/api/library')).resolves.toEqual([{ id: 1 }]);
      expect(calls).toBe(2);
    }
  });

  it('tries only once more, and never for a change or another error', async () => {
    let calls = 0;
    const down = new Client('http://nas', 't', async () => (calls++, ok({}, 503)), undefined, fast);
    await expect(down.request('/api/library')).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(2);

    calls = 0;
    const put = new Client('http://nas', 't', async () => (calls++, ok({}, 503)), undefined, fast);
    await expect(put.setMyStatus(1, 'reading')).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(1);

    calls = 0;
    const missing = new Client('http://nas', 't', async () => (calls++, ok({}, 404)), undefined, fast);
    await expect(missing.request('/api/series/1')).rejects.toMatchObject({ status: 404 });
    expect(calls).toBe(1);
  });

  it('waits a little before it tries again', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const c = new Client('http://nas', 't', async () => (calls++ ? ok([]) : ok({}, 502)), undefined, { retryDelayMs: 500 });
      const p = c.request('/api/library');
      await vi.advanceTimersByTimeAsync(499);
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(p).resolves.toEqual([]);
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns a page that is not JSON (a Wi-Fi sign-in page) into a clear error', async () => {
    const html = {
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    } as unknown as Response;
    const c = new Client('http://nas', 't', async () => html, undefined, fast);
    await expect(c.request('/api/library')).rejects.toMatchObject({ name: 'ApiError', status: 200, message: expect.stringContaining('not an answer from ManhuaReader') });
  });
});
