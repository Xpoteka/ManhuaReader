/**
 * expo-router for Storybook: components link and navigate, but a story has no app around it. Links draw
 * their child and do nothing; `router` calls are recorded on `navigation` for a story to check.
 */
import { Children, cloneElement, isValidElement, useEffect, type ReactElement, type ReactNode } from 'react';
import { Text } from 'react-native';

export type Href = string | { pathname: string; params?: Record<string, string | number | undefined> };

export const navigation: { calls: [string, Href][] } = { calls: [] };
const record = (kind: string) => (href: Href) => void navigation.calls.push([kind, href]);

export const router = {
  push: record('push'),
  replace: record('replace'),
  navigate: record('navigate'),
  back: () => void navigation.calls.push(['back', '']),
  canGoBack: () => false,
  setParams: () => {},
};
export const useRouter = () => router;
export const useLocalSearchParams = () => ({});
export const useGlobalSearchParams = () => ({});
export const usePathname = () => '/';
export const useSegments = () => [] as string[];
export const useNavigation = () => ({ setOptions: () => {}, addListener: () => () => {} });
export const useFocusEffect = (effect: () => void | (() => void)) => useEffect(effect, [effect]);
export const useRootNavigationState = () => ({ key: 'story' });

export function Link({ href, asChild, children, ...props }: { href: Href; asChild?: boolean; children: ReactNode }) {
  const go = () => record('push')(href);
  if (asChild && isValidElement(children)) {
    const child = Children.only(children) as ReactElement<{ onPress?: () => void }>;
    return cloneElement(child, { onPress: child.props.onPress ?? go });
  }
  return (
    <Text role="link" onPress={go} {...props}>
      {children}
    </Text>
  );
}
