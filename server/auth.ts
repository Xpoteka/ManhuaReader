/**
 * Accounts and sign-ins.
 *
 * Passwords are hashed with PBKDF2-HMAC-SHA256 (600,000 rounds, random salt) in the same format as
 * ManhuaScraper 2.x (`pbkdf2_sha256$rounds$salt$hash`), so imported accounts keep their passwords.
 * Each sign-in gets a random token; only its SHA-256 is stored. A token lasts a year, and ends with
 * signing out, a new password, or an admin signing the account out.
 */
import { createHash, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

import { type Db, nowIso } from './db.ts';
import { HttpError } from './http.ts';

const pbkdf2Async = promisify(pbkdf2);

export const ITERATIONS = { value: 600_000 };
export const MIN_PASSWORD = 8;
export const MAX_USERNAME = 64;
export const SESSION_DAYS = 365;
export const MAX_FAILURES = 10;
export const LOCKOUT_MS = 15 * 60 * 1000;

export type Role = 'admin' | 'reader';

export type User = {
  id: number;
  username: string;
  password_hash: string | null;
  role: Role;
  /** May see 18+ series (admins always may). */
  allow_adult: boolean;
  /** Their own choice; null follows the server's default. */
  show_adult: boolean | null;
  created_at: string;
  imported_from: number | null;
};

type Row = Omit<User, 'allow_adult' | 'show_adult'> & { allow_adult: number; show_adult: number | null };

function fromRow(r: Row | undefined): User | null {
  if (!r) return null;
  return { ...r, allow_adult: !!r.allow_adult || r.role === 'admin', show_adult: r.show_adult === null ? null : !!r.show_adult };
}

export async function hashPassword(password: string, iterations = ITERATIONS.value): Promise<string> {
  const salt = randomBytes(16);
  const digest = await pbkdf2Async(password, salt, iterations, 32, 'sha256');
  return `pbkdf2_sha256$${iterations}$${salt.toString('hex')}$${digest.toString('hex')}`;
}

export async function checkPassword(password: string, stored: string | null): Promise<boolean> {
  const parts = (stored ?? '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || !/^[0-9a-f]*$/i.test(parts[2]) || !/^[0-9a-f]+$/i.test(parts[3])) return false;
  const want = Buffer.from(parts[3], 'hex');
  const got = await pbkdf2Async(password, Buffer.from(parts[2], 'hex'), iterations, want.length, 'sha256');
  return got.length === want.length && timingSafeEqual(got, want);
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export function maySeeAdult(u: User): boolean {
  return u.role === 'admin' || u.allow_adult;
}

/** Whether 18+ series are hidden for this user, given the server's default. */
export function hidesAdult(u: User, serverShows: boolean): boolean {
  if (!maySeeAdult(u)) return true;
  return !(u.show_adult ?? serverShows);
}

export function publicUser(u: User) {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    admin: u.role === 'admin',
    allow_adult: maySeeAdult(u),
    show_adult: u.show_adult,
    has_password: !!u.password_hash,
    created_at: u.created_at,
    imported: u.imported_from !== null,
  };
}

export class Accounts {
  db: Db;
  failures = new Map<string, number[]>();
  constructor(db: Db) {
    this.db = db;
  }

  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n);
  }

  all(): User[] {
    return (this.db.prepare('SELECT * FROM users ORDER BY id').all() as Row[]).map((r) => fromRow(r)!);
  }

  get(id: number): User | null {
    return fromRow(this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined);
  }

  find(username: string): User | null {
    return fromRow(this.db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim()) as Row | undefined);
  }

  static checkName(username: unknown): string {
    const name = typeof username === 'string' ? username.trim() : '';
    if (!name) throw new HttpError(400, 'Choose a user name');
    if (name.length > MAX_USERNAME) throw new HttpError(400, `User name: at most ${MAX_USERNAME} characters`);
    return name;
  }

  static checkPassword(password: unknown): string {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new HttpError(400, `Password: at least ${MIN_PASSWORD} characters`);
    return password;
  }

  private unique(username: string, exceptId?: number): void {
    const other = this.find(username);
    if (other && other.id !== exceptId) throw new HttpError(400, `There is already a user called ${other.username}`);
  }

  async create(opts: { username: unknown; password: unknown; role?: Role; allow_adult?: boolean }): Promise<User> {
    const username = Accounts.checkName(opts.username);
    const password = Accounts.checkPassword(opts.password);
    const role = opts.role ?? 'reader';
    if (role !== 'admin' && role !== 'reader') throw new HttpError(400, `Unknown role: ${role}`);
    this.unique(username);
    const hash = await hashPassword(password);
    this.unique(username); // again: hashing took a while
    const r = this.db
      .prepare('INSERT INTO users (username, password_hash, role, allow_adult, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(username, hash, role, opts.allow_adult || role === 'admin' ? 1 : 0, nowIso());
    return this.get(Number(r.lastInsertRowid))!;
  }

  /** An account from ManhuaScraper 2.x, with the password hash it had there. */
  insertImported(u: { username: string; password_hash: string | null; role: Role; allow_adult: boolean; show_adult: boolean | null; created_at: string | null; imported_from: number }): User {
    const r = this.db
      .prepare('INSERT INTO users (username, password_hash, role, allow_adult, show_adult, created_at, imported_from) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(u.username, u.password_hash, u.role, u.allow_adult || u.role === 'admin' ? 1 : 0, u.show_adult === null ? null : u.show_adult ? 1 : 0, u.created_at ?? nowIso(), u.imported_from);
    return this.get(Number(r.lastInsertRowid))!;
  }

  private admins(exceptId: number): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND password_hash IS NOT NULL AND id != ?").get(exceptId) as { n: number }).n);
  }

  async update(id: number, changes: { username?: unknown; password?: unknown; role?: unknown; allow_adult?: unknown; show_adult?: boolean | null }): Promise<User> {
    const user = this.get(id);
    if (!user) throw new HttpError(404, 'No such user');
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (changes.username !== undefined && changes.username !== null) {
      const name = Accounts.checkName(changes.username);
      this.unique(name, id);
      sets.push('username = ?');
      values.push(name);
    }
    if (changes.password !== undefined && changes.password !== null && changes.password !== '') {
      sets.push('password_hash = ?');
      values.push(await hashPassword(Accounts.checkPassword(changes.password)));
    }
    let role = user.role;
    if (changes.role !== undefined && changes.role !== null) {
      if (changes.role !== 'admin' && changes.role !== 'reader') throw new HttpError(400, `Unknown role: ${String(changes.role)}`);
      if (changes.role === 'reader' && user.role === 'admin' && !this.admins(id)) throw new HttpError(400, 'Keep at least one admin');
      role = changes.role;
      sets.push('role = ?');
      values.push(role);
    }
    if (changes.allow_adult !== undefined && changes.allow_adult !== null) {
      if (typeof changes.allow_adult !== 'boolean') throw new HttpError(400, 'allow_adult must be true or false');
      sets.push('allow_adult = ?');
      values.push(changes.allow_adult ? 1 : 0);
    }
    if (role === 'admin') sets.push('allow_adult = 1');
    if (changes.show_adult !== undefined) {
      sets.push('show_adult = ?');
      values.push(changes.show_adult === null ? null : changes.show_adult ? 1 : 0);
    }
    if (sets.length) this.db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
    return this.get(id)!;
  }

  remove(id: number): void {
    const user = this.get(id);
    if (!user) throw new HttpError(404, 'No such user');
    if (user.role === 'admin' && !this.admins(id)) throw new HttpError(400, 'Keep at least one admin');
    this.db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }

  /** The account these credentials belong to, or null. Takes as long for an unknown name. */
  async verify(username: string, password: string): Promise<User | null> {
    const user = this.find(username ?? '');
    const stored = user?.password_hash ?? `pbkdf2_sha256$${ITERATIONS.value}$00$${'0'.repeat(64)}`;
    const ok = await checkPassword(password ?? '', stored);
    return ok && user?.password_hash ? user : null;
  }

  // ---------------------------------------------------------------- sessions

  startSession(user: User, device: string | null): { token: string; expires_at: string } {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString();
    this.db
      .prepare('INSERT INTO sessions (token_hash, user_id, device, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(tokenHash(token), user.id, device ? device.slice(0, 100) : null, now.toISOString(), now.toISOString(), expires);
    return { token, expires_at: expires };
  }

  /** The user of a token, or null. */
  sessionUser(token: string | null): User | null {
    if (!token) return null;
    const hash = tokenHash(token);
    const row = this.db.prepare('SELECT user_id, expires_at, last_used_at FROM sessions WHERE token_hash = ?').get(hash) as
      | { user_id: number; expires_at: string; last_used_at: string }
      | undefined;
    if (!row) return null;
    const now = Date.now();
    if (Date.parse(row.expires_at) <= now) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
      return null;
    }
    if (now - Date.parse(row.last_used_at) > 3_600_000) {
      this.db.prepare('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?').run(new Date(now).toISOString(), hash);
    }
    return this.get(row.user_id);
  }

  endSession(token: string | null): void {
    if (token) this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
  }

  /** Ends the user's sessions, except `keepToken`'s. */
  endSessions(userId: number, keepToken: string | null = null): void {
    this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, keepToken ? tokenHash(keepToken) : '');
  }

  sessionCount(userId: number): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(userId) as { n: number }).n);
  }

  // ---------------------------------------------------------------- wrong passwords

  /** Milliseconds this address must wait before trying again (0: go ahead). */
  lockedOut(ip: string, now = Date.now()): number {
    const tries = (this.failures.get(ip) ?? []).filter((t) => now - t < LOCKOUT_MS);
    this.failures.set(ip, tries);
    return tries.length >= MAX_FAILURES ? LOCKOUT_MS - (now - tries[0]) : 0;
  }

  failed(ip: string, now = Date.now()): void {
    if (this.failures.size > 10_000) this.failures.clear();
    this.failures.set(ip, [...(this.failures.get(ip) ?? []), now]);
  }

  succeeded(ip: string): void {
    this.failures.delete(ip);
  }
}
