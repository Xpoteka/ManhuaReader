/** Stand-ins for AniList (GraphQL + OAuth) and MyAnimeList (API v2 + OAuth), one server for both. */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { TrackerUrls } from '../trackers.ts';

export type AlMedia = { id: number; idMal: number | null; chapters: number | null; title: string; synonyms?: string[]; adult?: boolean };
export type AlEntry = { mediaId: number; status: string; progress: number; score: number };
export type MalManga = { id: number; title: string; num_chapters: number; en?: string; nsfw?: string };
export type MalEntry = { id: number; status: string; num_chapters_read: number; score: number };

export type FakeLists = {
  urls: TrackerUrls;
  calls: string[];
  /** AniList: everything it knows, and the viewer's list. */
  /** `redirect`: the redirect URL registered on the site (null: any is taken). */
  al: { media: AlMedia[]; list: AlEntry[]; token: string; saves: Record<string, unknown>[]; redirect: string | null };
  mal: {
    manga: MalManga[];
    list: MalEntry[];
    token: string;
    refresh: string;
    saves: Record<string, string>[];
    verifier: string | null;
    redirect: string | null;
  };
  close: () => Promise<void>;
};

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export async function fakeLists(): Promise<FakeLists> {
  const f = {
    calls: [] as string[],
    al: {
      media: [
        { id: 1003, idMal: 3003, chapters: 3, title: 'Tower of Tests' },
        { id: 1002, idMal: 2002, chapters: null, title: 'Paged Saga' },
        { id: 1099, idMal: null, chapters: 40, title: 'Not Downloaded Anywhere' },
        { id: 1004, idMal: null, chapters: null, title: 'Waiting', synonyms: ['Still Waiting'] },
        { id: 1001, idMal: 1111, chapters: 1, title: 'Night Garden' }, // 18+ in ManhuaScraper, not flagged on AniList
        { id: 1666, idMal: null, chapters: 10, title: 'Spicy Elsewhere', adult: true }, // 18+ on AniList, not on the server
      ] as AlMedia[],
      list: [] as AlEntry[],
      token: 'al-token',
      saves: [] as Record<string, unknown>[],
      redirect: null as string | null,
    },
    mal: {
      manga: [
        { id: 2002, title: 'Paged Saga', num_chapters: 2 },
        { id: 3003, title: 'Tower of Tests', num_chapters: 3 },
        { id: 1111, title: 'Night Garden', num_chapters: 1, nsfw: 'black' },
      ] as MalManga[],
      list: [] as MalEntry[],
      token: 'mal-token',
      refresh: 'mal-refresh',
      saves: [] as Record<string, string>[],
      verifier: null as string | null,
      redirect: null as string | null,
    },
  };
  const alMedia = (m: AlMedia) => ({
    id: m.id,
    idMal: m.idMal,
    chapters: m.chapters,
    format: 'MANHWA',
    isAdult: !!m.adult,
    startDate: { year: 2024 },
    synonyms: m.synonyms ?? [],
    title: { romaji: m.title, english: m.title, native: null },
    coverImage: { medium: `https://img/${m.id}.jpg` },
  });
  const alEntry = (id: number) => {
    const e = f.al.list.find((x) => x.mediaId === id);
    // the list entry's own id (AniList deletes by it): the series' id plus 100000 here
    return e ? { id: e.mediaId + 100000, status: e.status, progress: e.progress, score: e.score } : null;
  };
  const malNode = (m: MalManga) => ({
    id: m.id,
    title: m.title,
    num_chapters: m.num_chapters,
    nsfw: m.nsfw ?? 'white',
    alternative_titles: { en: m.en ?? '', synonyms: [] },
    main_picture: { medium: `https://mal/${m.id}.jpg` },
  });
  const malStatus = (id: number) => {
    const e = f.mal.list.find((x) => x.id === id);
    return e ? { status: e.status, num_chapters_read: e.num_chapters_read, score: e.score } : undefined;
  };

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const raw = await body(req);
    f.calls.push(`${req.method} ${url.pathname}`);
    const json = (status: number, b: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(b));
    };
    const auth = req.headers.authorization ?? '';
    // ---------------------------------------------------------------- AniList
    if (url.pathname === '/al/oauth/token') {
      const b = JSON.parse(raw);
      if (f.al.redirect && b.redirect_uri !== f.al.redirect) return json(400, { error: 'invalid_request', hint: 'Check the `redirect_uri` parameter' });
      if (b.client_secret !== 'al-secret') return json(401, { error: 'invalid_client', message: 'Client authentication failed' });
      if (b.code !== 'al-code') return json(400, { error: 'invalid_grant' });
      return json(200, { token_type: 'Bearer', expires_in: 31536000, access_token: f.al.token, refresh_token: 'unused' });
    }
    if (url.pathname === '/al/graphql') {
      if (auth !== `Bearer ${f.al.token}`) return json(400, { errors: [{ message: 'Invalid token', status: 401 }], data: null });
      const { query, variables } = JSON.parse(raw) as { query: string; variables: Record<string, any> };
      if (query.includes('Viewer')) return json(200, { data: { Viewer: { id: 77, name: 'alice_al' } } });
      if (query.includes('MediaListCollection')) {
        const entries = f.al.list.map((e) => ({
          status: e.status,
          progress: e.progress,
          score: e.score,
          media: alMedia(f.al.media.find((m) => m.id === e.mediaId)!),
        }));
        return json(200, { data: { MediaListCollection: { hasNextChunk: false, lists: [{ entries }] } } });
      }
      if (query.includes('SaveMediaListEntry')) {
        f.al.saves.push(variables);
        let e = f.al.list.find((x) => x.mediaId === variables.mediaId);
        if (!e) f.al.list.push((e = { mediaId: variables.mediaId, status: 'PLANNING', progress: 0, score: 0 }));
        if (variables.status) e.status = variables.status;
        if (variables.progress !== undefined) e.progress = variables.progress;
        if (variables.scoreRaw !== undefined) e.score = variables.scoreRaw;
        return json(200, { data: { SaveMediaListEntry: { status: e.status, progress: e.progress, score: e.score } } });
      }
      if (query.includes('DeleteMediaListEntry')) {
        f.al.saves.push({ deleted: variables.id });
        const before = f.al.list.length;
        f.al.list = f.al.list.filter((x) => x.mediaId + 100000 !== variables.id);
        return json(200, { data: { DeleteMediaListEntry: { deleted: f.al.list.length < before } } });
      }
      if (query.includes('Media(id')) {
        const m = f.al.media.find((x) => x.id === variables.id);
        return json(200, { data: { Media: m ? { ...alMedia(m), mediaListEntry: alEntry(m.id) } : null } });
      }
      if (query.includes('Page(')) {
        const q = String(variables.q).toLowerCase();
        const hits = f.al.media.filter((m) => m.title.toLowerCase().includes(q));
        return json(200, { data: { Page: { media: hits.map((m) => ({ ...alMedia(m), mediaListEntry: alEntry(m.id) })) } } });
      }
      return json(400, { errors: [{ message: 'unknown query' }] });
    }
    // ---------------------------------------------------------------- MyAnimeList
    if (url.pathname === '/mal/oauth/token') {
      const b = new URLSearchParams(raw);
      if (b.get('grant_type') === 'authorization_code') {
        if (f.mal.redirect && b.get('redirect_uri') !== f.mal.redirect) return json(401, { error: 'invalid_client', message: 'Client authentication failed' });
        if (b.get('code') !== 'mal-code' || b.get('code_verifier') !== f.mal.verifier) return json(400, { error: 'invalid_grant' });
      } else if (b.get('grant_type') === 'refresh_token') {
        if (b.get('refresh_token') !== f.mal.refresh) return json(400, { error: 'invalid_grant' });
      }
      return json(200, { token_type: 'Bearer', expires_in: 2678400, access_token: f.mal.token, refresh_token: f.mal.refresh });
    }
    if (url.pathname.startsWith('/mal/api/')) {
      if (auth !== `Bearer ${f.mal.token}`) return json(401, { error: 'invalid_token' });
      const p = url.pathname.slice('/mal/api'.length);
      let m: RegExpExecArray | null;
      if (p === '/users/@me') return json(200, { id: 55, name: 'alice_mal' });
      if (p === '/users/@me/mangalist') {
        return json(200, {
          data: f.mal.list.map((e) => ({ node: malNode(f.mal.manga.find((x) => x.id === e.id)!), list_status: malStatus(e.id) })),
          paging: {},
        });
      }
      if ((m = /^\/manga\/(\d+)\/my_list_status$/.exec(p)) && req.method === 'DELETE') {
        const id = Number(m[1]);
        f.mal.saves.push({ id: m[1], deleted: 'true' });
        if (!f.mal.list.some((x) => x.id === id)) return json(404, { error: 'not_found' });
        f.mal.list = f.mal.list.filter((x) => x.id !== id);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('[]');
      }
      if ((m = /^\/manga\/(\d+)\/my_list_status$/.exec(p)) && req.method === 'PATCH') {
        const form = Object.fromEntries(new URLSearchParams(raw));
        f.mal.saves.push({ id: m[1], ...form });
        const id = Number(m[1]);
        let e = f.mal.list.find((x) => x.id === id);
        if (!e) f.mal.list.push((e = { id, status: 'plan_to_read', num_chapters_read: 0, score: 0 }));
        if (form.status) e.status = form.status;
        if (form.num_chapters_read) e.num_chapters_read = Number(form.num_chapters_read);
        if (form.score) e.score = Number(form.score);
        return json(200, malStatus(id));
      }
      if ((m = /^\/manga\/(\d+)$/.exec(p))) {
        const x = f.mal.manga.find((y) => y.id === Number(m![1]));
        return x ? json(200, { ...malNode(x), my_list_status: malStatus(x.id) }) : json(404, { error: 'not_found' });
      }
      if (p === '/manga') {
        const q = (url.searchParams.get('q') ?? '').toLowerCase();
        return json(200, {
          data: f.mal.manga.filter((x) => x.title.toLowerCase().includes(q)).map((x) => ({ node: { ...malNode(x), my_list_status: malStatus(x.id) } })),
        });
      }
    }
    json(404, { error: 'not found' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const urls: TrackerUrls = { anilistAuth: `${base}/al/oauth`, anilistApi: `${base}/al/graphql`, malAuth: `${base}/mal/oauth`, malApi: `${base}/mal/api` };
  return Object.assign(f, {
    urls,
    close: () =>
      new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections();
      }),
  });
}
