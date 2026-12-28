import '../global.css';

import Constants, { ExecutionEnvironment } from 'expo-constants';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { Fragment, useEffect } from 'react';
import { Platform, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { MiniPlayer } from '@/domains/books/components/MiniPlayer';
import { DeviceSheetProvider } from '@/domains/reader/components/DeviceSheet';
import { LanguageCover } from '@/domains/shell/components/LanguageCover';
import { ToastProvider } from '@/domains/shell/components/Toast';
import { setPictureQuality, startConnection } from '@/shared/lib/connection';
import { ProgressWatcher } from '@/domains/reader/hooks/usePlaces';
import { DownloadsProvider, useDownloadsActions } from '@/domains/reader/hooks/downloads';
import { KeepOnDeviceWatcher } from '@/domains/reader/services/keep';
import { CommuteBufferWatcher } from '@/domains/reader/services/ringBuffer';
import { SmartDownloadsWatcher } from '@/domains/reader/services/smart';
import { LanguageProvider, useAccountLanguage, useLanguage, useReturnAfterLanguage } from '@/shared/i18n/language';
import { MeProvider, useMe } from '@/shared/session/me';
import { startPictureCache } from '@/domains/reader/services/pictureCache';
import { PlayerProvider } from '@/domains/books/hooks/player';
import { PrefsProvider, usePrefs } from '@/domains/settings/hooks/prefs';
import { SessionProvider, useSession } from '@/shared/session/session';
import { useColors, useSyncColorScheme } from '@/shared/lib/theme';
import { TIMING, tapped } from '@/shared/lib/timing';
import { t } from '@/shared/i18n/i18n';
import { ErrorBoundary as ErrorScreen, type ErrorBoundaryProps } from '@/shared/ui/organisms/ErrorBoundary';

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

const EMPTY_FONTS = {};
// Native prebuilt apps embed all 5 fonts via the expo-font config plugin (app.json), so only Web and Expo Go
// need runtime font registration through useFonts().
const NEED_RUNTIME_FONTS = Platform.OS === 'web' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

const onTouch = () => {
  tapped();
  return false;
};

function Navigation() {
  const { status } = useSession();
  const { prefs, loaded } = usePrefs();
  const { restored } = useMe();
  const dark = useSyncColorScheme();
  const c = useColors();
  const [fontsLoaded, fontError] = useFonts(NEED_RUNTIME_FONTS ? FONTS : EMPTY_FONTS);
  useEffect(() => setPictureQuality(prefs.pictureQuality), [prefs.pictureQuality]);
  useAccountLanguage();
  const { language, loaded: languageLoaded } = useLanguage();
  // keep the splash up until storage, language catalog, and (on web/Expo Go) fonts are in
  const ready = languageLoaded && status !== 'loading' && restored && loaded && (fontsLoaded || !!fontError);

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
      {/* (timing marks count from the touch; it is never taken from what is under it) */}
      <View style={{ flex: 1 }} onStartShouldSetResponderCapture={TIMING ? onTouch : undefined}>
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
          <Stack.Screen name="read/[id]" activityEnabled={false} options={{ headerShown: false, animation: 'fade', animationDuration: 150 }} />
          <Stack.Screen name="book/[id]" options={{ title: '', headerShown: false }} />
          <Stack.Screen name="book/read/[id]" activityEnabled={false} options={{ headerShown: false, animation: 'fade', animationDuration: 150 }} />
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

/**
 * A crash anywhere the screens below have no boundary of their own: a calm screen with "Try again" and
 * "Go home" instead of a white one (expo-router draws this in place of the layout).
 */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  // the layout may have failed before the splash screen went away
  useEffect(() => void SplashScreen.hideAsync().catch(() => {}), []);
  return (
    <SafeAreaProvider>
      <ErrorScreen {...props} where="root" />
    </SafeAreaProvider>
  );
}

function CommuteWatcherBridge() {
  const { refreshIndex } = useDownloadsActions();
  return <CommuteBufferWatcher onIndexChanged={refreshIndex} />;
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
                        <ProgressWatcher />
                        <KeepOnDeviceWatcher />
                        <SmartDownloadsWatcher />
                        <CommuteWatcherBridge />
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
