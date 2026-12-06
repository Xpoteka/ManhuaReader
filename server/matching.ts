/** Fuzzy title matching (the same rules as ManhuaScraper's matching.py). */

/** Scores at or above this are taken without asking an admin. */
export const AUTO_LINK = 0.9;

const SUFFIXES = /\s*[([](?:manhua|manhwa|manga|webtoon|official|remake|colou?red)[)\]]\s*$/i;
const TAGS = /\s*(?:\[[^\]]*\]|\([^)]*\))\s*$/;

export function normalize(title: string): string {
  let t = (title ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  t = t.replace(SUFFIXES, '').replace(TAGS, '');
  t = t.replace(/&/g, ' and ').replace(/’/g, "'").replace(/'s\b/g, 's');
  t = t.replace(/[^0-9a-z぀-ヿ㐀-鿿가-힯]+/g, ' ').trim();
  return t.replace(/^the\s+/, '');
}

/** Ratcliff/Obershelp, like Python's difflib.SequenceMatcher.ratio(). */
export function ratio(a: string, b: string): number {
  if (!a.length && !b.length) return 1;
  const matches = (a1: number, a2: number, b1: number, b2: number): number => {
    let best = 0;
    let bi = 0;
    let bj = 0;
    for (let i = a1; i < a2; i++) {
      for (let j = b1; j < b2; j++) {
        let k = 0;
        while (i + k < a2 && j + k < b2 && a[i + k] === b[j + k]) k++;
        if (k > best) {
          best = k;
          bi = i;
          bj = j;
        }
      }
    }
    if (!best) return 0;
    return best + matches(a1, bi, b1, bj) + matches(bi + best, a2, bj + best, b2);
  };
  return (2 * matches(0, a.length, 0, b.length)) / (a.length + b.length);
}

export function similarity(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.replace(/ /g, '') === nb.replace(/ /g, '')) return 0.99;
  return ratio(na, nb);
}

export function bestScore(names: (string | null | undefined)[], candidates: (string | null | undefined)[]): number {
  let best = 0;
  for (const n of names) {
    if (!n) continue;
    for (const c of candidates) {
      if (!c) continue;
      best = Math.max(best, similarity(n, c));
      if (best === 1) return 1;
    }
  }
  return best;
}

/** The title plus a few other titles worth searching for (Latin script first). */
export function searchTerms(title: string, alts: string[], limit = 2): string[] {
  const terms = [title];
  const bare = title.replace(SUFFIXES, '').replace(TAGS, '').trim();
  if (bare && bare !== title) terms.push(bare);
  for (const alt of alts) {
    if (terms.length > limit) break;

    if (alt && /^[\x00-\x7f]+$/.test(alt) && !terms.some((t) => normalize(t) === normalize(alt))) terms.push(alt);
  }
  return terms;
}
