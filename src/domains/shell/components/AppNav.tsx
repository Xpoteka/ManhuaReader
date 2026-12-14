/**
 * The app's navigation: a sidebar on wide screens (folding to a rail of icons, remembered on this device),
 * a tab bar on phones. Used as the tab bar of (tabs)/_layout.tsx.
 *
 * On phones the tab bar floats over the page instead of closing it off: an inset capsule of translucent paper
 * with a hairline edge, so the page runs on underneath it. Screens leave room for it with useTabBarSpace().
 *
 * Search (1.8.0) is there on every main screen: a round button beside the capsule on phones, a field-like
 * row at the top of the sidebar. It opens the Library with its search field ready (1.15.0; before, a page of
 * its own): on phones that field takes the tab bar's place, so the tab bar steps aside while it is out.
 *
 * Holding any place (1.30.0) shows or hides 18+ series at once, for accounts an admin allows 18+ (AdultSwitch.tsx).
 */
import { router } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useState } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Update } from '@/domains/calendar/model/types';
import { cached, isFresh, load as loadOnce } from '@/shared/api/cache';
import { WIDE_SCREEN } from '@/shared/lib/screen';
import { useMiniPlayerSpace } from '@/domains/books/hooks/playing';
import { libraryHref } from '@/domains/library/model/links';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { useSearchBarOpen } from '@/domains/library/hooks/searchBar';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';

import { AdultRow, useAdultSwitch } from '@/domains/account/components/AdultSwitch';
import { SavingBand } from '@/domains/reader/components/DeviceSheet';
import { NavIcon, type NavIconName } from './NavIcon';
import { Icon } from '@/shared/ui/atoms/icon';
import { Mark } from '@/shared/ui/atoms/mark';
import { Stamp } from '@/shared/ui/atoms/stamp';
import { Text } from '@/shared/ui/atoms/text';
import { N_, t, tn, translated } from '@/shared/i18n/i18n';

type Item = { name: string; label: string; icon: NavIconName };

export const NAV_ITEMS: Item[] = translated([
  { name: 'index', label: N_('Home'), icon: 'home' },
  { name: 'library', label: N_('Library'), icon: 'library' },
  { name: 'calendar', label: N_('Calendar'), icon: 'calendar' },
]);
const SETTINGS: Item = translated([{ name: 'settings', label: N_('Settings'), icon: 'settings' as NavIconName }])[0];

export const BAR_HEIGHT = 56;
export const BAR_INSET = 12;
/** How long a place in the tab bar or sidebar is held to switch 18+. */
const HOLD_MS = 600;

/** The floating tab bar's own height from the bottom edge (nothing on wide screens, where it is a sidebar). */
export function useTabBarHeight(): number {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  if (width >= WIDE_SCREEN) return 0;
  return BAR_HEIGHT + Math.max(insets.bottom, BAR_INSET) + 12;
}

/**
 * Room to leave at the bottom of a tab's page so its end can scroll out from under the floating tab bar,
 * and from under the mini player above it while an audiobook is loaded (1.16.0).
 */
export function useTabBarSpace(): number {
  return useTabBarHeight() + useMiniPlayerSpace();
}

export function host(server: string | undefined): string {
  if (!server) return '';
  return server.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

const UPDATES_KEY = 'updates-mine-100';
const UPDATES_TTL_MS = 60_000;

const tallyUpdates = (ups: Update[]): number => {
  const since = Date.now() - 7 * 86_400_000;
  return ups.filter((u) => !u.progress?.completed && u.downloaded_at && Date.parse(u.downloaded_at) >= since).length;
};

/** Unread chapters that arrived in my library in the last 7 days: the Stamp beside Calendar. Shared with Home & cached. */
function useNewCount(tab: string | undefined): number {
  const { client } = useSession();
  const [fetched, setFetched] = useState<{ at: number; count: number } | null>(null);
  const hit = client ? cached<Update[]>(client, UPDATES_KEY) : null;

  useEffect(() => {
    if (!client || isFresh(client, UPDATES_KEY, UPDATES_TTL_MS)) return;
    let live = true;
    loadOnce(client, UPDATES_KEY, () => client.updates(100, 'mine'))
      .then((ups) => {
        if (live) setFetched({ at: Date.now(), count: tallyUpdates(ups) });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, tab]);

  if (hit && (!fetched || hit.at >= fetched.at)) return tallyUpdates(hit.data);
  return fetched?.count ?? 0;
}

/** The avatar: the reader's initial in the display face on a tilted seal disc. */
export function Avatar({ name, size = 32 }: { name: string | null | undefined; size?: number }) {
  return (
    <View className="-rotate-6 items-center justify-center rounded-full bg-seal" style={{ width: size, height: size }}>
      <Text className="font-display text-sm uppercase leading-5 text-seal-foreground">{(name ?? 'r').slice(0, 1)}</Text>
    </View>
  );
}

export function AppNav({ state, navigateToTab, emitter, insets, wide }: BottomTabBarProps & { wide: boolean }) {
  const { account } = useSession();
  const { prefs, update } = usePrefs();
  const current = state.routes[state.index]?.name;
  const fresh = useNewCount(current);
  const searching = useSearchBarOpen();
  // hold a place to show or hide 18+ (a press still just goes there)
  const adult = useAdultSwitch();
  const hold = adult.allowed ? () => void adult.toggle(!adult.value) : undefined;
  // Phones (1.21.0): the search button's capsule grows out over the tab bar (LibrarySearch.tsx) while the
  // tab bar fades away under it. `opening` is the place that was lit when the search button was pressed: it
  // stays lit until the capsule is there, so the Library's place doesn't flash on the way.
  const hidden = searching && current === 'library';
  const [opening, setOpening] = useState<string | null>(null);
  // ... and stays lit while the tab bar fades away
  const [held, setHeld] = useState<string | null>(null);
  if (opening && hidden) {
    setHeld(opening);
    setOpening(null);
  }
  const away = hidden;
  const still = useReducedMotion();
  const fade = useSharedValue(1);
  useEffect(() => {
    const to = away ? 0 : 1;
    fade.set(still ? to : withTiming(to, { duration: away ? 160 : 200, easing: Easing.out(Easing.quad) }));
  }, [away, still, fade]);
  // the Library may still be loading (its bar comes with the list): then the Library's place lights up after all
  useEffect(() => {
    if (!opening) return;
    const back = setTimeout(() => setOpening(null), 900);
    return () => clearTimeout(back);
  }, [opening]);
  const faded = useAnimatedStyle(() => ({ opacity: fade.get() }));

  // each press plays the icon's little move (NavIcon)
  const [played, setPlayed] = useState<Record<string, number>>({});
  const press = (name: string) => {
    setPlayed((p) => ({ ...p, [name]: (p[name] ?? 0) + 1 }));
    go(name);
  };
  // the Library as it stands (its filters and sort), with the search field ready to type in
  const openSearch = () => {
    if (!wide) setOpening(current ?? 'index');
    router.navigate(libraryHref({ focus: true }));
  };
  const go = (name: string) => {
    const route = state.routes.find((r) => r.name === name);
    if (!route) return;
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (event.defaultPrevented) return;
    if (current !== name) navigateToTab(route.key);
    else if (name === 'settings') router.dismissTo('/settings'); // Settings again: back to its menu
  };

  if (wide) {
    const folded = prefs.railFolded;
    const item = (i: Item) => {
      const active = current === i.name;
      const count = i.name === 'calendar' ? fresh : 0;
      return (
        <Pressable
          key={i.name}
          testID={`nav-${i.name}`}
          role="tab"
          aria-selected={active}
          accessibilityLabel={i.label}
          onPress={() => press(i.name)}
          onLongPress={hold}
          delayLongPress={HOLD_MS}
          className={cn(
            'flex-row items-center rounded-md',
            folded ? 'h-11 w-11 justify-center self-center' : 'h-10 gap-3 px-3',
            active ? 'bg-primary' : Platform.select({ web: 'hover:bg-accent', default: 'active:bg-accent' }),
          )}>
          <NavIcon name={i.icon} play={played[i.name] ?? 0} size={18} className={active ? 'text-primary-foreground' : 'text-sidebar-foreground'} />
          {!folded ? (
            <Text variant="ui-strong" className={cn('flex-1', active ? 'text-primary-foreground' : 'text-sidebar-foreground')}>
              {i.label}
            </Text>
          ) : null}
          {count ? (
            <View className={folded ? 'absolute -right-2 -top-1.5' : ''}>
              <Stamp size="sm" count={count} className="border-sidebar" label={tn('{n} new', count)} />
            </View>
          ) : null}
        </Pressable>
      );
    };
    return (
      <View
        role="tablist"
        className={cn('gap-6 border-r-rule border-keyline bg-sidebar', folded ? 'w-[70px] items-stretch px-3' : 'w-[248px] px-3')}
        style={{ paddingTop: insets.top + 18, paddingBottom: insets.bottom + 14, paddingLeft: insets.left + 12 }}>
        <View className={cn(folded ? 'items-center gap-4' : 'flex-row items-center gap-2.5 px-2')}>
          <Mark size={36} />
          {!folded ? (
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1} className="font-display text-base leading-[22px]">{t('ManhuaReader')}</Text>
              <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
                {host(account?.server)}
              </Text>
            </View>
          ) : null}
          <Pressable
            testID="nav-fold"
            role="button"
            accessibilityLabel={folded ? t('Open the sidebar') : t('Fold the sidebar')}
            onPress={() => update({ railFolded: !folded })}
            hitSlop={6}
            className={cn('h-8 w-8 items-center justify-center rounded-md', Platform.select({ web: 'hover:bg-accent' }))}>
            <Icon name="sidebar" size={18} className="text-muted-foreground" />
          </Pressable>
        </View>
        <Pressable
          testID="nav-search"
          role="button"
          accessibilityLabel={t('Search')}
          onPress={openSearch}
          className={cn(
            'flex-row items-center rounded-md border-rule border-input bg-card',
            folded ? 'h-11 w-11 justify-center self-center' : 'h-10 gap-2.5 px-3',
            Platform.select({ web: 'hover:border-ring' }),
          )}>
          <Icon name="search" size={18} className="text-muted-foreground" />
          {!folded ? (
            <Text variant="ui" className="flex-1 text-muted-foreground">{t('Search')}</Text>
          ) : null}
        </Pressable>
        <View className="gap-1">{NAV_ITEMS.map(item)}</View>
        <View className="flex-1" />
        <SavingBand className={folded ? 'hidden' : 'overflow-hidden rounded-md border border-border'} />
        <View className="gap-1">{item(SETTINGS)}</View>
        {folded ? (
          <View className="items-center" accessibilityLabel={t('Signed in as {name}', { name: account?.username ?? t('reader') })}>
            <Avatar name={account?.username} />
          </View>
        ) : (
          <View className="gap-2.5 rounded-lg border border-border bg-card p-2.5">
            <View className="flex-row items-center gap-3">
              <Avatar name={account?.username} />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} variant="ui-strong">
                  {account?.username ?? t('Reader')}
                </Text>
                <Text numberOfLines={1} variant="caption" className="text-muted-foreground">{t('Signed in')}</Text>
              </View>
            </View>
            <AdultRow compact />
          </View>
        )}
      </View>
    );
  }

  // while the Library's search field is in the tab bar's place, the tab bar is see-through and lets taps by
  const lit = hidden ? (held ?? current) : (opening ?? current);
  return (
    <View
      pointerEvents={away ? 'none' : 'box-none'}
      aria-hidden={away}
      className="absolute bottom-0 left-0 right-0"
      style={{ paddingBottom: Math.max(insets.bottom, BAR_INSET), paddingLeft: insets.left + BAR_INSET, paddingRight: insets.right + BAR_INSET }}>
      <Animated.View testID={hidden ? 'tab-bar-away' : undefined} style={[{ alignItems: 'center', gap: 8 }, faded]}>
        <SavingBand className="w-full max-w-[520px] overflow-hidden rounded-xl border-hairline border-border" />
        <View className="w-full max-w-[520px] flex-row items-center gap-2">
          <View
            role="tablist"
            className={cn(
              'min-w-0 flex-1 flex-row items-center rounded-full border-hairline border-border bg-background/90 px-1.5',
              Platform.select({ web: 'backdrop-blur-md' }),
            )}
            style={{ height: BAR_HEIGHT }}>
            {[...NAV_ITEMS, SETTINGS].map((i) => {
              const active = lit === i.name;
              return (
                <Pressable
                  key={i.name}
                  testID={`nav-${i.name}`}
                  role="tab"
                  aria-selected={active}
                  accessibilityLabel={i.label}
                  onPress={() => press(i.name)}
                  onLongPress={hold}
                  delayLongPress={HOLD_MS}
                  className={cn('h-11 flex-1 items-center justify-center gap-0.5 rounded-full', active && 'bg-primary')}>
                  <View>
                    <NavIcon name={i.icon} play={played[i.name] ?? 0} size={19} className={active ? 'text-primary-foreground' : 'text-muted-foreground'} />
                    {i.name === 'calendar' && fresh ? (
                      <View
                        className={cn('absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full border bg-seal', active ? 'border-primary' : 'border-background')}
                      />
                    ) : null}
                  </View>
                  <Text className={cn('font-strong text-[10px] leading-[13px]', active ? 'text-primary-foreground' : 'text-muted-foreground')}>{i.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            testID="nav-search"
            role="button"
            accessibilityLabel={t('Search')}
            onPress={openSearch}
            className={cn(
              'items-center justify-center rounded-full border-hairline border-border bg-background/90 active:bg-accent',
              Platform.select({ web: 'backdrop-blur-md' }),
            )}
            style={{ width: BAR_HEIGHT, height: BAR_HEIGHT }}>
            <Icon name="search" size={21} className="text-foreground" />
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );
}
