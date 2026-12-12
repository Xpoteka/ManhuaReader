/**
 * The app's language (1.24.0): the device's own by default, or the one the reader chose in Settings, which
 * goes with their account (GET/PUT /api/me `language`) and is kept on the device too, so the app opens in
 * it before it has signed in.
 *
 * Choosing another language draws the whole app again from the start (a new `key`), so every `t()` runs
 * again, also in memoised parts; the page that was open is opened again (see `useReturnAfterLanguage`).
 */
import { getLocales } from 'expo-localization';
import { router, useRootNavigationState, type Href } from 'expo-router';
import { createContext, Fragment, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { isLanguage, pickLanguage, setLanguage } from './i18n';
import { useMe } from './me';
import { loadRaw, save } from './store';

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

  useEffect(() => {
    void loadRaw<LanguageChoice>(KEY, AUTO).then((c) => {
      const pick = typeof c === 'string' ? c : AUTO;
      setLanguage(resolve(pick));
      setChoice(pick);
    });
  }, []);

  const choose = useCallback((next: LanguageChoice) => {
    setChoice((old) => {
      if (old === next) return old;
      void save(KEY, next);
      setLanguage(resolve(next));
      return next;
    });
  }, []);

  const language = choice === null ? null : resolve(choice);
  const value = useMemo(() => (choice === null || language === null ? null : { choice, language, choose }), [choice, language, choose]);
  // the splash screen stays up until the language is known (a few milliseconds)
  if (!value) return null;
  return (
    <LanguageContext.Provider value={value}>
      <Fragment key={value.language}>{children}</Fragment>
    </LanguageContext.Provider>
  );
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
  const done = useRef(false);
  useEffect(() => {
    if (!ready || !navReady || done.current) return;
    done.current = true;
    const to = takePage();
    // a moment later: the navigator has to finish its first page before it takes another
    if (to) setTimeout(() => router.replace(to as Href), 0);
  }, [ready, navReady]);
}
