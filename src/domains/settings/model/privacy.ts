/**
 * The privacy policy (1.35.0), shown in Settings › Privacy and kept the same in docs/privacy.md (the page the
 * app stores link to). It says what ManhuaReader keeps and sends as the code does it: change it with the code.
 * Texts are marked with N_ so they have translations; the page shows them with t().
 */
import { N_ } from '@/shared/i18n/i18n';

export type PrivacySection = { key: string; title: string; points: string[] };

export const PRIVACY_LEAD = N_(
  'ManhuaReader runs on a server that you or your admin set up. Nothing goes to the people who make ManhuaReader: there is no account with us, no analytics, no ads and no tracking.',
);

export const PRIVACY_SECTIONS: PrivacySection[] = [
  {
    key: 'server',
    title: N_('Kept on your ManhuaReader server'),
    points: [
      N_('Everything below is kept on the server you sign in to and is run by its admin. The makers of ManhuaReader do not run it and cannot see it.'),
      N_('Your account: user name, role, whether you may see 18+ and whether you show it. Your password is kept only as a salted hash, never the password itself.'),
      N_('Your reading: where you are in each chapter and book, your library, your statuses and ratings, the language you chose, and what you did with Discover’s picks, so it can pick better ones for you.'),
      N_('Your sign-ins: each device’s name, its internet address (IP) and when it was last used, until you sign it out or it ends after a year.'),
      N_('Two-step sign-in, when you turn it on: its secret, and your recovery codes as hashes.'),
      N_('A security log of sign-ins and admin changes, with internet addresses, kept for 180 days.'),
    ],
  },
  {
    key: 'device',
    title: N_('Kept on this device'),
    points: [
      N_('Your sign-in (in the device’s secure storage in the Android and iOS apps), your settings, the chapters you saved to read offline, and progress made offline until it is sent.'),
    ],
  },
  {
    key: 'sites',
    title: N_('Sent to other sites'),
    points: [
      N_('To find covers and details, the server looks series up by title on AniList, MangaUpdates and MangaDex. Only titles are sent, never who reads them.'),
      N_('When you link AniList or MyAnimeList, the server keeps that site’s sign-in and sends it your list there: what you read and your ratings. Unlink it in Settings › Lists to stop, and the server forgets it.'),
      N_('When your admin connected ManhuaScraper or Chaptarr, asks for new series and books go to it, without your name.'),
    ],
  },
  {
    key: 'who',
    title: N_('Who can see it'),
    points: [
      N_('In the app, the server’s admins see the accounts and the security log (who signed in, when and from where), and decide who may see 18+. Other readers cannot see your reading.'),
      N_('Whoever runs the server can also open its database, so use a server you trust.'),
    ],
  },
  {
    key: 'remove',
    title: N_('Removing it'),
    points: [
      N_('Sign a device out in Settings › Account, unlink a list in Settings › Lists, and remove saved chapters in Settings › On this device.'),
      N_('To remove your account, ask the server’s admin. Your sign-ins, reading, library, lists and ratings go with it at once; its lines in the security log go after 180 days.'),
    ],
  },
  {
    key: 'questions',
    title: N_('Questions'),
    points: [N_('Ask the admin of your server. ManhuaReader is open source, so what it keeps can be checked: github.com/Xpoteka/ManhuaReader')],
  },
];
