/**
 * For you (1.23.0): Home's Discover rows picked for each reader.
 *
 * What a reader has touched (series and books they read, saved, rated, opened) gives each of its traits
 * (genres, tags, staff and studios, authors, the series of a book) a weight: what was read lately counts most
 * and fades over a few weeks, what was read a lot counts by how much, a good rating adds and a poor one or a
 * drop takes away. A trait every series has (Action) counts less than a rare one (Cultivation). Everything not
 * touched yet is then scored by how much it shares with those weights, and on top of that:
 *
 * - the mood they seem to be in, guessed from what they read lately;
 * - the time of year (winter holidays, Lunar New Year, Valentine's, summer, back to school, Halloween), and
 *   series that turn 5, 10, 15 ... years old this year;
 * - what they did with Discover itself, without asking them anything: a pick shown on many days and never
 *   opened sinks, one opened lately rises a little, one opened and then left unread sinks a little.
 *
 * Like a feed, it doesn't only narrow down: about one pick in five is something different that is new or
 * popular on the server, and near ties are shuffled anew each day so the rows don't stand still. Every pick
 * says why it is there ("Like X", "Winter pick"). The reader never has to set anything. Pure
 * functions; app.ts feeds them only the series and books this reader may see, so 18+ follows their setting.
 */
import { N_, type Say, sayIn } from './i18n.ts';

export type Domain = 'series' | 'book';

/** A trait: `key` is unique across kinds ("g:fantasy", "p:12", "a:matt dinniman"); `w` how much it says. */
export type Trait = { key: string; label: string; w: number; kind: 'genre' | 'tag' | 'person' | 'company' | 'author' | 'series' | 'type' };

/** A genre or tag as a trait's key: "Sci-fi", "Sci-Fi" and "Science Fiction" are one (as genreKey in the app). */
export function genreTrait(name: string): string {
  const k = name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') || name;
  return `g:${k === 'sciencefiction' || k === 'sf' ? 'scifi' : k}`;
}

export type Item = {
  domain: Domain;
  id: number;
  title: string;
  traits: Trait[];
  /** The year it started, for anniversaries. */
  year: number | null;
  /** When it arrived on the server. */
  added_at: string;
  /** AniList's popularity, when known: only breaks near ties. */
  popularity: number | null;
  /** Books: ebook or audiobook. */
  kind?: string;
  /** Books: the series and the place in it, for "Next in". */
  series?: string | null;
  series_index?: number | null;
};

/** What a reader did with an item. */
export type Touch = {
  domain: Domain;
  id: number;
  /** Chapters read to the end (a book: 0 to 1 of it read, 1 when finished, scaled to "chapters"). */
  read: number;
  /** When it was last read. */
  last_at: string | null;
  finished: boolean;
  /** 1 to 100. */
  rating: number | null;
  saved: boolean;
  dropped: boolean;
  /** Times its page was opened. */
  opens: number;
};

/** Discover's own record of an item for a reader: on screen on how many days, opened how often and when last. */
export type Signal = { domain: Domain; id: number; shown_days: number; opens: number; opened_at: string | null };

export type Mood = { key: string; label: string; words: string[]; adult?: boolean };

export const MOODS: Mood[] = [
  { key: 'light', label: N_('Light'), words: ['comedy', 'gag', 'parody', 'slice of life', 'school life', 'wholesome', 'romantic comedy'] },
  { key: 'romantic', label: N_('Romantic'), words: ['romance', 'love', 'josei', 'shoujo', 'villainess', 'marriage', 'dating', 'couple'] },
  { key: 'thrilling', label: N_('Thrilling'), words: ['action', 'thriller', 'mystery', 'suspense', 'survival', 'crime', 'sports', 'battle'] },
  { key: 'dark', label: N_('Dark'), words: ['horror', 'psychological', 'tragedy', 'gore', 'revenge', 'dystopia', 'apocalypse', 'zombie', 'death game'] },
  {
    key: 'epic',
    label: N_('Epic'),
    words: ['fantasy', 'adventure', 'martial arts', 'wuxia', 'xianxia', 'cultivation', 'murim', 'isekai', 'reincarnation', 'regression', 'dungeon', 'magic'],
  },
  { key: 'cozy', label: N_('Cozy'), words: ['slice of life', 'cooking', 'food', 'iyashikei', 'healing', 'family', 'animals', 'pets', 'farming', 'cozy'] },
  { key: 'spicy', label: N_('Spicy'), words: ['smut', 'mature', 'ecchi', 'erotica', 'sexual', 'adult'], adult: true },
];

export type Season = { key: string; label: string; from: string; to: string; words: string[] };

/** Times of the year, by month and day ("12-01" to "01-06" goes over New Year). */
export const SEASONS: Season[] = [
  {
    key: 'winter',
    label: N_('Winter pick'),
    from: '12-01',
    to: '01-06',
    words: ['christmas', 'winter', 'snow', 'holiday', 'new year', 'found family', 'family', 'ice'],
  },
  {
    key: 'lunar',
    label: N_('Lunar New Year'),
    from: '01-20',
    to: '02-20',
    words: ['wuxia', 'xianxia', 'martial arts', 'cultivation', 'murim', 'manhua', 'chinese'],
  },
  { key: 'valentine', label: N_("Valentine's pick"), from: '02-01', to: '02-14', words: ['romance', 'love', 'dating', 'marriage', 'couple'] },
  { key: 'summer', label: N_('Summer pick'), from: '06-21', to: '08-31', words: ['summer', 'beach', 'vacation', 'island', 'sports', 'swimming', 'adventure'] },
  { key: 'school', label: N_('Back to school'), from: '08-20', to: '09-20', words: ['school life', 'school', 'academy', 'college', 'teacher', 'student'] },
  {
    key: 'halloween',
    label: N_('Halloween pick'),
    from: '10-01',
    to: '10-31',
    words: ['horror', 'supernatural', 'ghost', 'vampire', 'zombie', 'occult', 'monster', 'witch', 'demon'],
  },
];

/** The seasons a day ("2026-12-11") falls in. */
export function seasonsOn(day: string): Season[] {
  const md = day.slice(5, 10);
  return SEASONS.filter((s) => (s.from <= s.to ? md >= s.from && md <= s.to : md >= s.from || md <= s.to));
}

export type Pick = { id: number; reason: string };

// "New on your server" until the row decides whether it is "Something different"
const NEW_HERE = '\u0000new';

export type ForYou = {
  series: Pick[];
  ebooks: Pick[];
  audiobooks: Pick[];
  /** The mood the last weeks of reading show; null: nothing clear. */
  mood: { key: string; label: string } | null;
  season: { key: string; label: string } | null;
};

const DAY = 86_400_000;
const lower = (s: string) => s.toLowerCase();

const wordRe = new Map<string, RegExp>();
/** A word or words standing on their own ("ice" is not in "Slice of Life"). */
const hasWord = (hay: string, w: string) => {
  let re = wordRe.get(w);
  if (!re) wordRe.set(w, (re = new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u')));
  return re.test(hay);
};

/** How many of these words a trait or the title speaks of. */
function matches(item: Item, words: string[]): number {
  const hay = [...item.traits.filter((t) => t.kind === 'genre' || t.kind === 'tag' || t.kind === 'type').map((t) => lower(t.label)), lower(item.title)];
  let n = 0;
  for (const w of words) if (hay.some((h) => hasWord(h, w))) n++;
  return n;
}

/** How much a touched item says about the reader's taste (can be below 0: a drop, a poor rating). */
export function touchWeight(t: Touch, today: Date): number {
  let w = Math.log2(1 + Math.max(0, t.read));
  if (t.last_at) {
    const days = Math.max(0, (today.getTime() - Date.parse(t.last_at)) / DAY);
    w += 2.5 * Math.exp(-days / 10); // last reading: strong for a week or two
    if (Math.abs(days - 365) <= 20) w += 1.2; // read this time last year
  }
  if (t.saved) w += 0.6;
  w += Math.min(t.opens, 5) * 0.2;
  // how they felt about it: a good rating adds, a poor one or a drop turns it against what is like it
  let feel = 1;
  if (t.rating !== null) feel = t.rating >= 60 ? 1 + (t.rating - 60) / 80 : t.rating >= 40 ? 0.5 : -0.25 - (40 - t.rating) / 40;
  if (t.dropped) feel = t.rating !== null && t.rating >= 60 ? feel * 0.5 : Math.min(feel, -0.5);
  w *= feel;
  return w;
}

/** How much of the last weeks of reading each mood fits (0 to 1), the best first; moods nothing fits are left out. */
export function moodShares(items: Map<string, Item>, touches: Touch[], today: Date, moods: Mood[]): { mood: Mood; share: number }[] {
  const score = new Map<string, number>();
  let total = 0;
  for (const t of touches) {
    if (!t.last_at || t.read <= 0 || t.dropped || (t.rating !== null && t.rating < 40)) continue;
    const days = (today.getTime() - Date.parse(t.last_at)) / DAY;
    if (days > 30) continue;
    const item = items.get(`${t.domain}:${t.id}`);
    if (!item) continue;
    const w = Math.exp(-Math.max(0, days) / 10) * Math.log2(1 + t.read);
    total += w;
    for (const m of moods) {
      const n = matches(item, m.words);
      if (n) score.set(m.key, (score.get(m.key) ?? 0) + w * Math.min(1, n / 2));
    }
  }
  return moods
    .filter((m) => score.has(m.key))
    .map((mood) => ({ mood, share: score.get(mood.key)! / total }))
    .sort((a, b) => b.share - a.share);
}

/** The mood that fits the last weeks of reading best, when one clearly does. */
export function guessMood(items: Map<string, Item>, touches: Touch[], today: Date, moods: Mood[]): Mood | null {
  return clearMood(moodShares(items, touches, today, moods));
}
const clearMood = (shares: { mood: Mood; share: number }[]): Mood | null => (shares.length && shares[0].share >= 0.25 ? shares[0].mood : null);

const itemKey = (d: Domain, id: number) => `${d}:${id}`;

/** How rare each trait is on the server: a trait on everything says little. */
function rarity(items: Item[]): (key: string) => number {
  const df = new Map<string, number>();
  for (const i of items) for (const t of i.traits) df.set(t.key, (df.get(t.key) ?? 0) + 1);
  return (k) => Math.log(1 + items.length / (df.get(k) ?? 1));
}

/** One thing a reader did with an item, and what it adds to (or takes from) each of the item's traits. */
type Lesson = { touch: Touch; item: Item; w: number; adds: { trait: Trait; v: number }[] };

/** What each touch says about the reader's taste: Discover's picks and Your taste both go by this. */
function lessons(items: Map<string, Item>, touches: Touch[], today: Date, idf: (key: string) => number): Lesson[] {
  const out: Lesson[] = [];
  for (const touch of touches) {
    const item = items.get(itemKey(touch.domain, touch.id));
    if (!item) continue;
    const w = touchWeight(touch, today);
    if (w) out.push({ touch, item, w, adds: item.traits.map((trait) => ({ trait, v: w * trait.w * idf(trait.key) })) });
  }
  return out;
}

/** The place of a book in its series: what its details say, else what its title says ("Vol. 4", "Book 2", "#3"). */
function volumeOf(i: Item): number | null {
  if (i.domain !== 'book' || !i.series) return null;
  if (i.series_index !== null && i.series_index !== undefined) return i.series_index;
  const m = /(?:\bbook|\bvol(?:ume)?\.?|#)\s*(\d+(?:\.\d+)?)/i.exec(i.title);
  return m ? Number(m[1]) : null;
}

/**
 * Which books may be suggested (1.50.0): of a series only the volume the reader comes to next, the one after
 * the last they finished (in either format), or the first. Never book 4 before book 1: nothing when that volume
 * is not on the server, or is open or kept already.
 */
function firstVolumes(items: Item[], finished: Set<string>, touched: Set<string>): (i: Item) => boolean {
  type Series = { volumes: Set<number>; last: number; touched: Set<number> };
  const all = new Map<string, Series>();
  for (const i of items) {
    const v = volumeOf(i);
    if (v === null) continue;
    const k = lower(i.series!);
    const s = all.get(k) ?? all.set(k, { volumes: new Set(), last: -Infinity, touched: new Set() }).get(k)!;
    s.volumes.add(v);
    if (finished.has(itemKey(i.domain, i.id))) s.last = Math.max(s.last, v);
    else if (touched.has(itemKey(i.domain, i.id))) s.touched.add(v);
  }
  const next = new Map<string, number>();
  for (const [k, s] of all) {
    const started = s.last > -Infinity;
    const after = [...s.volumes].filter((v) => (started ? v > s.last && v <= s.last + 1 : v <= 1));
    const v = !started && after.includes(1) ? 1 : Math.min(...after);
    if (after.length && !s.touched.has(v)) next.set(k, v);
  }
  return (i) => {
    const v = volumeOf(i);
    return v === null || next.get(lower(i.series!)) === v;
  };
}

export type ForYouInput = {
  items: Item[];
  touches: Touch[];
  signals: Signal[];
  /** Moods that may be guessed for this reader (no Spicy for someone who doesn't see 18+). */
  moods: Mood[];
  /** The reader's own day, "2026-12-11". */
  today: string;
  limit: number;
  /** The reader's language for the reasons (1.24.0); English when missing. */
  say?: Say;
};

type Scored = { item: Item; score: number; reason: string; anchor: string | null; taste: number; broad: number };

/** A number from 0 to 1 for a string, the same each time. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

export function forYou(input: ForYouInput): ForYou {
  const tr: Say = input.say ?? sayIn('en');
  const today = new Date(`${input.today}T12:00:00Z`);
  const year = Number(input.today.slice(0, 4));
  const key = itemKey;
  const items = new Map(input.items.map((i) => [key(i.domain, i.id), i]));
  const signals = new Map(input.signals.map((s) => [key(s.domain, s.id), s]));
  const touched = new Set(input.touches.filter((t) => t.read > 0 || t.saved || t.finished || t.dropped).map((t) => key(t.domain, t.id)));

  const idf = rarity(input.items);

  // The reader's taste: each trait's weight, from what they touched (and a little against what they hid)
  const taste = new Map<string, number>();
  type Anchor = { item: Item; w: number; lastYear: boolean };
  const anchors: Anchor[] = [];
  for (const { touch, item, w, adds } of lessons(items, input.touches, today, idf)) {
    for (const { trait, v } of adds) taste.set(trait.key, (taste.get(trait.key) ?? 0) + v);
    const days = touch.last_at ? (today.getTime() - Date.parse(touch.last_at)) / DAY : Infinity;
    if (w > 0) anchors.push({ item, w, lastYear: Math.abs(days - 365) <= 20 });
  }
  const most = Math.max(1e-9, ...[...taste.values()].map(Math.abs));
  for (const [k, v] of taste) taste.set(k, v / most);
  anchors.sort((a, b) => b.w - a.w);
  const topAnchors = anchors.slice(0, 40);
  const anchorsKnown = anchors.length > 0;

  const mood = guessMood(items, input.touches, today, input.moods);
  const seasons = seasonsOn(input.today);

  // Books: the next one of a series the reader finished a book of
  const nextOf = new Map<string, number>();
  for (const t of input.touches) {
    const item = items.get(key(t.domain, t.id));
    if (t.domain !== 'book' || !item?.series || !t.finished || item.series_index === null || item.series_index === undefined) continue;
    const s = lower(item.series);
    nextOf.set(s, Math.max(nextOf.get(s) ?? -Infinity, item.series_index));
  }

  function score(item: Item): Scored {
    let tasteScore = 0;
    let bestTrait: Trait | null = null;
    let bestTraitScore = 0;
    for (const tr of item.traits) {
      const v = (taste.get(tr.key) ?? 0) * tr.w;
      tasteScore += v;
      // (a type, Manhwa, is too broad to be a reason)
      if (v > bestTraitScore && tr.kind !== 'type') [bestTrait, bestTraitScore] = [tr, v];
    }
    tasteScore /= Math.sqrt(Math.max(4, item.traits.length));

    const moodHits = mood ? matches(item, mood.words) : 0;
    const moodScore = mood && moodHits ? 0.5 * Math.min(1, moodHits / 2) : 0;
    let seasonScore = 0;
    let season: Season | null = null;
    for (const s of seasons) {
      const v = 0.7 * Math.min(1, matches(item, s.words) / 2);
      if (v > seasonScore) [seasonScore, season] = [v, s];
    }
    const age = item.year ? year - item.year : 0;
    const anniversary = age >= 5 && age % 5 === 0 ? 0.3 : 0;
    const sig = signals.get(key(item.domain, item.id));
    const skipped = sig && sig.opens === 0 && sig.shown_days >= 3 ? -Math.min(1.5, 0.25 * (sig.shown_days - 2)) : 0;
    // opened lately: curious about it; opened a while ago and still not read: it didn't hold them
    const openedDays = sig?.opened_at ? (today.getTime() - Date.parse(sig.opened_at)) / DAY : Infinity;
    const curious = sig?.opens ? (openedDays <= 3 ? 0.3 : -0.3) : 0;
    const fresh = Date.now() - Date.parse(item.added_at) < 14 * DAY ? 0.15 : 0;
    const popular = item.popularity ? Math.min(0.15, 0.03 * Math.log10(1 + item.popularity)) : 0;
    const next =
      item.series &&
      item.series_index !== null &&
      item.series_index !== undefined &&
      nextOf.has(lower(item.series)) &&
      item.series_index > nextOf.get(lower(item.series))!
        ? 2.5 - Math.min(1, (item.series_index - nextOf.get(lower(item.series))!) / 10)
        : 0;
    // a little shuffle that changes each day, so picks close to each other take turns
    const jitter = 0.12 * (hash(`${input.today}:${item.domain}:${item.id}`) - 0.5);
    const total = tasteScore + moodScore + seasonScore + anniversary + skipped + curious + fresh + popular + next + jitter;

    // Why: the biggest part that can be said in a few words
    let anchor: Anchor | null = null;
    if (tasteScore > 0.05) {
      let best = 0;
      const mine = new Set(item.traits.map((t) => t.key));
      for (const a of topAnchors) {
        if (a.item.domain !== item.domain) continue;
        let shared = 0;
        for (const t of a.item.traits) if (mine.has(t.key)) shared += t.w * idf(t.key);
        const v = shared * a.w;
        if (v > best) [best, anchor] = [v, a];
      }
    }
    let reason: string;
    const person = bestTrait && (bestTrait.kind === 'person' || bestTrait.kind === 'author') && bestTraitScore > 0.35 ? bestTrait : null;
    if (next) reason = tr('Next in {series}', { series: item.series });
    else if (seasonScore && season && seasonScore >= tasteScore && seasonScore >= moodScore) reason = tr(season.label);
    else if (person) reason = tr('By {name}', { name: person.label });
    else if (anchor?.lastYear && tasteScore > 0.05) reason = tr('Like {title}, a year ago', { title: anchor.item.title });
    else if (anchor) reason = tr('Like {title}', { title: anchor.item.title });
    else if (moodScore && mood) reason = tr('Fits your {mood} mood', { mood: lower(tr(mood.label)) });
    else if (seasonScore && season) reason = tr(season.label);
    else if (anniversary) reason = tr('{n} years old this year', { n: age });
    else if (bestTrait && bestTraitScore > 0) reason = tr('{name} for you', { name: tr(bestTrait.label) });
    else if (fresh) reason = NEW_HERE;
    else reason = '';
    return {
      item,
      score: total,
      reason,
      anchor: anchor ? key(anchor.item.domain, anchor.item.id) : null,
      taste: tasteScore,
      broad: fresh + popular + seasonScore + anniversary + jitter,
    };
  }

  /** Why, for the row: what shares nothing with the reader's taste and has no other reason is "Something different". */
  const say = (s: Scored) => (anchorsKnown && s.taste <= 0.05 && (!s.reason || s.reason === NEW_HERE) ? tr('Something different') : s.reason === NEW_HERE ? tr('New on your server') : s.reason);

  /** Best first, but no more than two picks in a row for the same "Like" when something else is in sight. */
  function rank(list: Item[]): Pick[] {
    const scored = list.map(score).sort((a, b) => b.score - a.score || b.item.added_at.localeCompare(a.item.added_at) || a.item.id - b.item.id);
    const out: Pick[] = [];
    const anchors: (string | null)[] = [];
    const pool = scored.slice(0, 60);
    // something different: what shares little with the reader's taste, the newest and most popular first
    const different = anchorsKnown ? scored.filter((s) => s.taste <= 0.05 && s.score > -0.5).sort((a, b) => b.broad - a.broad) : [];
    const taken = new Set<number>();
    while (pool.length && out.length < input.limit) {
      if (different.length && out.length % 5 === 4) {
        const d = different.shift()!;
        if (!taken.has(d.item.id)) {
          const at = pool.indexOf(d);
          if (at >= 0) pool.splice(at, 1);
          taken.add(d.item.id);
          anchors.push(null);
          out.push({ id: d.item.id, reason: say(d) });
          continue;
        }
      }
      // the best whose "because" isn't the one of the two picks before it, when there is one in sight
      const twice = anchors.length >= 2 && anchors.at(-1) && anchors.at(-1) === anchors.at(-2) ? anchors.at(-1) : null;
      let at = twice ? pool.slice(0, 30).findIndex((s) => s.anchor !== twice) : 0;
      if (at < 0) at = 0;
      const [s] = pool.splice(at, 1);
      if (taken.has(s.item.id)) continue;
      taken.add(s.item.id);
      anchors.push(s.anchor);
      out.push({ id: s.item.id, reason: say(s) });
    }
    for (const s of scored.slice(60)) {
      if (out.length >= input.limit) break;
      if (taken.has(s.item.id)) continue;
      out.push({ id: s.item.id, reason: say(s) });
    }
    return out.slice(0, input.limit);
  }

  const open = (i: Item) => !touched.has(key(i.domain, i.id));
  const finished = new Set(input.touches.filter((t) => t.finished).map((t) => key(t.domain, t.id)));
  const isNext = firstVolumes(input.items, finished, touched);
  const fresh = input.items.filter((i) => open(i) && isNext(i));
  const activeSeason = seasons.find((s) => fresh.some((i) => matches(i, s.words))) ?? null;
  return {
    series: rank(fresh.filter((i) => i.domain === 'series')),
    ebooks: rank(fresh.filter((i) => i.domain === 'book' && i.kind === 'ebook')),
    audiobooks: rank(fresh.filter((i) => i.domain === 'book' && i.kind === 'audiobook')),
    mood: mood ? { key: mood.key, label: tr(mood.label) } : null,
    season: activeSeason ? { key: activeSeason.key, label: tr(activeSeason.label) } : null,
  };
}

// ------------------------------------------------------------------ Your taste (1.44.0): the same weights, said back to the reader

/** A series or book a trait comes from: how much it adds (1: the most of them; below 0: it takes away), and what the reader did with it. */
export type TasteSource = Omit<Touch, 'finished' | 'opens'> & { title: string; weight: number };

/** A genre or tag: `weight` against the strongest one (1), `recent` when most of it is from the last two weeks. */
export type TasteTrait = { key: string; label: string; weight: number; recent: boolean; from: TasteSource[] };

export type Taste = {
  /** The mood the last weeks show, as Discover goes by it; null: nothing clear. */
  mood: { key: string; label: string } | null;
  /** Every mood that fits some of the last 30 days, the best first. */
  moods: { key: string; label: string; share: number }[];
  likes: TasteTrait[];
  against: TasteTrait[];
  /** Authors, artists and staff. Apart from the genres: they count for so much that they would crowd them out. */
  people: { key: string; name: string; titles: string[] }[];
};

export type TasteInput = Omit<ForYouInput, 'signals' | 'limit'>;

const LIKES = 10;
const AGAINST = 4;
const PEOPLE = 6;
const SOURCES = 5;
/** Below this share of the strongest genre, one says too little to show. */
const FAINT = 0.2;
const RECENT_DAYS = 14;

/** What Discover goes by for this reader: what they like, what counts against, and which series and books say so. */
export function readerTaste(input: TasteInput): Taste {
  const tr: Say = input.say ?? sayIn('en');
  const today = new Date(`${input.today}T12:00:00Z`);
  const items = new Map(input.items.map((i) => [itemKey(i.domain, i.id), i]));

  type Sum = { trait: Trait; total: number; up: number; lately: number; from: { lesson: Lesson; v: number }[] };
  const sums = new Map<string, Sum>();
  for (const lesson of lessons(items, input.touches, today, rarity(input.items))) {
    const at = lesson.touch.last_at;
    const lately = !!at && today.getTime() - Date.parse(at) <= RECENT_DAYS * DAY;
    for (const { trait, v } of lesson.adds) {
      let s = sums.get(trait.key);
      if (!s) sums.set(trait.key, (s = { trait, total: 0, up: 0, lately: 0, from: [] }));
      s.total += v;
      if (v > 0) s.up += v;
      if (v > 0 && lately) s.lately += v;
      s.from.push({ lesson, v });
    }
  }

  const all = [...sums.values()].sort((a, b) => b.total - a.total || a.trait.key.localeCompare(b.trait.key));
  const genres = all.filter((s) => s.trait.kind === 'genre' || s.trait.kind === 'tag');
  const most = Math.max(1e-9, ...genres.map((s) => Math.abs(s.total)));
  const describe = (s: Sum): TasteTrait => {
    const from = s.from.sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, SOURCES);
    const top = Math.abs(from[0].v);
    return {
      key: s.trait.key,
      label: s.trait.label,
      weight: s.total / most,
      recent: s.up > 0 && s.lately / s.up >= 0.5,
      from: from.map(({ lesson: { touch: t, item }, v }) => ({
        domain: t.domain,
        id: t.id,
        title: item.title,
        weight: v / top,
        read: t.read,
        last_at: t.last_at,
        rating: t.rating,
        saved: t.saved,
        dropped: t.dropped,
      })),
    };
  };

  const shares = moodShares(items, input.touches, today, input.moods);
  const mood = clearMood(shares);
  return {
    mood: mood ? { key: mood.key, label: tr(mood.label) } : null,
    moods: shares.map((m) => ({ key: m.mood.key, label: tr(m.mood.label), share: m.share })),
    likes: genres
      .filter((s) => s.total > 0 && s.total >= FAINT * genres[0].total)
      .slice(0, LIKES)
      .map(describe),
    against: genres
      .filter((s) => s.total < 0)
      .slice(-AGAINST)
      .reverse()
      .map(describe),
    people: all
      .filter((s) => (s.trait.kind === 'person' || s.trait.kind === 'author') && s.total > 0)
      .slice(0, PEOPLE)
      .map((s) => ({
        key: s.trait.key,
        name: s.trait.label,
        titles: s.from
          .filter((f) => f.v > 0)
          .sort((a, b) => b.v - a.v)
          .slice(0, 3)
          .map((f) => f.lesson.item.title),
      })),
  };
}
