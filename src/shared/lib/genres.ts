/**
 * One name per genre or tag (1.50.0). The sites and the files write the same one in different ways ("Sci-fi",
 * "Sci-Fi", "Science Fiction"): lists and filters go by `genreKey`, and show `genreName`.
 */
import { KNOWN_WORDS } from '@/shared/i18n/values';

/** The same genre in other words. Only what truly means the same: nothing that is merely close. */
const SAME: Record<string, string> = { sciencefiction: 'scifi', sf: 'scifi' };

const keys = new Map<string, string>();
/** What a genre is compared by: its letters and digits, whatever the case, spaces and hyphens. */
export function genreKey(name: string): string {
  let k = keys.get(name);
  if (k === undefined) {
    k = name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') || name;
    keys.set(name, (k = SAME[k] ?? k));
  }
  return k;
}

let known: Map<string, string> | null = null;
/** A genre as the app writes it (its translations go by that); one the app doesn't know stays as it came. */
export const genreName = (name: string): string => (known ??= new Map(KNOWN_WORDS.map((w) => [genreKey(w), w]))).get(genreKey(name)) ?? name;

/** The names without doubles, the first of each kept, as the app writes them. */
export function oneOfEach(names: string[]): string[] {
  const seen = new Map<string, string>();
  for (const n of names) if (!seen.has(genreKey(n))) seen.set(genreKey(n), genreName(n));
  return [...seen.values()];
}
