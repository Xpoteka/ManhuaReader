/**
 * The app's navigation, used as the tab bar of (tabs)/_layout.tsx. Which one shows (1.33.0, navMode in
 * lib/screen.ts): the apps always have the floating tab bar, on phones and tablets alike, whatever the width;
 * the website has the sidebar (folding to a rail of icons, remembered on this device), and in a window
 * narrower than WIDE_SCREEN a top bar with a burger button that slides the same sidebar out as a drawer.
 *
 * The tab bar floats over the page instead of closing it off: an inset capsule of glass (ui/atoms/glass.tsx),
 * so the page runs on underneath it. Screens leave room for it with useTabBarSpace().
 *
 * Search (1.8.0) is there on every main screen: a round button beside the capsule on phones, a field-like
 * row at the top of the sidebar. It opens the Library with its search field ready (1.15.0; before, a page of
 * its own): on phones the tab bar turns into that field (1.42.0, BarShape.tsx) and back.
 *
 * Holding any place (1.30.0) shows or hides 18+ series at once, for accounts an admin allows 18+ (AdultSwitch.tsx).
 */
import { router } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { type ReactNode, useEffect, useState } from 'react';
import { Modal, Platform, Pressable, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Update } from '@/domains/calendar/model/types';
import { warmCalendar } from '@/domains/calendar/services/warm';
import { cached, isFresh, load as loadOnce } from '@/shared/api/cache';
import { type NavMode, useNavMode } from '@/shared/lib/screen';
import { useMiniPlayerSpace } from '@/domains/books/hooks/playing';
import { libraryHref } from '@/domains/library/model/links';
import { usePrefs } from '@/domains/settings/hooks/prefs';
import { setSearchFrom, useSearchBarOpen } from '@/domains/library/hooks/searchBar';
import { useMe } from '@/shared/session/me';
import { useSession } from '@/shared/session/session';
import { cn } from '@/shared/lib/utils';

import { AdultRow, useAdultSwitch } from '@/domains/account/components/AdultSwitch';
import { SavingBand } from '@/domains/reader/components/DeviceSheet';
import { BAR_HEIGHT, BAR_INSET, BarShape, FLOW } from './BarShape';
import { NavIcon, type NavIconName } from './NavIcon';
import { Icon } from '@/shared/ui/atoms/icon';
import { Mark } from '@/shared/ui/atoms/mark';
import { Scrim } from '@/shared/ui/organisms/sheet/Sheet';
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

export { BAR_HEIGHT, BAR_INSET };
/** The website's top bar in a narrow window (burger mode). */
export const TOP_BAR_HEIGHT = 56;
const DRAWER_WIDTH = 280;
/** How long a place in the tab bar or sidebar is held to switch 18+. */
const HOLD_MS = 600;

/** The floating tab bar's own height from the bottom edge (nothing on the website, which has a sidebar or a top bar). */
export function useTabBarHeight(): number {
  const mode = useNavMode();
  const insets = useSafeAreaInsets();
  if (mode !== 'bar') return 0;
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

export function AppNav({ state, navigateToTab, emitter, insets, mode }: BottomTabBarProps & { mode: NavMode }) {
  const { account, client } = useSession();
  const { me } = useMe();
  const { prefs, update } = usePrefs();
  const { calendarScope } = prefs;
  const current = state.routes[state.index]?.name;
  const fresh = useNewCount(current);
  // Quietly warm the Calendar's data after landing on another tab so opening Calendar renders straight from cache.
  useEffect(() => {
    if (!client || !me || current === 'calendar') return;
    const timer = setTimeout(() => warmCalendar(client, me, { scope: calendarScope }), 600);
    return () => clearTimeout(timer);
  }, [client, me, current, calendarScope]);
  const warmCalendarNow = () => warmCalendar(client, me, { pictures: true, scope: calendarScope });
  const searching = useSearchBarOpen();
  // hold a place to show or hide 18+ (a press still just goes there)
  const adult = useAdultSwitch();
  const hold = adult.allowed ? () => void adult.toggle(!adult.value) : undefined;
  // Phones (1.42.0): the tab bar turns into the Library's search field (BarShape.tsx). The field is drawn by
  // the Library (it rides on the keyboard), so while it is out this one waits below the screen, already in the
  // field's shape, and flows back from there when the search ends. It is moved away, not faded: glass can't be.
  // `opening` is the place that was lit when the search button was pressed: it stays lit until the field is
  // there, so the Library's place doesn't flash on the way.
  const hidden = searching && current === 'library';
  const [opening, setOpening] = useState<string | null>(null);
  if (opening && hidden) setOpening(null);
  const still = useReducedMotion();
  const grow = useSharedValue(0);
  useEffect(() => {
    grow.set(hidden ? 1 : still ? 0 : withSpring(0, FLOW));
  }, [hidden, still, grow]);
  // the Library may still be loading (its bar comes with the list): then the Library's place lights up after all
  useEffect(() => {
    if (!opening) return;
    const back = setTimeout(() => setOpening(null), 900);
    return () => clearTimeout(back);
  }, [opening]);

  // each press plays the icon's little move (NavIcon)
  const [played, setPlayed] = useState<Record<string, number>>({});
  // the website's drawer (burger mode): a place pressed in it closes it on the way
  const [menu, setMenu] = useState(false);
  const press = (name: string) => {
    setMenu(false);
    setPlayed((p) => ({ ...p, [name]: (p[name] ?? 0) + 1 }));
    go(name);
  };
  // the Library as it stands (its filters and sort), with the search field ready to type in
  const openSearch = () => {
    setMenu(false);
    if (mode === 'bar') {
      setOpening(current ?? 'index');
      setSearchFrom(current ?? 'index');
    }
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

  if (mode !== 'bar') {
    const item = (i: Item, folded: boolean) => {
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
          onPressIn={i.name === 'calendar' ? warmCalendarNow : undefined}
          onHoverIn={i.name === 'calendar' ? warmCalendarNow : undefined}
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
    // the sidebar, or the drawer (burger mode): the same sidebar opened out, with a cross where the fold button is
    const sidebar = (folded: boolean, drawer: boolean) => (
      <View
        role="tablist"
        testID={drawer ? 'nav-drawer' : 'nav-sidebar'}
        className={cn(
          'gap-6 bg-sidebar',
          drawer ? 'h-full border-r-rule border-foreground px-3' : 'border-r-rule border-keyline',
          !drawer && (folded ? 'w-[70px] items-stretch px-3' : 'w-[248px] px-3'),
        )}
        style={[
          { paddingTop: insets.top + 18, paddingBottom: insets.bottom + 14, paddingLeft: insets.left + 12 },
          drawer ? { width: DRAWER_WIDTH + insets.left } : null,
        ]}>
        <View className={cn(folded ? 'items-center gap-4' : 'flex-row items-center gap-2.5 px-2')}>
          {/* the mark (and the name beside it) goes Home, as on any website (1.33.1) */}
          <Pressable
            testID={drawer ? 'nav-drawer-mark' : 'nav-mark'}
            role="link"
            accessibilityLabel={t('ManhuaReader, Home')}
            onPress={() => press('index')}
            className={cn('rounded-md', !folded && 'min-w-0 flex-1 flex-row items-center gap-2.5', Platform.select({ web: 'cursor-pointer' }))}>
            <Mark size={36} />
            {!folded ? (
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="font-display text-base leading-[22px]">{t('ManhuaReader')}</Text>
                <Text numberOfLines={1} variant="caption" className="text-muted-foreground">
                  {host(account?.server)}
                </Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable
            testID={drawer ? 'nav-menu-close' : 'nav-fold'}
            role="button"
            accessibilityLabel={drawer ? t('Close the menu') : folded ? t('Open the sidebar') : t('Fold the sidebar')}
            onPress={() => (drawer ? setMenu(false) : update({ railFolded: !folded }))}
            hitSlop={6}
            className={cn('h-8 w-8 items-center justify-center rounded-md', Platform.select({ web: 'hover:bg-accent' }))}>
            <Icon name={drawer ? 'close' : 'sidebar'} size={18} className="text-muted-foreground" />
          </Pressable>
        </View>
        <Pressable
          testID={drawer ? 'nav-drawer-search' : 'nav-search'}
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
        <View className="gap-1">{NAV_ITEMS.map((i) => item(i, folded))}</View>
        <View className="flex-1" />
        <SavingBand className={folded ? 'hidden' : 'overflow-hidden rounded-md border border-border'} />
        <View className="gap-1">{item(SETTINGS, folded)}</View>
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

    if (mode === 'sidebar') return sidebar(prefs.railFolded, false);

    // burger mode: a top bar (the menu, the mark, search), and the sidebar as a drawer over the page
    const here = [...NAV_ITEMS, SETTINGS].find((i) => i.name === current);
    return (
      <View
        testID="nav-top-bar"
        className="flex-row items-center gap-2 border-b-rule border-keyline bg-sidebar"
        style={{ paddingTop: insets.top, paddingLeft: insets.left + 8, paddingRight: insets.right + 8, height: TOP_BAR_HEIGHT + insets.top }}>
        <Pressable
          testID="nav-menu"
          role="button"
          accessibilityLabel={t('Open the menu')}
          aria-expanded={menu}
          onPress={() => setMenu(true)}
          className={cn('h-11 w-11 items-center justify-center rounded-md', Platform.select({ web: 'hover:bg-accent', default: 'active:bg-accent' }))}>
          <Icon name="menu" size={22} className="text-foreground" />
          {fresh ? <View className="absolute right-2 top-2.5 h-2 w-2 rounded-full border border-sidebar bg-seal" /> : null}
        </Pressable>
        <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
          <Pressable
            testID="nav-mark"
            role="link"
            accessibilityLabel={t('ManhuaReader, Home')}
            onPress={() => press('index')}
            hitSlop={6}
            className={cn('rounded-md', Platform.select({ web: 'cursor-pointer' }))}>
            <Mark size={28} />
          </Pressable>
          <Text numberOfLines={1} className="min-w-0 flex-1 font-display text-base leading-[22px]">
            {here?.label ?? t('ManhuaReader')}
          </Text>
        </View>
        <Pressable
          testID="nav-search"
          role="button"
          accessibilityLabel={t('Search')}
          onPress={openSearch}
          className={cn('h-11 w-11 items-center justify-center rounded-md', Platform.select({ web: 'hover:bg-accent', default: 'active:bg-accent' }))}>
          <Icon name="search" size={21} className="text-foreground" />
        </Pressable>
        <Drawer open={menu} onClose={() => setMenu(false)}>
          {sidebar(false, true)}
        </Drawer>
      </View>
    );
  }

  const lit = opening ?? current;
  return (
    <View
      pointerEvents={hidden ? 'none' : 'box-none'}
      aria-hidden={hidden}
      testID={hidden ? 'tab-bar-away' : undefined}
      className="absolute bottom-0 left-0 right-0 items-center gap-2"
      style={{
        paddingBottom: Math.max(insets.bottom, BAR_INSET),
        paddingLeft: insets.left + BAR_INSET,
        paddingRight: insets.right + BAR_INSET,
        transform: [{ translateY: hidden ? AWAY : 0 }],
      }}>
      <SavingBand className="w-full max-w-[520px] overflow-hidden rounded-xl border-hairline border-border" />
      <BarShape
        grow={grow}
        searching={hidden}
        places={<TabPlaces lit={lit} fresh={fresh > 0} played={played} onPress={press} onLongPress={hold} onCalendar={warmCalendarNow} />}
        corner={<TabCorner name={lit} />}>
        <Pressable testID="nav-search" role="button" accessibilityLabel={t('Search')} onPress={openSearch} className="h-full w-full rounded-full active:bg-accent/50" />
      </BarShape>
    </View>
  );
}

/** How far down the tab bar waits while the search field is out: past the screen's edge with all it carries. */
const AWAY = 400;

/** The places in the tab bar. Without `onPress` only their picture: what the search field draws together as it comes out. */
export function TabPlaces({
  lit,
  fresh = false,
  played,
  onPress,
  onLongPress,
  onCalendar,
}: {
  lit: string | undefined;
  /** Something new in the Calendar: a dot. */
  fresh?: boolean;
  played?: Record<string, number>;
  onPress?: (name: string) => void;
  onLongPress?: () => void;
  /** A finger or a pointer on the Calendar: about to be opened. */
  onCalendar?: () => void;
}) {
  return (
    <View role={onPress ? 'tablist' : undefined} className="h-full flex-row items-center px-1.5">
      {[...NAV_ITEMS, SETTINGS].map((i) => {
        const active = lit === i.name;
        const calendar = i.name === 'calendar';
        return (
          <Pressable
            key={i.name}
            testID={onPress ? `nav-${i.name}` : undefined}
            role={onPress ? 'tab' : undefined}
            aria-selected={onPress ? active : undefined}
            accessibilityLabel={i.label}
            disabled={!onPress}
            onPress={() => onPress?.(i.name)}
            onPressIn={calendar ? onCalendar : undefined}
            onHoverIn={calendar ? onCalendar : undefined}
            onLongPress={onLongPress}
            delayLongPress={HOLD_MS}
            className={cn('h-11 min-w-0 flex-1 items-center justify-center gap-0.5 rounded-full', active && 'bg-primary')}>
            <View>
              <NavIcon name={i.icon} play={played?.[i.name] ?? 0} size={19} className={active ? 'text-primary-foreground' : 'text-muted-foreground'} />
              {calendar && fresh ? (
                <View className={cn('absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full border bg-seal', active ? 'border-primary' : 'border-background')} />
              ) : null}
            </View>
            <Text numberOfLines={1} className={cn('font-strong text-[10px] leading-[13px]', active ? 'text-primary-foreground' : 'text-muted-foreground')}>
              {i.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One place alone, in the round button beside the search field: with `onPress`, the way back to it. */
export function TabCorner({ name, onPress }: { name: string | undefined; onPress?: () => void }) {
  const place = [...NAV_ITEMS, SETTINGS].find((i) => i.name === name) ?? NAV_ITEMS[1];
  return (
    <Pressable
      testID={onPress ? 'search-back' : undefined}
      role="button"
      accessibilityLabel={place.label}
      disabled={!onPress}
      onPress={onPress}
      className="h-full w-full items-center justify-center rounded-full active:bg-accent/50">
      <NavIcon name={place.icon} play={0} size={LONE} className="text-foreground" />
    </Pressable>
  );
}
const LONE = 22;

/** The website's drawer (burger mode): slides in from the left over a toned-back page; the scrim or Escape closes it. */
function Drawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const still = useReducedMotion();
  const [shown, setShown] = useState(open);
  const x = useSharedValue(open ? 0 : -DRAWER_WIDTH);
  const fade = useSharedValue(open ? 1 : 0);
  if (open && !shown) setShown(true);
  useEffect(() => {
    if (!shown) return;
    const ease = Easing.out(Easing.cubic);
    const ms = still ? 0 : open ? 220 : 170;
    fade.set(withTiming(open ? 1 : 0, { duration: ms }));
    x.set(withTiming(open ? 0 : -DRAWER_WIDTH - 24, { duration: ms, easing: ease }));
    if (open) return;
    const gone = setTimeout(() => setShown(false), ms);
    return () => clearTimeout(gone);
  }, [open, shown, still, x, fade]);
  // Escape closes it wherever the focus is
  useEffect(() => {
    if (!open || Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const toned = useAnimatedStyle(() => ({ opacity: fade.get() }));
  return (
    <Modal visible={shown} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View className="flex-1 flex-row">
        <Scrim onPress={onClose} style={toned} />
        <Animated.View style={[{ height: '100%' }, slide]}>{children}</Animated.View>
      </View>
    </Modal>
  );
}
