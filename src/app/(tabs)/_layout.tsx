import { Tabs } from 'expo-router/js-tabs';
import { useWindowDimensions } from 'react-native';

import { AppNav } from '@/components/AppNav';
import { useDownloads } from '@/lib/downloads';
import { WIDE_SCREEN } from '@/lib/layout';
import { useColors } from '@/lib/theme';

export default function TabsLayout() {
  const c = useColors();
  const { width } = useWindowDimensions();
  const { supported } = useDownloads();
  const wide = width >= WIDE_SCREEN;
  return (
    <Tabs
      tabBar={(props) => <AppNav {...props} wide={wide} />}
      screenOptions={{ headerShown: false, tabBarPosition: wide ? 'left' : 'bottom', sceneStyle: { backgroundColor: c.bg } }}>
      <Tabs.Screen name="index" options={{ title: 'My library' }} />
      <Tabs.Screen name="browse" options={{ title: 'Server library' }} />
      <Tabs.Screen name="updates" options={{ title: 'Updates' }} />
      <Tabs.Screen name="downloads" options={{ title: 'Downloads', href: supported ? undefined : null }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
    </Tabs>
  );
}
