import { Tabs } from 'expo-router/js-tabs';
import { View } from 'react-native';

import { ClockStrip } from '@/domains/shell/components/ClockStrip';
import { AppNav } from '@/domains/shell/components/AppNav';
import { useNavMode } from '@/shared/lib/screen';
import { useColors } from '@/shared/lib/theme';
import { t } from '@/shared/i18n/i18n';
import { ErrorBoundary as ErrorScreen, type ErrorBoundaryProps } from '@/shared/ui/organisms/ErrorBoundary';

/** A crash in a tab: the calm error screen, with "Try again" and "Go home" (expo-router). */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ErrorScreen {...props} where="tabs" />;
}

/** Where the navigation sits: the apps' floating tab bar at the bottom, the website's sidebar, or its top bar (navMode). */
const POSITION = { bar: 'bottom', sidebar: 'left', burger: 'top' } as const;

export default function TabsLayout() {
  const c = useColors();
  const mode = useNavMode();
  // activityEnabled: a tab out of view keeps its state but stops drawing and running (React Activity),
  // so the other tabs and their long lists don't slow down the one in use
  return (
    <View style={{ flex: 1 }}>
      <Tabs
        activityEnabled
        tabBar={(props) => <AppNav {...props} mode={mode} />}
        screenOptions={{ headerShown: false, tabBarPosition: POSITION[mode], sceneStyle: { backgroundColor: c.bg } }}>
        <Tabs.Screen name="index" options={{ title: t('Home') }} />
        <Tabs.Screen name="library" options={{ title: t('Library') }} />
        <Tabs.Screen name="calendar" options={{ title: t('Calendar') }} />
        <Tabs.Screen name="settings" options={{ title: t('Settings') }} />
      </Tabs>
      <ClockStrip />
    </View>
  );
}
