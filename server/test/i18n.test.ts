/** 1.24.0: the app in seven languages. Server messages follow Accept-Language; each reader's choice is kept. */
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import { check } from '../../scripts/i18n.mts';
import { chapterWords, languages, tr, trn } from '../i18n.ts';
import { otherDescriptions } from '../metadata.ts';
import { type Reader, readerServer, twoUsers } from './helpers.ts';

let r: Reader | null = null;
afterEach(async () => {
  await r?.close();
  r = null;
});

describe('language files', () => {
  test('every text in the code is in en.json, and every language keeps its placeholders', () => {
    assert.deepEqual(check(), []);
  });

  test('the seven languages are there', () => {
    assert.deepEqual(languages().sort(), ['de', 'en', 'es', 'fr', 'it', 'pt', 'ru']);
  });

  test('plural forms follow each language', () => {
    assert.equal(trn('en', '{n} chapters', 1), '1 chapter');
    assert.equal(trn('en', '{n} chapters', 3), '3 chapters');
    assert.equal(trn('fr', '{n} chapters', 0), '0 chapitre');
    assert.equal(trn('ru', '{n} chapters', 1), '1 глава');
    assert.equal(trn('ru', '{n} chapters', 3), '3 главы');
    assert.equal(trn('ru', '{n} chapters', 5), '5 глав');
    assert.equal(trn('ru', '{n} chapters', 21), '21 глава');
    assert.equal(trn('ru', '{n} chapters', 12), '12 глав');
  });

  test('a text no language has stays English, and an unknown language falls back to English', () => {
    assert.equal(tr('de', 'Not a text anyone wrote'), 'Not a text anyone wrote');
    assert.equal(tr('xx', 'Settings'), 'Settings');
    assert.equal(tr('de', 'Settings'), 'Einstellungen');
  });

  test('chapter labels are said in the language', () => {
    const replace = chapterWords('de');
    assert.ok(replace);
    assert.equal(replace!('label', 'Chapter 12'), 'Kapitel 12');
    assert.equal(chapterWords('en'), undefined);
  });

  test("a series' description is kept in each of the app's languages MangaDex has (1.25.1)", () => {
    const kept = otherDescriptions({ en: 'English', de: 'Deutsch<br>Text', 'pt-br': 'Brasil', ja: '日本語', ru: '', 'es-la': 'Latino', es: 'España' });
    assert.deepEqual(kept, { de: 'Deutsch\nText', pt: 'Brasil', es: 'España' });
    assert.equal(otherDescriptions({ en: 'Only English' }), undefined);
    assert.equal(otherDescriptions(null), undefined);
  });
});

describe('the server speaks the reader language', () => {
  test('errors follow Accept-Language', async () => {
    r = await readerServer();
    await twoUsers(r);
    const de = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'wrong' }, headers: { 'Accept-Language': 'de-DE,de;q=0.9' } });
    assert.equal(de.status, 401);
    assert.equal(de.body.detail, 'Falscher Benutzername oder falsches Passwort');
    const en = await r.call('POST', '/api/login', { body: { username: 'alice', password: 'wrong' } });
    assert.equal(en.body.detail, 'Wrong user name or password');
  });

  test('each reader keeps their own language; null goes back to the device language', async () => {
    r = await readerServer();
    const { reader } = await twoUsers(r);
    assert.equal((await r.call('GET', '/api/me', { token: reader })).body.language, null);
    assert.equal((await r.call('PUT', '/api/me', { token: reader, body: { language: 'ru' } })).status, 200);
    assert.equal((await r.call('GET', '/api/me', { token: reader })).body.language, 'ru');
    assert.equal((await r.call('PUT', '/api/me', { token: reader, body: { language: 'xx' } })).status, 400);
    assert.equal((await r.call('PUT', '/api/me', { token: reader, body: { language: null } })).status, 200);
    assert.equal((await r.call('GET', '/api/me', { token: reader })).body.language, null);
  });
});
