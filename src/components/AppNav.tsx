/**
 * The app's navigation: a sidebar on wide screens (web, tablets), a bottom bar on phones.
 * Used as the tab bar of (tabs)/_layout.tsx.
 */
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import type { LucideIcon } from 'lucide-react-native';
import { BookHeart, BookOpen, Download, Server, Settings, Sparkles } from 'lucide-react-native';
import { Platform, Pressable, View } from 'react-native';

import { useDownloads } from '@/lib/downloads';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

import { Icon } from './ui/icon';
import { Text } from './ui/text';

type Item = { name: string; label: string; short: string; icon: LucideIcon; group: 'library' | 'activity' | 'app' };

export const NAV_ITEMS: Item[] = [
  { name: 'index', label: 'My library', short: 'Library', icon: BookHeart, group: 'library' },
  { name: 'browse', label: 'Server library', short: 'Server', icon: Server, group: 'library' },
  { name: 'updates', label: 'Updates', short: 'Updates', icon: Sparkles, group: 'activity' },
  { name: 'downloads', label: 'Downloads', short: 'Offline', icon: Download, group: 'activity' },
  { name: 'settings', label: 'Settings', short: 'Settings', icon: Settings, group: 'app' },
];

function host(server: string | undefined): string {
  if (!server) return '';
  return server.replace(/^https?:\/\//, '');
}

export function AppNav({ state, navigateToTab, emitter, insets, wide }: BottomTabBarProps & { wide: boolean }) {
  const { supported, queue } = useDownloads();
  const { account } = useSession();
  const current = state.routes[state.index]?.name;
  const items = NAV_ITEMS.filter((i) => i.name !== 'downloads' || supported);

  const go = (name: string) => {
    const route = state.routes.find((r) => r.name === name);
    if (!route) return;
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (current !== name && !event.defaultPrevented) navigateToTab(route.key);
  };

  if (wide) {
    const group = (g: Item['group'], title?: string) => (
      <View className="gap-0.5">
        {title ? (
          <Text variant="label" className="mb-1 px-3 text-[11px]">
            {title}
          </Text>
        ) : null}
        {items
          .filter((i) => i.group === g)
          .map((i) => {
            const active = current === i.name;
            return (
              <Pressable
                key={i.name}
                testID={`nav-${i.name}`}
                role="tab"
                aria-selected={active}
                accessibilityLabel={i.label}
                onPress={() => go(i.name)}
                className={cn(
                  'h-10 flex-row items-center gap-3 rounded-lg px-3',
                  active ? 'bg-primary/10' : '',
                  Platform.select({ web: cn('transition-colors', !active && 'hover:bg-accent') }),
                )}>
                <Icon as={i.icon} size={18} className={active ? 'text-primary' : 'text-muted-foreground'} />
                <Text className={cn('flex-1 text-sm', active ? 'font-semibold text-primary' : 'font-medium text-sidebar-foreground')}>
                  {i.label}
                </Text>
                {i.name === 'downloads' && queue.length ? (
                  <View className="min-w-5 items-center rounded-full bg-primary px-1.5">
                    <Text className="text-[11px] font-bold text-primary-foreground">{queue.length}</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
      </View>
    );
    return (
      <View
        role="tablist"
        className="w-64 gap-6 border-r border-border bg-sidebar px-3"
        style={{ paddingTop: insets.top + 18, paddingBottom: insets.bottom + 14, paddingLeft: insets.left + 12 }}>
        <View className="flex-row items-center gap-3 px-2">
          <View className="h-9 w-9 items-center justify-center rounded-xl bg-primary shadow-sm shadow-primary/30">
            <Icon as={BookOpen} size={18} className="text-primary-foreground" />
          </View>
          <View className="flex-1">
            <Text className="text-base font-bold tracking-tight">ManhuaReader</Text>
            <Text numberOfLines={1} className="text-xs text-muted-foreground">
              {host(account?.server)}
            </Text>
          </View>
        </View>
        {group('library', 'Library')}
        {group('activity', 'Activity')}
        <View className="flex-1" />
        {group('app')}
        <View className="flex-row items-center gap-3 rounded-xl border border-border bg-background/60 p-2.5 dark:bg-card">
          <View className="h-8 w-8 items-center justify-center rounded-full bg-muted">
            <Text className="text-sm font-semibold uppercase">{(account?.username ?? 'o').slice(0, 1)}</Text>
          </View>
          <View className="flex-1">
            <Text numberOfLines={1} className="text-sm font-medium">
              {account?.username ?? 'Owner'}
            </Text>
            <Text numberOfLines={1} className="text-xs text-muted-foreground">
              Signed in
            </Text>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View
      role="tablist"
      className="flex-row border-t border-border bg-background/95 px-2 pt-1.5"
      style={{ paddingBottom: Math.max(insets.bottom, 8), paddingLeft: insets.left + 8, paddingRight: insets.right + 8 }}>
      {items.map((i) => {
        const active = current === i.name;
        return (
          <Pressable
            key={i.name}
            testID={`nav-${i.name}`}
            role="tab"
            aria-selected={active}
            accessibilityLabel={i.label}
            onPress={() => go(i.name)}
            className="flex-1 items-center gap-1 py-1">
            <View className={cn('h-8 w-14 items-center justify-center rounded-full', active && 'bg-primary/15')}>
              <Icon as={i.icon} size={20} className={active ? 'text-primary' : 'text-muted-foreground'} />
              {i.name === 'downloads' && queue.length ? <View className="absolute right-2.5 top-1 h-2 w-2 rounded-full bg-primary" /> : null}
            </View>
            <Text className={cn('text-[11px]', active ? 'font-semibold text-primary' : 'font-medium text-muted-foreground')}>{i.short}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
