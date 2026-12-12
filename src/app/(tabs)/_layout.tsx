import { Tabs } from 'expo-router/js-tabs';
import { useWindowDimensions } from 'react-native';

import { AppNav } from '@/domains/shell/components/AppNav';
import { WIDE_SCREEN } from '@/shared/lib/screen';
import { useColors } from '@/shared/lib/theme';
import { t } from '@/shared/i18n/i18n';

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
      <Tabs.Screen name="index" options={{ title: t('Home') }} />
      <Tabs.Screen name="library" options={{ title: t('Library') }} />
      <Tabs.Screen name="calendar" options={{ title: t('Calendar') }} />
      <Tabs.Screen name="settings" options={{ title: t('Settings') }} />
    </Tabs>
  );
}
