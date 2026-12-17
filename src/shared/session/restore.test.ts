import { describe, expect, it, vi } from 'vitest';

import { restoreSession, type RestoreDeps } from './restore';

const deps = (changes: Partial<RestoreDeps> = {}): RestoreDeps => ({
  loadAccount: async () => ({ server: 'http://nas', username: 'Ann', role: 'reader', signedIn: true }),
  loadToken: async () => 'tok',
  loadMedia: async () => JSON.stringify({ server: 'http://nas', token: 'm', expires_at: new Date(Date.now() + 86_400_000).toISOString() }),
  webDefault: async () => ({ server: '', sameOrigin: false }),
  switchOwner: vi.fn(async () => {}),
  ...changes,
});

describe('restoreSession', () => {
  it('signs back in with what was kept', async () => {
    const d = deps();
    const r = await restoreSession(d);
    expect(r.status).toBe('signedIn');
    expect(r.account).toEqual({ server: 'http://nas', username: 'Ann', role: 'reader' });
    expect(r.token).toBe('tok');
    expect(r.media).toMatchObject({ token: 'm' });
    expect(r.suggestedServer).toBe('http://nas');
    expect(d.switchOwner).toHaveBeenCalledWith('http://nas|ann');
  });

  it('is signed out when the last session was signed out', async () => {
    const r = await restoreSession(deps({ loadAccount: async () => ({ server: 'http://nas', username: 'Ann', signedIn: false }) }));
    expect(r).toMatchObject({ status: 'signedOut', account: null, suggestedServer: 'http://nas' });
  });

  it('keeps the last-known account when putting waiting progress aside fails', async () => {
    const r = await restoreSession(deps({ switchOwner: async () => Promise.reject(new Error('disk full')) }));
    expect(r.status).toBe('signedIn');
    expect(r.account?.username).toBe('Ann');
  });

  it('falls back to signed out, never stays loading, when reading storage fails', async () => {
    const r = await restoreSession(deps({ loadAccount: async () => Promise.reject(new Error('storage broken')) }));
    expect(r).toMatchObject({ status: 'signedOut', account: null });
    const noToken = await restoreSession(deps({ loadToken: async () => Promise.reject(new Error('keychain')) }));
    expect(noToken).toMatchObject({ status: 'signedOut', suggestedServer: 'http://nas' });
  });

  it('drops a picture token for another server, an old one or one that does not parse', async () => {
    const other = await restoreSession(deps({ loadMedia: async () => JSON.stringify({ server: 'http://x', token: 'm', expires_at: '2999-01-01' }) }));
    expect(other.media).toBeNull();
    const old = await restoreSession(deps({ loadMedia: async () => JSON.stringify({ server: 'http://nas', token: 'm', expires_at: '2000-01-01' }) }));
    expect(old.media).toBeNull();
    const junk = await restoreSession(deps({ loadMedia: async () => '{nope' }));
    expect(junk.media).toBeNull();
  });

  it('suggests the web app’s own server', async () => {
    const r = await restoreSession(deps({ webDefault: async () => ({ server: 'https://me.example', sameOrigin: true }) }));
    expect(r).toMatchObject({ sameOrigin: true, suggestedServer: 'https://me.example' });
  });
});
