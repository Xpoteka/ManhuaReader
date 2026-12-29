/**
 * Side stories, extras and epilogues (1.47.0). They are named so when the files' titles say it, and set after
 * the main story when their numbers start again at 1 ("1.1", "2.1" ...), which otherwise puts what happens
 * after the ending right behind the first chapters. Every other ".5" chapter stays where it is. An admin can
 * decide for one chapter by hand (table `chapter_side`). Reading places belong to a chapter's id, so they stay.
 */

type Listed = { id: number; number: number; title: string | null; label: string; published_at: string | null; aside?: boolean };

const KINDS: [RegExp, string][] = [
  [/^side[\s-]?stor(?:y|ies)/i, 'Side Story'],
  [/^after[\s-]?stor(?:y|ies)/i, 'After Story'],
  [/^extra(?:s|\s+(?:story|chapter|episode|ch\.?|ep\.?))?/i, 'Extra'],
  [/^special(?:\s+(?:story|chapter|episode|ch\.?|ep\.?))?/i, 'Special'],
  [/^bonus(?:\s+(?:story|chapter|episode|ch\.?|ep\.?))?/i, 'Bonus'],
  [/^epilogue/i, 'Epilogue'],
  [/^spin-?\s?off/i, 'Spin-off'],
  [/^omake/i, 'Omake'],
  [/^gaiden/i, 'Gaiden'],
];

/** "Side Story 3: The Hunt" -> its name, its number and the rest; null when the title has no such number. */
export function numberedExtra(title: string | null): { name: string; n: number; rest: string | null } | null {
  if (!title) return null;
  const s = title.trim().replace(/^[[({]\s*/, '');
  for (const [re, name] of KINDS) {
    const m = re.exec(s);
    if (!m) continue;
    // the number ends the title or is followed by a colon, dash or bracket: "Extra 02/25" and "Special 3 Kings" are names
    const after = /^[\s.:#-]*0*(\d{1,3})\s*[\])}]?\s*(?:$|[:|–—]\s*(.*)$|-\s+(.*)$|(?=[[({])(.*)$)/.exec(s.slice(m[0].length));
    if (!after) return null;
    const rest = (after[2] ?? after[3] ?? after[4] ?? '').trim();
    return { name, n: Number(after[1]), rest: rest || null };
  }
  return null;
}

/** The k of a chapter numbered k.1, or null. */
const restarted = (n: number): number | null => (n >= 1 && Math.abs(n - Math.floor(n) - 0.1) < 1e-6 ? Math.floor(n) : null);

const day = (c: Listed) => (c.published_at ? Date.parse(c.published_at) : NaN);

/**
 * The chapters whose numbers start again at 1 although they belong after the ending, by k. They are named as
 * extras of that number, or, without names, there are exactly as many as the series has side stories under
 * whole numbers (another edition of those). Never when they came out before the main story was over.
 */
function restartedRun(list: Listed[], extras: Map<number, ReturnType<typeof numberedExtra>>): Map<number, string> {
  const byK = new Map<number, Listed>();
  for (const c of list) {
    const k = restarted(c.number);
    if (k !== null && !byK.has(k)) byK.set(k, c);
  }
  const whole = list.filter((c) => Number.isInteger(c.number));
  const main = whole.filter((c) => !extras.get(c.id));
  if (!main.length) return new Map();
  const ended = Math.max(...main.map(day).filter((d) => !Number.isNaN(d)));
  const take = (fits: (c: Listed, k: number) => boolean) => {
    const run: Listed[] = [];
    for (let k = 1; byK.has(k) && fits(byK.get(k)!, k); k++) run.push(byK.get(k)!);
    return run;
  };
  const late = (run: Listed[]) => run.every((c) => Number.isNaN(day(c)) || !Number.isFinite(ended) || day(c) >= ended);

  const named = take((c, k) => extras.get(c.id)?.n === k);
  if (named.length >= 2 && main.length > named.length && late(named)) return new Map(named.map((c) => [c.id, extras.get(c.id)!.name]));

  const plain = take((c) => !c.title);
  const kinds = new Map<string, number>();
  for (const c of whole) {
    const x = extras.get(c.id);
    if (x) kinds.set(x.name, (kinds.get(x.name) ?? 0) + 1);
  }
  const twin = [...kinds].find(([, count]) => count === plain.length)?.[0];
  if (plain.length >= 3 && twin && plain.some((c) => !Number.isNaN(day(c))) && late(plain)) return new Map(plain.map((c) => [c.id, twin]));
  return new Map();
}

/** Names and places them, in place. `byHand`: what an admin decided for a chapter (true: a side story). Pure, unit tested. */
export function placeSideStories<C extends Listed>(list: C[], byHand: ReadonlyMap<number, boolean> = new Map()): void {
  const extras = new Map<number, ReturnType<typeof numberedExtra>>();
  for (const c of list) {
    const x = byHand.get(c.id) === false ? null : numberedExtra(c.title);
    if (x) extras.set(c.id, x);
  }
  const hand = list.filter((c) => byHand.get(c.id) === true);
  if (!extras.size && !hand.length) return;
  const run = restartedRun(
    list.filter((c) => !byHand.has(c.id)),
    extras,
  );
  const moved = list.filter((c) => run.has(c.id) || byHand.get(c.id) === true);
  const away = new Set(moved.map((c) => c.id));

  // one name each: "Extra 1" of every volume would be told apart by nothing
  const names = new Map<string, number>();
  for (const c of list) {
    const x = extras.get(c.id);
    if (x && !away.has(c.id)) names.set(`${x.name} ${x.n}`, (names.get(`${x.name} ${x.n}`) ?? 0) + 1);
  }
  for (const c of list) {
    const x = extras.get(c.id);
    if (!x || (!away.has(c.id) && names.get(`${x.name} ${x.n}`)! > 1)) continue;
    c.label = `${x.name} ${x.n}`;
    c.title = x.rest;
  }
  if (!moved.length) return;
  const last = Math.max(0, ...list.filter((c) => !away.has(c.id)).map((c) => c.number));
  moved.sort((a, b) => a.number - b.number || a.id - b.id);
  moved.forEach((c, i) => {
    if (!extras.has(c.id)) c.label = `${run.get(c.id) ?? 'Side Story'} ${run.has(c.id) ? Math.floor(c.number) : Number(c.number.toFixed(3))}`;
    c.aside = true;
    // behind the last chapter, in their own order; the apps and "mark this and earlier" go by the number
    c.number = Number((last + (i + 1) / 10_000).toFixed(4));
  });
}
