/**
 * The screen a route's error boundary shows (expo-router: a layout or screen exports `ErrorBoundary`):
 * the vein on sakura, what is safe, "Try again" (draws the route again) and "Go home". The error goes to
 * `reportError` once, where a crash reporter can be plugged in.
 */
import { router } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';

import { t } from '@/shared/i18n/i18n';
import { reportError } from '@/shared/lib/report';
import { Text } from '@/shared/ui/atoms/text';
import { Button } from '@/shared/ui/molecules/button';
import { Empty } from './states';

export type ErrorBoundaryProps = {
  /** What was thrown. */
  error: Error;
  /** Draws the route again (expo-router clears the error). */
  retry: () => Promise<void>;
  /** Where the boundary sits, for the report ("root", "tabs"). */
  where?: string;
  /** Goes to Home; by default replaces the route with "/" and draws it again. */
  onHome?: () => void;
};

/** The error's own words help while building the app; readers see only the calm text. */
const DEV = typeof __DEV__ !== 'undefined' && __DEV__;

function goHome(retry: () => Promise<void>) {
  try {
    router.replace('/');
  } catch {
    // no navigator yet (the root layout itself failed): drawing it again starts at Home
  }
  void retry();
}

export function ErrorBoundary({ error, retry, where, onHome }: ErrorBoundaryProps) {
  useEffect(() => {
    reportError(error, { boundary: where ?? 'route' });
  }, [error, where]);

  return (
    <View testID="error-boundary" className="flex-1 items-center justify-center bg-background">
      <Empty symbol="vein" stock="sakura" title={t('Something went wrong')} text={t('This screen stopped working. Your library, reading progress and downloads are safe.')}>
        <Button title={t('Try again')} icon="refresh" onPress={() => void retry()} />
        <Button title={t('Go home')} icon="home" variant="outline" onPress={onHome ?? (() => goHome(retry))} />
        {DEV && error?.message ? (
          <Text variant="caption" className="text-center text-muted-foreground" style={{ maxWidth: 300 }} selectable>
            {error.message}
          </Text>
        ) : null}
      </Empty>
    </View>
  );
}
