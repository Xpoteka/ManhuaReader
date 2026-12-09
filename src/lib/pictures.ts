/**
 * Which copy of a picture to load (1.13.0).
 *
 * The server keeps the pictures of the sites (posters, covers, people) and, where the site has them,
 * smaller copies: "m" about 230 pixels wide, "s" about 100. A picture's path says which there are
 * (`&sizes=ms`), and `&size=m` asks for one. A row in a list doesn't need a poster 460 pixels wide: it
 * loads the smallest copy that is still sharp there, and shows the smallest one first while a bigger
 * one loads. Servers before 1.13.0 send no hint, and everything loads as before.
 */

export type PictureSize = 'm' | 's';

/** How wide each smaller copy is, in pixels (AniList: 230 and 100; MangaDex: 256). */
const WIDTH: Record<PictureSize, number> = { m: 230, s: 100 };

/** The smaller copies a picture's path offers: the letters of its `sizes=` hint, or "" when there are none. */
export function sizesOf(path: string): string {
  const m = /[?&]sizes=([a-z]+)/.exec(path);
  return m ? m[1] : '';
}

/**
 * For a picture shown `points` wide on a screen with `scale` pixels a point: `size`, the smallest copy
 * that is still sharp there (a tenth short is not seen), or null for the picture itself; and `first`,
 * the small copy to show while that one loads, when it isn't the one being loaded.
 */
export function pickSize(path: string, points: number | undefined, scale: number): { size: PictureSize | null; first: PictureSize | null } {
  const sizes = sizesOf(path);
  if (!points || !sizes) return { size: null, first: null };
  const need = points * Math.min(Math.max(scale, 1), 3);
  let size: PictureSize | null = null;
  for (const s of ['s', 'm'] as const) if (!size && sizes.includes(s) && WIDTH[s] * 1.12 >= need) size = s;
  return { size, first: sizes.includes('s') && size !== 's' ? 's' : null };
}

/** The path of a smaller copy of a picture (`size` null: the picture itself). */
export function sizedPath(path: string, size: PictureSize | null): string {
  return size ? `${path}${path.includes('?') ? '&' : '?'}size=${size}` : path;
}
