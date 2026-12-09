import { Tabs } from 'expo-router/js-tabs';
import { useWindowDimensions } from 'react-native';

import { AppNav } from '@/components/AppNav';
import { WIDE_SCREEN } from '@/lib/layout';
import { useColors } from '@/lib/theme';

export default function TabsLayout() {
  const c = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_SCREEN;
  // activityEnabled: a tab out of view keeps its state but stops drawing and running (React Activity),
  // so the other tabs and their long lists don't slow down the one in use
  return (
    <Tabs
      activityEnabled
      tabBar={(props) => <AppNav {...props} wide={wide} />}
      screenOptions={{ headerShown: false, tabBarPosition: wide ? 'left' : 'bottom', sceneStyle: { backgroundColor: c.bg } }}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="library" options={{ title: 'Library' }} />
      <Tabs.Screen name="calendar" options={{ title: 'Calendar' }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
    </Tabs>
  );
}
