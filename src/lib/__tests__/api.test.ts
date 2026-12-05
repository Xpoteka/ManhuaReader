import { ApiError, Client, compareVersions, normalizeServer, supportsAccounts } from '../api';

describe('normalizeServer', () => {
  it.each([
    ['10.10.10.47:8787', 'http://10.10.10.47:8787'],
    ['  http://nas:8787/  ', 'http://nas:8787'],
    ['https://manga.example.com/scraper/', 'https://manga.example.com/scraper'],
    ['http://nas:8787/api/reader/library', 'http://nas:8787'],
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
  it('sends the token as a bearer header and in image URLs', async () => {
    const { impl, calls } = fakeFetch({ 'GET /api/reader/library?scope=server': { body: [] } });
    const c = new Client('http://nas', 'tok en', impl);
    await c.library();
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer tok en');
    expect(c.imageUrl('/api/reader/chapters/1/pages/0?v=1')).toBe('http://nas/api/reader/chapters/1/pages/0?v=1&token=tok%20en');
    expect(c.imageUrl('/x')).toBe('http://nas/x?token=tok%20en');
    expect(new Client('http://nas', null).imageUrl('/x')).toBe('http://nas/x');
    expect(c.url('file:///local/p0')).toBe('file:///local/p0');
  });

  it('asks for the own library or the server library, and adds or removes series', async () => {
    const { impl, calls } = fakeFetch({
      'GET /api/reader/library?scope=mine': { body: [] },
      'GET /api/reader/library?scope=server&all=true': { body: [] },
      'GET /api/reader/updates?limit=10&scope=mine': { body: [] },
      'PUT /api/reader/shelf/4': { body: { series_id: 4, in_library: true, added_at: 'x' } },
      'DELETE /api/reader/shelf/4': { body: { series_id: 4, in_library: false, added_at: null } },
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
      'GET /api/reader/me': { status: 401, body: { detail: 'Log in first' } },
      'GET /api/reader/series/9': { status: 404, body: {} },
      'POST /api/reader/login': { status: 409, body: { detail: { message: 'Create a login' } } },
    });
    const c = new Client('http://nas', null, impl);
    await expect(c.me()).rejects.toMatchObject({ status: 401, message: 'Log in first' });
    await expect(c.series(9)).rejects.toMatchObject({ status: 404, message: 'Not found' });
    await expect(c.login('a', 'b')).rejects.toMatchObject({ message: 'Create a login' });
    await expect(c.library()).rejects.toMatchObject({ status: 0, message: expect.stringContaining("Can't reach") });
  });

  it('explains servers that are too old or not ManhuaScraper', async () => {
    const old = new Client('http://nas', null, fakeFetch({ 'GET /api/reader/server': { status: 404, body: { detail: 'Not Found' } } }).impl);
    await expect(old.serverInfo()).rejects.toThrow('too old');
    const other = new Client('http://nas', null, fakeFetch({ 'GET /api/reader/server': { body: { app: 'Komga' } } }).impl);
    await expect(other.serverInfo()).rejects.toBeInstanceOf(ApiError);
  });

  it("changes the user's own settings (ManhuaScraper 2.3.0)", async () => {
    const me = { username: 'alice', version: '2.3.0', via: 'token', show_adult: true, allow_adult: true, show_adult_choice: true };
    const { impl, calls } = fakeFetch({ 'PUT /api/reader/me': { body: { ...me, token: 'new' } } });
    const c = new Client('http://nas', 'old', impl);
    const res = await c.updateMe({ password: 'new password', current_password: 'old password' });
    expect(res.token).toBe('new');
    expect(calls[0].init?.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ password: 'new password', current_password: 'old password' });
    expect(supportsAccounts(me)).toBe(true);
    expect(supportsAccounts({ username: 'x', version: '2.1.0', via: 'token', show_adult: true })).toBe(false);
    expect(supportsAccounts(null)).toBe(false);
  });

  it('saves progress and marks chapters', async () => {
    const { impl, calls } = fakeFetch({
      'PUT /api/reader/progress/5': { body: { page: 2, pages: 10, completed: false } },
      'POST /api/reader/progress': { body: { changed: 3 } },
    });
    const c = new Client('http://nas', 't', impl);
    await c.saveProgress(5, 2, 10);
    expect(JSON.parse(calls[0].init!.body as string)).toEqual({ page: 2, pages: 10, completed: null });
    expect(await c.mark({ series_id: 1, up_to: 3, read: true })).toEqual({ changed: 3 });
  });
});
