/**
 * The cover over the app while it changes language (LanguageCover): its steps (1.28.0).
 *
 * 'in' fades it in; once it covers the app the language changes and it is 'drawing' while the screens are
 * drawn again under it; then 'out' fades it away, and 'off'. Only the screens drawn in the new language
 * may take it away: before 1.28.0 the screens that had just been drawn after signing in took it away
 * while it was still coming in (the account's language arrived that quickly), the switch never happened
 * and the app stayed in the device's language.
 */
export type Cover = 'off' | 'in' | 'drawing' | 'out';

/** The cover covers the app: the language changes now (or nothing changes: it goes again). */
export function coverWhenCovered(changes: boolean): Cover {
  return changes ? 'drawing' : 'out';
}

/** The screens were drawn: the cover goes, but only once they were drawn in the new language. */
export function coverWhenDrawn(v: Cover): Cover {
  return v === 'drawing' ? 'out' : v;
}
