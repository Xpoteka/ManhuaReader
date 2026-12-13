/**
 * The app's language (1.24.0): the device's own by default, or the one the reader chose in Settings, which
 * goes with their account (GET/PUT /api/me `language`) and is kept on the device too, so the app opens in
 * it before it has signed in.
 *
 * Choosing another language draws the screens again from the start (a new `key` in the root layout), so every
 * `t()` runs again, also in parts the React Compiler memoised. That happens under a cover that fades in and
 * out (LanguageCover), so nobody sees the screens being rebuilt, and the page that was open is opened again
 * (`useReturnAfterLanguage`). The providers (session, account, player, downloads) stay: a book keeps playing.
 */
import { getLocales } from 'expo-localization';
import { router, useRootNavigationState, type Href } from 'expo-router';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { type Cover, coverWhenCovered, coverWhenDrawn } from './cover';
import { isLanguage, language as currentLanguage, pickLanguage, setLanguage } from './i18n';
import { useMe } from '@/shared/session/me';
import { loadRaw, save } from '@/shared/lib/store';

const KEY = 'manhuareader.language';
/** "auto": the device's language. */
export type LanguageChoice = string;
export const AUTO = 'auto';

/** The device's languages, in its order ("de-CH", "en-GB"). */
function deviceTags(): string[] {
  try {
    return getLocales().map((l) => l.languageTag || l.languageCode || '');
  } catch {
    return [];
  }
}

export const deviceLanguage = (): string => pickLanguage(deviceTags());
const resolve = (choice: LanguageChoice) => (choice !== AUTO && isLanguage(choice) ? choice : deviceLanguage());

type LanguageValue = {
  /** What the reader chose: a code, or "auto". */
  choice: LanguageChoice;
  /** The language the app is in. */
  language: string;
  /** Switches the app (and keeps the choice on this device). The caller tells the server first. */
  choose: (choice: LanguageChoice) => void;
  /** The cover over the app during a switch (see LanguageCover). */
  cover: Cover;
  covered: () => void;
  drawn: () => void;
  uncovered: () => void;
};


const LanguageContext = createContext<LanguageValue | null>(null);

// the page to open again once the app is drawn in the new language (an object: the web build's minifier
// once read a plain `let` after clearing it)
const pending: { page: string | null } = { page: null };
function takePage(): string | null {
  const page = pending.page;
  pending.page = null;
  return page;
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState<LanguageChoice | null>(null);
  // a switch: the cover fades in, the app is drawn again under it, then the cover fades out
  const [cover, setCover] = useState<Cover>('off');
  const [next, setNext] = useState<LanguageChoice | null>(null);

  useEffect(() => {
    void loadRaw<LanguageChoice>(KEY, AUTO).then((c) => {
      const pick = typeof c === 'string' ? c : AUTO;
      setLanguage(resolve(pick));
      setChoice(pick);
    });
  }, []);

  const choose = useCallback((c: LanguageChoice) => {
    setNext(c);
    void save(KEY, c);
    setCover('in');
  }, []);
  // the cover is up: switch now (everything below the cover is drawn again)
  const covered = useCallback(() => {
    setNext(null);
    if (next === null) return setCover('out');
    const same = resolve(next) === currentLanguage();
    setLanguage(resolve(next));
    setChoice(next);
    // the same language (say "auto" on a device in the language chosen before): nothing to draw again
    if (same) takePage();
    setCover(coverWhenCovered(!same));
  }, [next]);
  const drawn = useCallback(() => setCover(coverWhenDrawn), []);
  const uncovered = useCallback(() => setCover('off'), []);

  const language = choice === null ? null : resolve(choice);
  const value = useMemo(
    () => (choice === null || language === null ? null : { choice, language, choose, cover, covered, drawn, uncovered }),
    [choice, language, choose, cover, covered, drawn, uncovered],
  );
  // the splash screen stays up until the language is known (a few milliseconds)
  if (!value) return null;
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageValue {
  const v = useContext(LanguageContext);
  if (!v) throw new Error('useLanguage outside LanguageProvider');
  return v;
}

/**
 * Takes the account's language when it differs from this device's (chosen on another device, or a reader
 * signing in on a shared one). Servers before 1.24.0 send none: the device's choice stays.
 */
export function useAccountLanguage(): void {
  const { me } = useMe();
  const { choice, choose } = useLanguage();
  const account = me?.language;
  useEffect(() => {
    if (account === undefined || !me) return;
    const wanted = account && isLanguage(account) ? account : AUTO;
    if (wanted !== choice) choose(wanted);
  }, [account, me, choice, choose]);
}

/** Remembers the page that is open, to come back to it once the app is drawn in another language. */
export function rememberPage(path: string): void {
  pending.page = path;
}

/** After a language change, opens the page that was open (the app starts again on Home). */
export function useReturnAfterLanguage(ready: boolean): void {
  const navReady = !!useRootNavigationState()?.key;
  const { drawn } = useLanguage();
  const done = useRef(false);
  useEffect(() => {
    if (!ready || !navReady || done.current) return;
    done.current = true;
    const to = takePage();
    // a moment later: the navigator has to finish its first page before it takes another; then the cover goes
    setTimeout(() => {
      if (to) router.replace(to as Href);
      requestAnimationFrame(() => requestAnimationFrame(drawn));
    }, 0);
  }, [ready, navReady, drawn]);
}
