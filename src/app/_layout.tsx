import '../global.css';

import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { Fragment, useEffect } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { MiniPlayer } from '@/domains/books/components/MiniPlayer';
import { DeviceSheetProvider } from '@/domains/reader/components/DeviceSheet';
import { LanguageCover } from '@/domains/shell/components/LanguageCover';
import { ToastProvider } from '@/domains/shell/components/Toast';
import { setPictureQuality, startConnection } from '@/shared/lib/connection';
import { DownloadsProvider } from '@/domains/reader/hooks/downloads';
import { useKeepOnDevice } from '@/domains/reader/services/keep';
import { LanguageProvider, useAccountLanguage, useLanguage, useReturnAfterLanguage } from '@/shared/i18n/language';
import { MeProvider } from '@/shared/session/me';
import { startPictureCache } from '@/domains/reader/services/pictureCache';
import { PlayerProvider } from '@/domains/books/hooks/player';
import { PrefsProvider, usePrefs } from '@/domains/settings/hooks/prefs';
import { SessionProvider, useSession } from '@/shared/session/session';
import { useColors, useSyncColorScheme } from '@/shared/lib/theme';
import { t } from '@/shared/i18n/i18n';

void SplashScreen.preventAutoHideAsync().catch(() => {});
// pictures kept on the phone have a ceiling, and the connection decides how heavy they are (1.25.0)
startPictureCache();
startConnection();

/** The faces of Ink & Seal: each weight is its own family (see tailwind.config.js). */
const FONTS = {
  'MochiyPopOne-Regular': require('../../assets/fonts/MochiyPopOne-Regular.ttf'),
  'RoundedMplus1c-Regular': require('../../assets/fonts/RoundedMplus1c-Regular.ttf'),
  'RoundedMplus1c-Medium': require('../../assets/fonts/RoundedMplus1c-Medium.ttf'),
  'RoundedMplus1c-Bold': require('../../assets/fonts/RoundedMplus1c-Bold.ttf'),
  'RoundedMplus1c-ExtraBold': require('../../assets/fonts/RoundedMplus1c-ExtraBold.ttf'),
};

function Navigation() {
  const { status } = useSession();
  const { prefs, loaded } = usePrefs();
  const dark = useSyncColorScheme();
  const c = useColors();
  const [fontsLoaded, fontError] = useFonts(FONTS);
  useKeepOnDevice();
  useEffect(() => setPictureQuality(prefs.pictureQuality), [prefs.pictureQuality]);
  useAccountLanguage();
  const { language } = useLanguage();
  // keep the splash up until the fonts are in (a font that fails to load falls back to the platform's)
  const ready = status !== 'loading' && loaded && (fontsLoaded || !!fontError);

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return null;
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, background: c.bg, card: c.card, text: c.text, border: c.border, primary: c.seal },
  };
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <View style={{ flex: 1 }}>
        {/* a new language draws the screens again (see language.tsx), under LanguageCover */}
        <Fragment key={language}>
          <Screens status={status} />
        </Fragment>
        <LanguageCover />
      </View>
    </ThemeProvider>
  );
}

/** Every screen, drawn again from the start when the language changes. */
function Screens({ status }: { status: ReturnType<typeof useSession>['status'] }) {
  const c = useColors();
  useReturnAfterLanguage(status === 'signedIn');
  return (
    <>
      {/* a screen with two or more above it stops drawing and running until it is back on top (React Activity);
          the readers and the player never do, so a book or chapter never loses its place */}
      <Stack
        activityEnabled
        screenOptions={{
          headerStyle: { backgroundColor: c.bg },
          headerTintColor: c.text,
          headerShadowVisible: false,
          headerTitleStyle: { fontFamily: 'RoundedMplus1c-Bold' },
          contentStyle: { backgroundColor: c.bg },
        }}>
        <Stack.Protected guard={status === 'signedIn'}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: t('Library') }} />
          <Stack.Screen name="series/[id]" options={{ title: '', headerShown: false }} />
          <Stack.Screen name="more/[kind]" options={{ title: '', headerShown: false }} />
          <Stack.Screen name="people/index" options={{ title: t('People'), headerShown: false }} />
          <Stack.Screen name="people/[id]" options={{ title: '', headerShown: false }} />
          <Stack.Screen name="requests" options={{ title: t('Ask for a series'), headerShown: false }} />
          <Stack.Screen name="search" options={{ title: t('Search'), headerShown: false, animation: 'fade' }} />
          <Stack.Screen name="updates" options={{ headerShown: false }} />
          <Stack.Screen name="read/[id]" activityEnabled={false} options={{ headerShown: false, animation: 'fade' }} />
          <Stack.Screen name="book/[id]" options={{ title: '', headerShown: false }} />
          <Stack.Screen name="book/read/[id]" activityEnabled={false} options={{ headerShown: false, animation: 'fade' }} />
          <Stack.Screen name="book/listen/[id]" activityEnabled={false} options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        </Stack.Protected>
        <Stack.Protected guard={status !== 'signedIn'}>
          <Stack.Screen name="login" options={{ headerShown: false, title: t('Sign in') }} />
        </Stack.Protected>
      </Stack>
      {/* the audiobook that is playing, over every screen (1.16.0; it used to be on the tabs only) */}
      {status === 'signedIn' ? <MiniPlayer /> : null}
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <LanguageProvider>
          <SessionProvider>
            <MeProvider>
              <PrefsProvider>
                <PlayerProvider>
                  <DownloadsProvider>
                    <DeviceSheetProvider>
                      <ToastProvider>
                        <Navigation />
                      </ToastProvider>
                    </DeviceSheetProvider>
                  </DownloadsProvider>
                </PlayerProvider>
              </PrefsProvider>
            </MeProvider>
          </SessionProvider>
        </LanguageProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
