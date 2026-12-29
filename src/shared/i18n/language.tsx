/**
 * The app's language (1.24.0): the device's own by default, or the one the reader chose in Settings, which
 * goes with their account (GET/PUT /api/me `language`) and is kept on the device too, so the app opens in
 * it before it has signed in.
 *
 * Choosing another language changes the texts where they stand (1.48.0): every component that shows texts
 * listens to `LanguageStamp` (stamp.ts, compilerRuntime.js) and draws again, and nothing is thrown away, so
 * scroll places, typed text, open sheets and the way back stay, and a book keeps playing.
 */
import { getLocales } from 'expo-localization';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { ensureLanguage, isLanguage, language as currentLanguage, pickLanguage, setLanguage, SOURCE_LANGUAGE } from './i18n';
import { LanguageStamp } from './stamp';
import { languageChanged } from '@/shared/api/cache';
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
  /** False while the initial choice and its catalog chunk are still loading from storage/disk. */
  loaded: boolean;
  /** Switches the app (and keeps the choice on this device). The caller tells the server first. */
  choose: (choice: LanguageChoice) => void;
};

const LanguageContext = createContext<LanguageValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState<LanguageChoice | null>(null);
  const latest = useRef<LanguageChoice | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const c = await loadRaw<LanguageChoice>(KEY, AUTO);
      const pick = typeof c === 'string' ? c : AUTO;
      const target = resolve(pick);
      await ensureLanguage(target);
      if (!live) return;
      setLanguage(target);
      setChoice(pick);
    })();
    return () => {
      live = false;
    };
  }, []);

  const choose = useCallback((c: LanguageChoice) => {
    latest.current = c;
    void save(KEY, c);
    const target = resolve(c);
    void ensureLanguage(target).then(() => {
      if (latest.current !== c) return; // another one was chosen while this one loaded
      if (target !== currentLanguage()) {
        setLanguage(target);
        languageChanged();
      }
      setChoice(c);
    });
  }, []);

  const loaded = choice !== null;
  const resolvedChoice = choice ?? AUTO;
  const language = loaded ? resolve(resolvedChoice) : SOURCE_LANGUAGE;
  const value = useMemo<LanguageValue>(
    () => ({ choice: resolvedChoice, language, loaded, choose }),
    [resolvedChoice, language, loaded, choose],
  );
  // Render children immediately so SessionProvider, PrefsProvider, and DownloadsProvider read storage in parallel;
  // Navigation holds the splash screen until `loaded` is true.
  return (
    <LanguageContext.Provider value={value}>
      <LanguageStamp.Provider value={language}>{children}</LanguageStamp.Provider>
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
  const { choice, loaded, choose } = useLanguage();
  const account = me?.language;
  useEffect(() => {
    if (!loaded || account === undefined || !me) return;
    const wanted = account && isLanguage(account) ? account : AUTO;
    if (wanted !== choice) choose(wanted);
  }, [loaded, account, me, choice, choose]);
}
