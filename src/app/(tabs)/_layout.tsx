import { Tabs } from 'expo-router/js-tabs';
import { useWindowDimensions } from 'react-native';

import { Icon, IconName } from '@/components/ui';
import { useDownloads } from '@/lib/downloads';
import { useColors } from '@/lib/theme';

export default function TabsLayout() {
  const c = useColors();
  const { width } = useWindowDimensions();
  const { supported, queue } = useDownloads();
  const wide = width >= 900;
  const icon = (name: IconName) =>
    function TabIcon({ color }: { color: unknown }) {
      return <Icon name={name} color={typeof color === 'string' ? color : undefined} />;
    };
  return (
    <Tabs
      screenOptions={{
        tabBarPosition: wide ? 'left' : 'bottom',
        tabBarVariant: wide ? 'material' : 'uikit',
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.muted,
        tabBarStyle: wide ? { backgroundColor: c.card, borderColor: c.border, width: 210 } : { backgroundColor: c.card, borderColor: c.border },
        headerStyle: { backgroundColor: c.card },
        headerTintColor: c.text,
        sceneStyle: { backgroundColor: c.bg },
      }}>
      <Tabs.Screen name="index" options={{ title: 'Library', tabBarIcon: icon('bookshelf') }} />
      <Tabs.Screen name="updates" options={{ title: 'Updates', tabBarIcon: icon('new-box') }} />
      <Tabs.Screen
        name="downloads"
        options={{
          title: 'Downloads',
          tabBarIcon: icon('download-circle-outline'),
          tabBarBadge: queue.length || undefined,
          href: supported ? undefined : null,
        }}
      />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: icon('cog-outline') }} />
    </Tabs>
  );
}
