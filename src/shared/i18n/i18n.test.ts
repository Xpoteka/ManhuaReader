import { afterEach, describe, expect, it } from 'vitest';

import { ensureLanguage, isLanguage, LANGUAGES, pickLanguage, setLanguage, SOURCE_LANGUAGE, t, tn } from './i18n';

afterEach(() => {
  setLanguage(SOURCE_LANGUAGE);
});

describe('i18n lazy catalog loading and language discovery', () => {
  it('lists English first followed by all discovered languages sorted by native name', () => {
    expect(LANGUAGES[0]).toEqual({ code: 'en', name: 'English' });
    expect(LANGUAGES.map((l) => l.code).sort()).toEqual(['de', 'en', 'es', 'fr', 'it', 'pt', 'ru']);
    expect(LANGUAGES.find((l) => l.code === 'de')?.name).toBe('Deutsch');
    expect(LANGUAGES.find((l) => l.code === 'ru')?.name).toBe('Русский');
  });

  it('validates and picks device languages synchronously and loads catalogs via ensureLanguage', async () => {
    expect(isLanguage('de')).toBe(true);
    expect(isLanguage('xx')).toBe(false);
    expect(pickLanguage(['fr-FR', 'en-GB'])).toBe('fr');
    expect(pickLanguage(['ja-JP'])).toBe('en');

    await ensureLanguage('de');
    setLanguage('de');
    expect(t('Settings')).toBe('Einstellungen');

    await ensureLanguage('ru');
    setLanguage('ru');
    expect(tn('{n} chapters', 3)).toBe('3 главы');
  });
});
