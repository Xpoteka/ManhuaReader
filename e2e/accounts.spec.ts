/** Accounts: signing in, several users with their own 18+ and progress, two-step sign-in. */
import { expect, test } from './support/fixtures';
import { API, api, freshReader, login, totp } from './support/api';

test('a wrong password is refused with a message', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('username').fill('reader');
  await page.getByTestId('password').fill('wrong-password');
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('login-error')).toContainText('Wrong user name or password');
});

test('a second user: own account, 18+ only when allowed, own password', async ({ page, app }) => {
  const id = await freshReader();
  await app.signIn('alice', 'alice-pass');
  await expect(await app.library.onServer('Tower of Tests')).toBeVisible();
  await expect(app.library.tile('Night Garden')).toHaveCount(0); // 18+ not allowed, though the server default shows it
  await app.nav.settings('account');
  await expect(page.getByTestId('account-name')).toHaveText('alice');
  await expect(page.getByTestId('account-settings')).toContainText('Reader');
  await expect(page.getByTestId('account-settings')).toContainText('An admin can allow them');

  // allowed now: alice chooses to hide them anyway, then follows the server default again
  await api(`/api/users/${id}`, { method: 'PUT', body: { allow_adult: true } });
  await page.reload();
  await page.getByTestId('adult-hide').click();
  await expect(page.getByTestId('account-settings')).toContainText('Hidden now');
  await expect(await app.library.onServer('Tower of Tests')).toBeVisible();
  await expect(app.library.tile('Night Garden')).toHaveCount(0);
  await app.nav.settings('account');
  await page.getByTestId('adult-server').click();
  await expect(page.getByTestId('account-settings')).toContainText('Shown now');
  await expect(await app.library.onServer('Night Garden')).toBeVisible();

  // a new password keeps this device signed in
  await app.nav.settings('account');
  // the screen may still settle right after switching tabs: fill until the fields keep their text
  await expect(async () => {
    await page.getByTestId('current-password').fill('alice-pass');
    await page.getByTestId('new-password').fill('alice-new-pass');
    await page.getByTestId('confirm-password').fill('alice-new-pass');
    await expect(page.getByTestId('current-password')).toHaveValue('alice-pass', { timeout: 500 });
  }).toPass();
  await page.getByTestId('change-password').click();
  await expect(page.getByTestId('account-message')).toContainText('Password changed');
  await expect(await app.library.onServer('Tower of Tests')).toBeVisible();
  await app.nav.settings('account');
  await page.getByTestId('sign-out').click();
  await app.signIn('alice', 'alice-new-pass');
});

test('an admin lets readers download without asking, for everyone or one account', async ({ page, app }) => {
  await freshReader();
  const direct = async () => {
    const res = await fetch(`${API}/api/requests`, { headers: { Authorization: `Bearer ${await login('alice', 'alice-pass')}` } });
    return (await res.json()).direct;
  };
  await app.signIn();
  await page.goto('/settings/admin/users');
  await page.getByTestId('edit-alice').click();
  await expect(page.getByTestId('download-alice')).not.toBeChecked();
  await page.getByTestId('download-default').click();
  await expect(page.getByTestId('download-default')).toBeChecked();
  await expect(page.getByTestId('download-alice')).toBeChecked(); // follows the default
  expect(await direct()).toBe(true);
  await page.getByTestId('download-alice').click();
  await expect(page.getByTestId('download-alice')).not.toBeChecked();
  await expect(page.getByTestId('download-default')).toBeChecked();
  expect(await direct()).toBe(false);
});

test('two-step sign-in, signed-in devices, and the admin security page', async ({ page, app }) => {
  await freshReader();
  await app.signIn('alice', 'alice-pass');
  await app.nav.settings('account');
  await expect(page.getByTestId('devices-settings')).toContainText('(this one)');
  await expect(async () => {
    await page.getByTestId('two-factor-password').fill('alice-pass');
    await expect(page.getByTestId('two-factor-password')).toHaveValue('alice-pass', { timeout: 500 });
  }).toPass();
  await page.getByTestId('two-factor-start').click();
  await expect(page.getByTestId('two-factor-qr')).toBeVisible();
  const secret = (await page.getByTestId('two-factor-secret').textContent()) ?? '';
  await page.getByTestId('two-factor-confirm-code').fill(totp(secret));
  await page.getByTestId('two-factor-confirm').click();
  await expect(page.getByTestId('recovery-codes')).toBeVisible();
  await expect(page.getByTestId('two-factor-settings')).toContainText('10 recovery codes left');

  // signing in again asks for a code after the password
  await page.getByTestId('sign-out').click();
  await page.getByTestId('username').fill('alice');
  await page.getByTestId('password').fill('alice-pass');
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('two-factor-code')).toBeVisible();
  await page.getByTestId('two-factor-code').fill(totp(secret, 1));
  await page.getByTestId('sign-in').click();
  await expect(page.getByTestId('page-title').first()).toHaveText(/^(Good (morning|afternoon|evening)|Welcome)$/);

  // an admin sees it in the security log, and the 18+ check
  await app.nav.settings('account');
  await page.getByTestId('sign-out').click();
  await app.signIn();
  await app.nav.settings('admin', 'security');
  await expect(page.getByTestId('internet-settings')).toContainText('On the home network');
  await expect(page.getByTestId('security-log')).toContainText('Turned on two-step sign-in');
  await app.nav.settings('admin', 'library');
  await expect(page.getByTestId('adult-check')).toContainText('18+ check');
});

test("each user's reading progress is their own", async ({ page, app }) => {
  await freshReader();
  const tower = (await api('/api/library')).find((s: { title: string }) => s.title === 'Tower of Tests');
  await api('/api/progress', { method: 'POST', body: { series_id: tower.id } }); // the admin read it all
  await app.signIn('alice', 'alice-pass');
  await expect(page.getByTestId('page-title').first()).toHaveText('Welcome'); // her own shelf, not the admin's
  await (await app.library.onServer('Tower of Tests')).click();
  await expect(page.getByTestId('read-next')).toContainText('Chapter 1'); // alice starts at the beginning
});
