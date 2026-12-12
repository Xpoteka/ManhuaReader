/**
 * Settings pages: a stack over the menu on phones; on wide screens the menu stays at the left and the
 * page beside it is swapped in place (a Slot: only the page shown is drawn).
 */
import { Slot, Stack } from 'expo-router';
import { View } from 'react-native';

import { SettingsMenu, useWideSettings } from '@/domains/settings/components/SettingsNav';
import { useColors } from '@/shared/lib/theme';

export default function SettingsLayout() {
  const wide = useWideSettings();
  const c = useColors();
  return (
    <View className="flex-1 flex-row bg-background">
      {wide ? <SettingsMenu wide /> : null}
      <View className="flex-1">{wide ? <Slot /> : <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }} />}</View>
    </View>
  );
}
