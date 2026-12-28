/** The ManhuaReader API from the tests, as the admin "reader" (from the 0.9 database e2e/seed.mts makes). */
import { createHmac } from 'node:crypto';

/** ManhuaReader's own server, which also serves the web app. */
export const API = `http://localhost:${process.env.E2E_PORT ?? 8788}`;

let adminToken: string | null = null;

/** Signs in through the API and returns the token (a new sign-in, as a device would). */
export async function login(username = 'reader', password = 'reader-pass'): Promise<string> {
  const res = await fetch(`${API}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, device: 'e2e' }),
  });
  if (!res.ok) throw new Error(`login: ${res.status} ${await res.text()}`);
  return (await res.json()).token;
}

export async function api(path: string, init: { method?: string; body?: unknown } = {}) {
  adminToken ??= await login();
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

/**
 * Puts the seeded server back as every test expects it: 18+ shown, nothing read, every series in
 * My library (a test that needs otherwise says so). Runs before each test (fixtures.ts).
 */
export async function resetState(): Promise<void> {
  await api('/api/settings', { method: 'PUT', body: { show_adult_default: true, can_download_default: false } });
  await api('/api/me', { method: 'PUT', body: { reset_show_adult: true } });
  for (const s of await api('/api/library')) {
    await api('/api/progress', { method: 'POST', body: { series_id: s.id, read: false } });
    await api(`/api/shelf/${s.id}`, { method: 'PUT' });
  }
}

/** A fresh reader account "alice" (removed first if an earlier run left it). */
export async function freshReader(allowAdult = false): Promise<number> {
  for (const u of await api('/api/users')) if (u.username === 'alice') await api(`/api/users/${u.id}`, { method: 'DELETE' });
  return (await api('/api/users', { method: 'POST', body: { username: 'alice', password: 'alice-pass', allow_adult: allowAdult } })).id;
}

/** The 6-digit code an authenticator app shows for a base32 secret (RFC 6238), `ahead` steps of 30 s from now. */
export function totp(secret: string, ahead = 0): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/\s/g, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead));
  const mac = createHmac('sha1', key).update(counter).digest();
  const o = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
