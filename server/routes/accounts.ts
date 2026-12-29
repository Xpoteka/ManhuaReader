/**
 * The server's own facts, the first account, signing in and out, and each reader's own account: name,
 * password, 18+ choice, language, devices and two-step sign-in.
 */
import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import { type Accounts, maySeeAdult, MEDIA_TOKEN_HOURS, MIN_PASSWORD, publicUser, type Session, type User } from '../auth.ts';
import { bookShelf } from '../bookroutes.ts';
import type { Books } from '../books.ts';
import type { Chaptarr } from '../chaptarr.ts';
import type { Db } from '../db.ts';
import { bool, type Ctx, HttpError, readJson, type Router, str } from '../http.ts';
import { isLanguage, languages, msg } from '../i18n.ts';
import type { Library } from '../library.ts';
import { readingStats as readerTotals, shelfIds } from '../reading.ts';
import type { Scraper } from '../scraper.ts';
import { seriesAccess } from './shared.ts';

function deviceName(req: IncomingMessage, given: unknown): string | null {
  if (typeof given === 'string' && given.trim()) return given.trim();
  return (req.headers['user-agent'] ?? '').slice(0, 100) || null;
}

export type AccountDeps = {
  db: Db;
  version: string;
  /** No console messages (the tests). */
  quiet?: boolean;
  accounts: Accounts;
  scraper: Scraper;
  books: Books;
  chaptarr: Chaptarr;
  hides: (u: User) => boolean;
  showAdultDefault: () => boolean;
  adminHere: (session: Session, home: boolean) => boolean;
  library: Library;
};

/** Registers the routes; gives back the setup code while there is no account (null after). */
export function accountRoutes(router: Router, deps: AccountDeps): { setupCode: () => string | null } {
  const { db, version, accounts, scraper, books, chaptarr, hides, showAdultDefault, adminHere } = deps;
  const { visibleSeries } = seriesAccess(deps.library, hides);

  // ------------------------------------------------------------------ server, setup, sign-in

  /**
   * While there is no account, the first one can be made from the home network, or from anywhere
   * with this code (printed in the server's log), so a stranger can't claim an empty server.
   */
  let setupCode: string | null = null;
  function ensureSetupCode(): void {
    if (accounts.count() || setupCode) return;
    setupCode = randomBytes(6).toString('hex');
    if (!deps.quiet) console.log(`ManhuaReader has no account yet. From outside your home network, create the first one with the setup code ${setupCode}`);
  }
  ensureSetupCode();

  router.get('/api/server', 'open', async (ctx) => {
    const user = accounts.sessionUser(ctx.token);
    return {
      app: 'ManhuaReader',
      version,
      setup_required: accounts.count() === 0,
      /** The first account needs the setup code from the server's log (not on the home network). */
      setup_code_required: accounts.count() === 0 && !ctx.origin.home,
      authenticated: !!user,
      min_password: MIN_PASSWORD,
      /** Pictures load with a picture token (GET /api/media-token), not the sign-in. */
      media_tokens: true,
      two_factor: true,
    };
  });

  /** A new sign-in, with the picture token that goes with it. */
  function signedIn(ctx: Ctx, user: User, device: unknown, twoFactor: boolean) {
    const s = accounts.startSession(user, deviceName(ctx.req, device), { ip: ctx.ip, twoFactor });
    const session = accounts.session(s.token)!;
    const media = accounts.mediaToken(session);
    return { token: s.token, expires_at: s.expires_at, media_token: media.token, media_expires_at: media.expires_at };
  }

  router.post('/api/setup', 'open', async (ctx) => {
    const body = await readJson(ctx.req);
    if (accounts.count()) throw new HttpError(409, msg('There are accounts already. Sign in instead.'));
    if (!ctx.origin.home) {
      ensureSetupCode();
      const counted = accounts.attempt(ctx.ip);
      const given = typeof body.setup_code === 'string' ? body.setup_code.trim().toLowerCase() : '';
      if (!given || !setupCode || given !== setupCode) {
        throw new HttpError(
          403,
          given
            ? msg('Wrong setup code. It is in the ManhuaReader server log.')
            : msg('Create the first account from your home network, or enter the setup code from the ManhuaReader server\'s log.'),
          {},
          { setup_code_required: true },
        );
      }
      counted.undo();
    }
    const user = await accounts.create({ username: body.username, password: body.password, role: 'admin', allow_adult: true });
    if (accounts.count() > 1) {
      accounts.remove(user.id); // two first admins at once: keep the other
      throw new HttpError(409, msg('There are accounts already. Sign in instead.'));
    }
    setupCode = null;
    accounts.log('setup', { user, ip: ctx.ip, detail: ctx.origin.home ? 'home network' : 'setup code' });
    return { ...signedIn(ctx, user, body.device, false), user: publicUser(user), version };
  });

  /** Checks a password whose try is counted already; a server too busy to check it doesn't count as a wrong one. */
  async function verifyCounted(counted: { undo: () => void }, name: string, password: unknown): Promise<User | null> {
    try {
      return await accounts.verify(name, String(password ?? ''));
    } catch (e) {
      counted.undo();
      throw e;
    }
  }

  router.post('/api/login', 'open', async (ctx) => {
    const body = await readJson(ctx.req);
    const name = String(body.username ?? '');
    if (!accounts.count()) throw new HttpError(409, msg('Create the first account first.'));
    // counted before the slow check, so tries sent at once can't all slip past the lockout
    const counted = accounts.attempt(ctx.ip, name);
    const user = await verifyCounted(counted, name, body.password);
    if (!user) {
      accounts.log('login_failed', { username: name.slice(0, 64), ip: ctx.ip, user: accounts.find(name) });
      throw new HttpError(401, msg('Wrong user name or password'));
    }
    let twoFactor = false;
    if (user.two_factor) {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!code) {
        counted.undo(); // the password was right: the apps ask for the code next
        throw new HttpError(401, msg('Enter the code from your authenticator app'), {}, { two_factor_required: true });
      }
      const how = accounts.checkSecondFactor(user, code);
      if (!how) {
        accounts.log('login_failed', { user, ip: ctx.ip, detail: 'wrong two-step code' });
        throw new HttpError(401, msg('That code doesn\'t match. Use the newest code, or a recovery code.'), {}, { two_factor_required: true });
      }
      twoFactor = true;
      if (how === 'recovery') accounts.log('recovery_code_used', { user, ip: ctx.ip, detail: `${accounts.recoveryCodesLeft(accounts.get(user.id)!)} left` });
    }
    accounts.succeeded(ctx.ip, name);
    const s = signedIn(ctx, user, body.device, twoFactor);
    accounts.log('login', { user, ip: ctx.ip, detail: deviceName(ctx.req, body.device) });
    return { ...s, username: user.username, user_id: user.id, role: user.role, two_factor: user.two_factor, version };
  });

  router.post('/api/logout', 'user', (ctx) => {
    accounts.endSession(ctx.token);
    return { ok: true };
  });

  /** A fresh picture token for this sign-in (the apps fetch one a day). */
  router.get('/api/media-token', 'user', (ctx) => ({ ...accounts.mediaToken(ctx.session), hours: MEDIA_TOKEN_HOURS }));

  const meJson = (u: User, session?: Session, home = false) => ({
    ...publicUser(u),
    version,
    show_adult: !hides(u),
    show_adult_choice: u.show_adult,
    server_shows_adult: showAdultDefault(),
    can_change_password: true,
    /** ManhuaScraper is connected: requests and the release calendar are there. */
    scraper: scraper.configured,
    /** How many books and audiobooks this account can see (0 and 0: the apps hide Books). */
    books: bookCounts(u),
    /** Series and books in their library (1.50.0): with something in it, the Calendar starts with that. */
    on_shelf: shelfIds(db, u.id).size + bookShelf(db, u.id).size,
    /** Chaptarr is connected: upcoming books on the Calendar. */
    chaptarr: chaptarr.configured,
    recovery_codes_left: u.two_factor ? accounts.recoveryCodesLeft(u) : null,
    /** Admin pages work from where this request came from (home network, or two-step sign-in). */
    admin_here: u.role === 'admin' && !!session && adminHere(session, home),
    home_network: home,
    /** The language this reader chose for the apps (1.24.0); null: each device's own. */
    language: u.language ?? null,
  });
  function bookCounts(u: User) {
    const list = books.all().filter((b) => !(b.adult && hides(u)));
    return { ebooks: list.filter((b) => b.kind === 'ebook').length, audiobooks: list.filter((b) => b.kind === 'audiobook').length };
  }

  router.get('/api/me', 'user', (ctx) => meJson(ctx.user, ctx.session, ctx.origin.home));

  router.put('/api/me', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    let u = ctx.user;
    const out: Record<string, unknown> = {};
    const show = bool(body.show_adult, 'show_adult');
    if (body.reset_show_adult === true || show !== undefined) {
      if (show && !maySeeAdult(u)) throw new HttpError(403, msg('An admin has not allowed 18+ series for this account'));
      u = await accounts.update(u.id, { show_adult: body.reset_show_adult === true ? null : show });
    }
    if (body.language !== undefined) {
      if (body.language !== null && !isLanguage(body.language)) throw new HttpError(400, `language is null or one of ${languages().join(', ')}`);
      u = await accounts.update(u.id, { language: body.language });
    }
    const username = str(body.username, 'username', { optional: true });
    const password = str(body.password, 'password', { optional: true });
    if (username || password) {
      // a wrong current password counts like a wrong sign-in (1.34.0)
      await checkCurrentPassword(ctx, body.current_password);
      const before = u.username;
      u = await accounts.update(u.id, { username: username || undefined, password: password || undefined });
      if (username && username !== before) accounts.log('username_changed', { user: u, ip: ctx.ip, detail: `${before} → ${u.username}` });
      if (password) {
        accounts.endSessions(u.id); // every device, this one too: it gets a new token
        Object.assign(out, signedIn(ctx, u, body.device, ctx.session.two_factor));
        accounts.log('password_changed', { user: u, ip: ctx.ip });
      }
    }
    return { ...meJson(u, ctx.session, ctx.origin.home), ...out };
  });

  // ------------------------------------------------------------------ own devices and two-step sign-in

  /** This reader's totals (1.31.0): the apps' cultivation realm. */
  router.get('/api/me/stats', 'user', (ctx) => readerTotals(db, ctx.user.id, visibleSeries(ctx.user)));

  router.get('/api/me/sessions', 'user', (ctx) => accounts.sessions(ctx.user.id).map((s) => ({ ...s, current: s.id === ctx.session.id })));

  router.delete('/api/me/sessions/:id', 'user', (ctx) => {
    if (!accounts.endSessionById(ctx.user.id, ctx.params.id)) throw new HttpError(404, msg('No such device'));
    accounts.log('signed_out_device', { user: ctx.user, ip: ctx.ip, detail: ctx.params.id === ctx.session.id ? 'this device' : null });
    return { ok: true };
  });

  /** Signs every other device out. */
  router.post('/api/me/sessions/logout-others', 'user', (ctx) => {
    accounts.endSessions(ctx.user.id, ctx.token);
    accounts.log('signed_out_others', { user: ctx.user, ip: ctx.ip });
    return { ok: true };
  });

  /** The password again, counted like a sign-in: wrong ones lock out as on the sign-in page. */
  async function checkCurrentPassword(ctx: Ctx, given: unknown): Promise<void> {
    const counted = accounts.attempt(ctx.ip, ctx.user.username);
    const ok = await verifyCounted(counted, ctx.user.username, given);
    if (ok) accounts.succeeded(ctx.ip, ctx.user.username);
    else {
      accounts.log('password_check_failed', { user: ctx.user, ip: ctx.ip });
      throw new HttpError(400, msg('The current password is wrong'));
    }
  }

  /**
   * An admin turns two-step sign-in on from the home network only (1.34.0): from the internet a stolen
   * password alone would otherwise be enough to add the thief's own authenticator, and with it the
   * admin pages from anywhere. Readers may turn it on from anywhere.
   */
  function mayEnrollHere(ctx: Ctx): void {
    if (ctx.user.role === 'admin' && !ctx.origin.home && !(ctx.user.two_factor && ctx.session.two_factor))
      throw new HttpError(403, msg('Change this from your home network'), {}, { admin_needs: 'home' });
  }

  /** Step 1: a new secret for the authenticator app (asks for the password again). */
  router.post('/api/me/two-factor', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    if (ctx.user.two_factor) throw new HttpError(409, msg('Two-step sign-in is on already. Turn it off first to move it to another app.'));
    mayEnrollHere(ctx);
    await checkCurrentPassword(ctx, body.current_password);
    return accounts.startTwoFactor(ctx.user);
  });

  /** Step 2: the first code from the app turns it on; the answer holds the recovery codes, shown once. */
  router.post('/api/me/two-factor/confirm', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    mayEnrollHere(ctx);
    const counted = accounts.attempt(ctx.ip, ctx.user.username);
    const codes = accounts.confirmTwoFactor(ctx.user, str(body.code, 'code') ?? '');
    counted.undo();
    // This device just proved it. Only on the home network does that count as a two-step sign-in: from
    // the internet the device signs in again with a code before admin pages work there.
    const proved = ctx.origin.home;
    if (proved) accounts.markTwoFactor(ctx.token);
    accounts.log('two_factor_on', { user: ctx.user, ip: ctx.ip });
    return { ...meJson(accounts.get(ctx.user.id)!, { ...ctx.session, two_factor: proved || ctx.session.two_factor }, ctx.origin.home), recovery_codes: codes };
  });

  /** Turns it off: needs the password and a code (or a recovery code). */
  router.post('/api/me/two-factor/disable', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    if (!ctx.user.two_factor) throw new HttpError(409, msg('Two-step sign-in is off'));
    await checkCurrentPassword(ctx, body.current_password);
    const counted = accounts.attempt(ctx.ip, ctx.user.username);
    if (!accounts.checkSecondFactor(ctx.user, String(body.code ?? ''))) throw new HttpError(400, msg('That code doesn\'t match'));
    counted.undo();
    accounts.disableTwoFactor(ctx.user.id);
    accounts.log('two_factor_off', { user: ctx.user, ip: ctx.ip });
    return meJson(accounts.get(ctx.user.id)!, { ...ctx.session, two_factor: false }, ctx.origin.home);
  });

  /** New recovery codes (the old ones stop working). */
  router.post('/api/me/two-factor/recovery-codes', 'user', async (ctx) => {
    const body = await readJson(ctx.req);
    if (!ctx.user.two_factor) throw new HttpError(409, msg('Two-step sign-in is off'));
    await checkCurrentPassword(ctx, body.current_password);
    const codes = accounts.newRecoveryCodes(ctx.user.id);
    accounts.log('recovery_codes_renewed', { user: ctx.user, ip: ctx.ip });
    return { recovery_codes: codes };
  });

  return { setupCode: () => setupCode };
}
