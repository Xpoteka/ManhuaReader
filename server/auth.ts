/**
 * Accounts and sign-ins.
 *
 * Passwords are hashed with PBKDF2-HMAC-SHA256 (600,000 rounds, random salt) in the same format as
 * ManhuaScraper 2.x (`pbkdf2_sha256$rounds$salt$hash`), so imported accounts keep their passwords.
 * Each sign-in gets a random token; only its SHA-256 is stored. A token lasts a year, and ends with
 * signing out, a new password, or an admin signing the account out.
 */
import { createHash, createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

import { type Db, nowIso } from './db.ts';
import { HttpError } from './http.ts';
import { checkCode, hashRecovery, newRecoveryCodes, newSecret, otpauthUrl } from './totp.ts';
import { msg } from './i18n.ts';

const pbkdf2Async = promisify(pbkdf2);

export const ITERATIONS = { value: 600_000 };
export const MIN_PASSWORD = 8;
export const MAX_USERNAME = 64;
export const SESSION_DAYS = 365;
/** A sign-in unused this long ends (1.5.0). */
export const SESSION_IDLE_DAYS = 90;
export const MAX_FAILURES = 10;
export const LOCKOUT_MS = 15 * 60 * 1000;
/** Wrong passwords for one account before each further try has to wait (1, 2, 4... up to 60 seconds). */
export const ACCOUNT_FREE_FAILURES = 5;
export const ACCOUNT_MAX_WAIT_MS = 60_000;
/** Picture links: how long one works, and when the apps fetch a new one. */
export const MEDIA_TOKEN_HOURS = 48;
/** Security log: kept this long, at most this many entries. */
export const LOG_DAYS = 180;
export const LOG_MAX = 20_000;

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
  /** Two-step sign-in is on (1.5.0). */
  two_factor: boolean;
  totp_secret: string | null;
  totp_pending: string | null;
  totp_step: number | null;
  recovery_codes: string | null;
  /** The language chosen for the apps (1.24.0); null: each device's own. */
  language: string | null;
  /** Their asks are added at once (1.38.0; admins' always are); null follows the server's default. */
  can_download: boolean | null;
};

type Row = Omit<User, 'allow_adult' | 'show_adult' | 'two_factor' | 'can_download'> & { allow_adult: number; show_adult: number | null; can_download: number | null };

function fromRow(r: Row | undefined): User | null {
  if (!r) return null;
  return {
    ...r,
    allow_adult: !!r.allow_adult || r.role === 'admin',
    show_adult: r.show_adult === null ? null : !!r.show_adult,
    two_factor: !!r.totp_secret,
    can_download: r.can_download === null ? null : !!r.can_download,
  };
}

/** A signed-in device. `id` is the start of its token's hash: safe to show, enough to name it. */
export type Session = { id: string; user: User; two_factor: boolean };

export type SessionRow = {
  id: string;
  device: string | null;
  ip: string | null;
  created_at: string;
  last_used_at: string;
  two_factor: boolean;
};

/**
 * Password hashing takes a core for about a third of a second. At most HASH_SLOTS run at once and
 * HASH_QUEUE more wait; anything past that is answered 429 at once, so a flood of sign-ins (wrong
 * names included) can't fill Node's thread pool and stall file reads for everybody else (1.34.0).
 */
export const HASH_LIMITS = { slots: 2, queue: 8 };
let hashing = 0;
const hashWaiting: (() => void)[] = [];

/** Runs `fn` in one of the hashing slots; throws 429 when the line is full. */
export async function inHashSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (hashing >= HASH_LIMITS.slots) {
    if (hashWaiting.length >= HASH_LIMITS.queue) throw new HttpError(429, 'The server is busy checking passwords. Try again in a moment.', { 'Retry-After': '2' });
    await new Promise<void>((go) => hashWaiting.push(go));
  } else hashing++;
  try {
    return await fn();
  } finally {
    const next = hashWaiting.shift();
    if (next) next(); // the slot passes straight on
    else hashing--;
  }
}

/** Passwords being hashed and waiting (the tests). */
export const hashLoad = () => ({ running: hashing, waiting: hashWaiting.length });

export async function hashPassword(password: string, iterations = ITERATIONS.value): Promise<string> {
  const salt = randomBytes(16);
  const digest = await inHashSlot(() => pbkdf2Async(password, salt, iterations, 32, 'sha256'));
  return `pbkdf2_sha256$${iterations}$${salt.toString('hex')}$${digest.toString('hex')}`;
}

export async function checkPassword(password: string, stored: string | null): Promise<boolean> {
  const parts = (stored ?? '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || !/^[0-9a-f]*$/i.test(parts[2]) || !/^[0-9a-f]+$/i.test(parts[3])) return false;
  const want = Buffer.from(parts[3], 'hex');
  const got = await inHashSlot(() => pbkdf2Async(password, Buffer.from(parts[2], 'hex'), iterations, want.length, 'sha256'));
  return got.length === want.length && timingSafeEqual(got, want);
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export function maySeeAdult(u: User): boolean {
  return u.role === 'admin' || u.allow_adult;
}

/** Whether what this user asks for is added without an admin's yes, given the server's default (1.38.0). */
export function downloadsDirectly(u: User, serverDefault: boolean): boolean {
  return u.role === 'admin' || (u.can_download ?? serverDefault);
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
    two_factor: u.two_factor,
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
    if (!name) throw new HttpError(400, msg('Choose a user name'));
    if (name.length > MAX_USERNAME) throw new HttpError(400, msg('User name: at most {MAX_USERNAME} characters', { MAX_USERNAME }));
    return name;
  }

  static checkPassword(password: unknown): string {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new HttpError(400, msg('Password: at least {MIN_PASSWORD} characters', { MIN_PASSWORD }));
    return password;
  }

  private unique(username: string, exceptId?: number): void {
    const other = this.find(username);
    if (other && other.id !== exceptId) throw new HttpError(400, msg('There is already a user called {username}', { username: other.username }));
  }

  async create(opts: { username: unknown; password: unknown; role?: Role; allow_adult?: boolean; can_download?: boolean | null }): Promise<User> {
    const username = Accounts.checkName(opts.username);
    const password = Accounts.checkPassword(opts.password);
    const role = opts.role ?? 'reader';
    if (role !== 'admin' && role !== 'reader') throw new HttpError(400, `Unknown role: ${role}`);
    this.unique(username);
    const hash = await hashPassword(password);
    this.unique(username); // again: hashing took a while
    // show_adult 0: 18+ stays hidden until the reader chooses it, whatever the server's default (1.47.0)
    const r = this.db
      .prepare('INSERT INTO users (username, password_hash, role, allow_adult, show_adult, can_download, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
      .run(username, hash, role, opts.allow_adult || role === 'admin' ? 1 : 0, typeof opts.can_download === 'boolean' ? Number(opts.can_download) : null, nowIso());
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

  async update(id: number, changes: { username?: unknown; password?: unknown; role?: unknown; allow_adult?: unknown; can_download?: unknown; show_adult?: boolean | null; language?: string | null }): Promise<User> {
    const user = this.get(id);
    if (!user) throw new HttpError(404, msg('No such user'));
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
      if (changes.role === 'reader' && user.role === 'admin' && !this.admins(id)) throw new HttpError(400, msg('Keep at least one admin'));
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
    if (changes.can_download !== undefined) {
      // null: back to the server's default
      if (changes.can_download !== null && typeof changes.can_download !== 'boolean') throw new HttpError(400, 'can_download must be true, false or null');
      sets.push('can_download = ?');
      values.push(changes.can_download === null ? null : changes.can_download ? 1 : 0);
    }
    if (changes.show_adult !== undefined) {
      sets.push('show_adult = ?');
      values.push(changes.show_adult === null ? null : changes.show_adult ? 1 : 0);
    }
    if (changes.language !== undefined) {
      sets.push('language = ?');
      values.push(changes.language);
    }
    if (sets.length) this.db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
    return this.get(id)!;
  }

  remove(id: number): void {
    const user = this.get(id);
    if (!user) throw new HttpError(404, msg('No such user'));
    if (user.role === 'admin' && !this.admins(id)) throw new HttpError(400, msg('Keep at least one admin'));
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

  startSession(user: User, device: string | null, opts: { ip?: string | null; twoFactor?: boolean } = {}): { token: string; expires_at: string } {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString();
    this.db
      .prepare('INSERT INTO sessions (token_hash, user_id, device, created_at, last_used_at, expires_at, ip, two_factor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(tokenHash(token), user.id, device ? device.slice(0, 100) : null, now.toISOString(), now.toISOString(), expires, opts.ip ?? null, opts.twoFactor ? 1 : 0);
    return { token, expires_at: expires };
  }

  /** The sign-in of a token, or null. Ends sign-ins that expired or went unused for SESSION_IDLE_DAYS. */
  session(token: string | null, ip: string | null = null): Session | null {
    if (!token) return null;
    const hash = tokenHash(token);
    const row = this.db.prepare('SELECT user_id, expires_at, last_used_at, two_factor, ip FROM sessions WHERE token_hash = ?').get(hash) as
      | { user_id: number; expires_at: string; last_used_at: string; two_factor: number; ip: string | null }
      | undefined;
    if (!row) return null;
    const now = Date.now();
    if (Date.parse(row.expires_at) <= now || now - Date.parse(row.last_used_at) > SESSION_IDLE_DAYS * 86_400_000) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
      return null;
    }
    if (now - Date.parse(row.last_used_at) > 3_600_000 || (ip && ip !== row.ip)) {
      this.db.prepare('UPDATE sessions SET last_used_at = ?, ip = COALESCE(?, ip) WHERE token_hash = ?').run(new Date(now).toISOString(), ip, hash);
    }
    const user = this.get(row.user_id);
    return user ? { id: hash.slice(0, 16), user, two_factor: !!row.two_factor } : null;
  }

  /** The user of a token, or null. */
  sessionUser(token: string | null): User | null {
    return this.session(token)?.user ?? null;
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

  /** The user's signed-in devices, most recently used first. */
  sessions(userId: number): SessionRow[] {
    const rows = this.db
      .prepare('SELECT substr(token_hash, 1, 16) AS id, device, ip, created_at, last_used_at, two_factor FROM sessions WHERE user_id = ? ORDER BY last_used_at DESC')
      .all(userId) as (Omit<SessionRow, 'two_factor'> & { two_factor: number })[];
    return rows.map((r) => ({ ...r, two_factor: !!r.two_factor }));
  }

  /** Ends one of the user's sessions by its id; false when there is no such session. */
  endSessionById(userId: number, id: string): boolean {
    if (!/^[0-9a-f]{16}$/.test(id)) return false;
    const r = this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?').run(userId, id);
    return Number(r.changes) > 0;
  }

  /** Marks a session as signed in with two-step sign-in (it just turned it on). */
  markTwoFactor(token: string | null): void {
    if (token) this.db.prepare('UPDATE sessions SET two_factor = 1 WHERE token_hash = ?').run(tokenHash(token));
  }

  // ---------------------------------------------------------------- picture links

  private mediaSecret(): Buffer {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'media_secret'").get() as { value: string } | undefined;
    if (row?.value) return Buffer.from(row.value, 'base64url');
    const secret = randomBytes(32).toString('base64url');
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('media_secret', ?) ON CONFLICT(key) DO NOTHING").run(secret);
    return this.mediaSecret();
  }

  private mediaSignature(payload: string): string {
    return createHmac('sha256', this.mediaSecret()).update(payload).digest('base64url');
  }

  /**
   * A picture token for a session: works only for pictures and files (`?token=` on GET), for
   * MEDIA_TOKEN_HOURS, and ends with the session. Picture addresses carry it, not the sign-in.
   */
  mediaToken(session: Session, now = Date.now()): { token: string; expires_at: string } {
    const exp = Math.floor(now / 1000) + MEDIA_TOKEN_HOURS * 3600;
    const payload = `m1.${session.user.id}.${exp}.${session.id}`;
    return { token: `${payload}.${this.mediaSignature(payload)}`, expires_at: new Date(exp * 1000).toISOString() };
  }

  static isMediaToken(token: string): boolean {
    return token.startsWith('m1.');
  }

  /** The session behind a picture token, or null (bad signature, expired, or the session ended). */
  mediaSession(token: string, now = Date.now()): Session | null {
    const parts = token.split('.');
    if (parts.length !== 5 || parts[0] !== 'm1') return null;
    const [, userId, exp, id, sig] = parts;
    if (!/^\d+$/.test(userId) || !/^\d+$/.test(exp) || !/^[0-9a-f]{16}$/.test(id)) return null;
    const want = Buffer.from(this.mediaSignature(parts.slice(0, 4).join('.')));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    if (Number(exp) * 1000 <= now) return null;
    const row = this.db
      .prepare('SELECT token_hash, two_factor, expires_at, last_used_at FROM sessions WHERE user_id = ? AND token_hash >= ? AND token_hash < ?')
      .get(Number(userId), id, `${id}g`) as { token_hash: string; two_factor: number; expires_at: string; last_used_at: string } | undefined;
    if (!row || Date.parse(row.expires_at) <= now || now - Date.parse(row.last_used_at) > SESSION_IDLE_DAYS * 86_400_000) return null;
    const user = this.get(Number(userId));
    return user ? { id, user, two_factor: !!row.two_factor } : null;
  }

  // ---------------------------------------------------------------- two-step sign-in

  /** Starts turning two-step sign-in on: a new secret, kept aside until a code confirms it. */
  startTwoFactor(user: User): { secret: string; otpauth_url: string } {
    const secret = newSecret();
    this.db.prepare('UPDATE users SET totp_pending = ? WHERE id = ?').run(secret, user.id);
    return { secret, otpauth_url: otpauthUrl(secret, user.username) };
  }

  /** Turns it on when the code matches the pending secret; returns the recovery codes (shown once). */
  confirmTwoFactor(user: User, code: string): string[] {
    if (!user.totp_pending) throw new HttpError(400, msg('Start again: there is no new secret to confirm'));
    const step = checkCode(user.totp_pending, code, null);
    if (step === null) throw new HttpError(400, msg('That code doesn\'t match. Check the time on your phone and try the newest code.'));
    const codes = newRecoveryCodes();
    this.db
      .prepare('UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_step = ?, recovery_codes = ? WHERE id = ?')
      .run(step, JSON.stringify(codes.map(hashRecovery)), user.id);
    return codes;
  }

  disableTwoFactor(userId: number): void {
    this.db.prepare('UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_step = NULL, recovery_codes = NULL WHERE id = ?').run(userId);
    this.db.prepare('UPDATE sessions SET two_factor = 0 WHERE user_id = ?').run(userId);
  }

  /** Checks a code from the authenticator app, or a recovery code (used up). */
  checkSecondFactor(user: User, code: string): 'code' | 'recovery' | null {
    if (!user.totp_secret) return null;
    const step = checkCode(user.totp_secret, code, user.totp_step);
    if (step !== null) {
      this.db.prepare('UPDATE users SET totp_step = ? WHERE id = ?').run(step, user.id);
      return 'code';
    }
    const hashes = JSON.parse(user.recovery_codes ?? '[]') as string[];
    const h = hashRecovery(code);
    if (code.replace(/[^a-z0-9]/gi, '').length === 8 && hashes.includes(h)) {
      this.db.prepare('UPDATE users SET recovery_codes = ? WHERE id = ?').run(JSON.stringify(hashes.filter((x) => x !== h)), user.id);
      return 'recovery';
    }
    return null;
  }

  /** Replaces the recovery codes; returns the new ones (shown once). */
  newRecoveryCodes(userId: number): string[] {
    const codes = newRecoveryCodes();
    this.db.prepare('UPDATE users SET recovery_codes = ? WHERE id = ?').run(JSON.stringify(codes.map(hashRecovery)), userId);
    return codes;
  }

  recoveryCodesLeft(user: User): number {
    return (JSON.parse(user.recovery_codes ?? '[]') as string[]).length;
  }

  // ---------------------------------------------------------------- security log

  log(event: string, opts: { user?: User | null; username?: string | null; ip?: string | null; detail?: string | null } = {}): void {
    this.db
      .prepare('INSERT INTO security_log (at, user_id, username, ip, event, detail) VALUES (?, ?, ?, ?, ?, ?)')
      .run(nowIso(), opts.user?.id ?? null, (opts.user?.username ?? opts.username ?? null)?.slice(0, 100) ?? null, opts.ip ?? null, event, opts.detail?.slice(0, 500) ?? null);
    if (++this.logWrites % 100 === 0) this.trimLog();
  }

  private logWrites = 0;

  trimLog(): void {
    this.db.prepare('DELETE FROM security_log WHERE at < ?').run(new Date(Date.now() - LOG_DAYS * 86_400_000).toISOString());
    this.db.prepare('DELETE FROM security_log WHERE id <= (SELECT id FROM security_log ORDER BY id DESC LIMIT 1 OFFSET ?)').run(LOG_MAX);
  }

  logEntries(opts: { limit?: number; before?: number | null; userId?: number | null } = {}): {
    id: number;
    at: string;
    user_id: number | null;
    username: string | null;
    ip: string | null;
    event: string;
    detail: string | null;
  }[] {
    const where: string[] = [];
    const args: (number | string)[] = [];
    if (opts.before) {
      where.push('id < ?');
      args.push(opts.before);
    }
    if (opts.userId) {
      where.push('user_id = ?');
      args.push(opts.userId);
    }
    return this.db
      .prepare(`SELECT id, at, user_id, username, ip, event, detail FROM security_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`)
      .all(...args, Math.min(500, Math.max(1, opts.limit ?? 100))) as never;
  }

  // ---------------------------------------------------------------- wrong passwords

  /** Wrong passwords per account (lower-cased name): their times. */
  accountFailures = new Map<string, number[]>();

  private static trim(map: Map<string, number[]>, key: string, now: number): number[] {
    const tries = (map.get(key) ?? []).filter((t) => now - t < LOCKOUT_MS);
    if (tries.length) map.set(key, tries);
    else map.delete(key);
    return tries;
  }

  private static add(map: Map<string, number[]>, key: string, now: number): void {
    // Forget the oldest addresses rather than everything, so a flood of addresses can't wipe the counts.
    while (map.size >= 10_000) map.delete(map.keys().next().value as string);
    const tries = map.get(key) ?? [];
    map.delete(key); // re-insert: newest last
    map.set(key, [...tries, now]);
  }

  /** Milliseconds this address must wait before trying again (0: go ahead). */
  lockedOut(ip: string, now = Date.now()): number {
    const tries = Accounts.trim(this.failures, ip, now);
    return tries.length >= MAX_FAILURES ? LOCKOUT_MS - (now - tries[0]) : 0;
  }

  /**
   * Milliseconds before this account may be tried again: after ACCOUNT_FREE_FAILURES wrong passwords
   * each try waits longer (1 s, 2 s, 4 s... at most a minute) from whatever address it comes. Never a
   * hard lock, so a stranger can slow an account down but not lock its owner out.
   */
  accountWait(username: string, now = Date.now()): number {
    const tries = Accounts.trim(this.accountFailures, username.trim().toLowerCase(), now);
    if (tries.length < ACCOUNT_FREE_FAILURES) return 0;
    const wait = Math.min(ACCOUNT_MAX_WAIT_MS, 1000 * 2 ** (tries.length - ACCOUNT_FREE_FAILURES));
    return Math.max(0, wait - (now - tries[tries.length - 1]));
  }

  /**
   * Counts a password (or two-step code) try before it is checked, so that tries sent at once can't all
   * pass the lockout while the slow check runs (1.34.0). Throws 429 when this address or account has to
   * wait. The try stays counted as a wrong one unless `undo()` (the password was right but a code is
   * still missing) or `succeeded()` takes it back.
   */
  attempt(ip: string, username: string | null = null, now = Date.now()): { undo: () => void } {
    const wait = Math.max(this.lockedOut(ip, now), username ? this.accountWait(username, now) : 0);
    if (wait) {
      const s = Math.ceil(wait / 1000);
      throw new HttpError(
        429,
        s >= 60
          ? msg('Too many wrong passwords. Try again in {n} minutes.', { n: Math.max(1, Math.round(s / 60)) })
          : msg('Too many wrong passwords. Try again in {n} seconds.', { n: s }),
        { 'Retry-After': String(s) },
      );
    }
    this.failed(ip, username, now);
    const name = username?.trim().toLowerCase() ?? '';
    return {
      undo: () => {
        Accounts.drop(this.failures, ip, now);
        if (name) Accounts.drop(this.accountFailures, name, now);
      },
    };
  }

  private static drop(map: Map<string, number[]>, key: string, at: number): void {
    const tries = map.get(key);
    if (!tries) return;
    const i = tries.lastIndexOf(at);
    if (i >= 0) tries.splice(i, 1);
    if (!tries.length) map.delete(key);
  }

  failed(ip: string, username: string | null = null, now = Date.now()): void {
    Accounts.add(this.failures, ip, now);
    if (username?.trim()) Accounts.add(this.accountFailures, username.trim().toLowerCase(), now);
  }

  succeeded(ip: string, username: string | null = null): void {
    this.failures.delete(ip);
    if (username) this.accountFailures.delete(username.trim().toLowerCase());
  }
}
