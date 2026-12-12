/**
 * Settings as pages (1.1.0): a menu of subjects, each opening its own page, and admins' things together
 * under Admin with pages of their own. Phones show the menu, then the page over it with Back; wide screens
 * keep the menu at the left and show the page beside it.
 */
import Constants from 'expo-constants';
import { router, usePathname, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';

import { useDownloads } from '@/lib/downloads';
import { WIDE_SCREEN } from '@/lib/layout';
import { useMe } from '@/lib/me';
import { usePrefs } from '@/lib/prefs';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

import { AdultRow } from './AdultSwitch';
import { Avatar, host, useTabBarSpace } from './AppNav';
import { PageHeader } from './PageHeader';
import { IconButton } from './ui/button';
import { Icon, type IconName } from './ui/icon';
import { Text } from './ui/text';

export type MenuItem = { key: string; href: Href; label: string; line?: string; icon: IconName; lead?: ReactNode };

export function useWideSettings(): boolean {
  return useWindowDimensions().width >= WIDE_SCREEN;
}

/** Opens a settings page: over the menu on phones, in place beside it on wide screens. */
export function openSetting(href: Href, wide: boolean) {
  const inSettings = typeof href === 'string' && href.startsWith('/settings');
  if (wide && inSettings) router.replace(href);
  else router.push(href);
}

/** A row of a settings menu: icon, name, one line, and a chevron. */
export function MenuRow({ item, active, last, wide }: { item: MenuItem; active?: boolean; last?: boolean; wide: boolean }) {
  return (
    <Pressable
      testID={`settings-${item.key}`}
      role="link"
      aria-current={active ? 'page' : undefined}
      accessibilityLabel={item.label}
      onPress={() => openSetting(item.href, wide)}
      className={cn(
        'min-h-[56px] flex-row items-center gap-3 px-3 py-2.5',
        !last && 'border-b-hairline border-border',
        active ? 'bg-accent' : Platform.select({ web: 'hover:bg-accent', default: 'active:bg-accent' }),
      )}>
      {item.lead ?? (
        <View className="h-8 w-8 items-center justify-center rounded-md border-hairline border-border bg-background">
          <Icon name={item.icon} size={17} />
        </View>
      )}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text variant="ui-strong" numberOfLines={1}>
          {item.label}
        </Text>
        {item.line ? (
          <Text variant="caption" className="text-muted-foreground" numberOfLines={2}>
            {item.line}
          </Text>
        ) : null}
      </View>
      <Icon name="chevron" size={16} className="text-muted-foreground" />
    </Pressable>
  );
}

export function MenuGroup({ title, items, active, wide, testID }: { title?: string; items: MenuItem[]; active?: string; wide: boolean; testID?: string }) {
  if (!items.length) return null;
  return (
    <View className="gap-2" testID={testID}>
      {title ? (
        <Text variant="caption-strong" className="px-1 text-muted-foreground">
          {title}
        </Text>
      ) : null}
      <View className="overflow-hidden rounded-lg border border-border bg-card">
        {items.map((it, i) => (
          <MenuRow key={it.key} item={it} active={active === it.key} last={i === items.length - 1} wide={wide} />
        ))}
      </View>
    </View>
  );
}

const THEME: Record<string, string> = { system: 'Follows this device', light: 'Paper', dark: 'Night' };

/** The main Settings menu. */
export function SettingsMenu({ wide }: { wide: boolean }) {
  const { account } = useSession();
  const { me } = useMe();
  const { prefs } = usePrefs();
  const downloads = useDownloads();
  const path = usePathname();
  const barSpace = useTabBarSpace();
  const admin = (me?.role ?? account?.role) === 'admin';
  const saved = Object.keys(downloads.index).length;
  // the page shown beside the menu on wide screens (Account when Settings just opened)
  const active = wide ? path.replace(/^\/settings\/?/, '').split('/')[0] || 'account' : undefined;

  const you: MenuItem[] = [
    {
      key: 'account',
      href: '/settings/account',
      label: account?.username ?? 'Account',
      line: `${admin ? 'Admin' : 'Reader'}, password, two-step sign-in, devices`,
      icon: 'user',
      lead: <Avatar name={account?.username} />,
    },
    {
      key: 'reading',
      href: '/settings/reading',
      label: 'Reading',
      line: prefs.mode === 'paged' ? `Paged, ${prefs.direction === 'rtl' ? 'right to left' : 'left to right'}` : 'Vertical, one long strip',
      icon: 'rows',
    },
    { key: 'appearance', href: '/settings/appearance', label: 'Appearance', line: THEME[prefs.theme], icon: prefs.theme === 'dark' ? 'moon' : 'sun' },
    { key: 'lists', href: '/settings/lists', label: 'Lists', line: 'AniList and MyAnimeList', icon: 'link' },
  ];
  if (downloads.supported)
    you.push({
      key: 'device',
      href: '/settings/device',
      label: 'On this device',
      line: saved ? `Storage, ${saved} ${saved === 1 ? 'chapter' : 'chapters'} saved` : 'Storage, nothing saved yet',
      icon: 'downloaded',
    });
  const server: MenuItem[] = [];
  if (admin) server.push({ key: 'admin', href: '/settings/admin', label: 'Admin', line: 'Library folders, ManhuaScraper, list sites, users', icon: 'server' });
  server.push({
    key: 'about',
    href: '/settings/about',
    label: 'About',
    line: `ManhuaReader ${Constants.expoConfig?.version ?? ''}, ${host(account?.server) || 'this server'}`,
    icon: 'monitor',
  });

  return (
    <ScrollView
      testID="settings"
      className={cn('bg-background', wide ? 'border-r-rule border-keyline' : 'flex-1')}
      style={wide ? { width: 340, flexGrow: 0 } : undefined}
      contentContainerStyle={{
        paddingHorizontal: wide ? 20 : 16,
        paddingBottom: barSpace + 40,
        gap: 20,
        maxWidth: wide ? undefined : 680,
        width: '100%',
        alignSelf: 'center',
      }}>
      <PageHeader title="Settings" testID="page-title" description="Pick a subject." className="pb-0" />
      {me?.allow_adult ? (
        <View className="rounded-lg border border-border bg-card px-3 py-3">
          <AdultRow />
        </View>
      ) : null}
      <MenuGroup title="You" items={you} active={active} wide={wide} testID="settings-you" />
      <MenuGroup title="Server" items={server} active={active} wide={wide} testID="settings-server" />
    </ScrollView>
  );
}

/** The Admin menu: each admin subject on its own page. */
export function adminItems(scraper: boolean, chaptarr = false): MenuItem[] {
  return [
    {
      key: 'library',
      href: '/settings/admin/library',
      label: 'Library folders',
      line: 'Manhua and book folders, reading them again, details',
      icon: 'drive',
    },
    {
      key: 'chaptarr',
      href: '/settings/admin/chaptarr',
      label: 'Chaptarr',
      line: chaptarr ? 'Connected' : 'Optional: asking for books, book details and upcoming books',
      icon: 'book',
    },
    { key: 'scraper', href: '/settings/admin/scraper', label: 'ManhuaScraper', line: scraper ? 'Connected' : 'Optional, not connected', icon: 'plug' },
    { key: 'list-sites', href: '/settings/admin/list-sites', label: 'List sites', line: 'Let readers link AniList and MyAnimeList', icon: 'link' },
    { key: 'users', href: '/settings/admin/users', label: 'Users', line: 'Accounts, roles and who may see 18+', icon: 'user-plus' },
    { key: 'security', href: '/settings/admin/security', label: 'Security', line: 'Public address, admin pages from the internet, security log', icon: 'lock' },
    ...(scraper || chaptarr
      ? [{ key: 'requests', href: '/requests' as Href, label: 'Requests', line: 'Asks for new series and books to say yes or no to', icon: 'plus' as IconName }]
      : []),
  ];
}

/**
 * One settings page: Back (to the menu on phones, or to Admin from an admin page), the title, a line,
 * and the page's Cards, centred and at most 680px wide.
 */
export function SettingsPage({
  title,
  description,
  back,
  children,
  testID,
}: {
  title: string;
  description?: string;
  /** Where Back goes; phones always have it, wide screens only below Admin. */
  back?: Href;
  children: ReactNode;
  testID?: string;
}) {
  const wide = useWideSettings();
  const barSpace = useTabBarSpace();
  const parent = back ?? (wide ? undefined : '/settings');
  return (
    <ScrollView
      testID={testID}
      className="flex-1 bg-background"
      contentContainerStyle={{ paddingHorizontal: wide ? 32 : 16, paddingBottom: barSpace + 40, gap: 24, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
      <PageHeader
        title={title}
        testID="settings-page-title"
        description={description}
        className="pb-0"
        right={
          parent ? (
            <IconButton
              icon="back"
              label="Back"
              variant="outline"
              testID="settings-back"
              onPress={() => (wide ? router.replace(parent) : router.canGoBack() ? router.back() : router.replace(parent))}
            />
          ) : null
        }
      />
      {children}
    </ScrollView>
  );
}
