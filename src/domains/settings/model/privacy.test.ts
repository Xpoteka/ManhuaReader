import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { PRIVACY_LEAD, PRIVACY_SECTIONS } from './privacy';

const doc = readFileSync(join(__dirname, '../../../../docs/privacy.md'), 'utf8');
// the page in the repository writes "Settings › Lists" the same way; typographic quotes kept as they are
const words = (s: string) => s.replace(/\s+/g, ' ').trim();

describe('the privacy policy', () => {
  it('has sections with a title and something to say, each once', () => {
    expect(PRIVACY_SECTIONS.length).toBeGreaterThan(0);
    expect(new Set(PRIVACY_SECTIONS.map((s) => s.key)).size).toBe(PRIVACY_SECTIONS.length);
    for (const s of PRIVACY_SECTIONS) {
      expect(s.title.trim()).not.toBe('');
      expect(s.points.length).toBeGreaterThan(0);
    }
  });

  it('names every site the server sends anything to', () => {
    const all = [PRIVACY_LEAD, ...PRIVACY_SECTIONS.flatMap((s) => s.points)].join(' ');
    for (const site of ['AniList', 'MangaUpdates', 'MangaDex', 'MyAnimeList', 'ManhuaScraper', 'Chaptarr']) expect(all).toContain(site);
  });

  it('says the same as docs/privacy.md, the page the app stores link to', () => {
    const page = words(doc);
    expect(page).toContain(words(PRIVACY_LEAD));
    for (const s of PRIVACY_SECTIONS) {
      expect(page).toContain(`## ${s.title}`);
      for (const p of s.points) expect(page).toContain(words(p));
    }
  });
});
