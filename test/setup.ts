/**
 * Runs before every Vitest file (vitest.config.ts). The app's modules expect a few things React Native
 * gives them; here they get small stand-ins so the logic can be tested in Node.
 */
import { vi } from 'vitest';

(globalThis as { __DEV__?: boolean }).__DEV__ = true;
process.env.EXPO_OS ??= 'web';

/** AsyncStorage kept in memory, cleared by `AsyncStorage.clear()`. */
vi.mock('@react-native-async-storage/async-storage', () => {
  const items = new Map<string, string>();
  const AsyncStorage = {
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: string) => void items.set(key, value),
    removeItem: async (key: string) => void items.delete(key),
    multiGet: async (keys: string[]) => keys.map((k) => [k, items.get(k) ?? null]),
    multiSet: async (pairs: [string, string][]) => pairs.forEach(([k, v]) => items.set(k, v)),
    multiRemove: async (keys: string[]) => keys.forEach((k) => items.delete(k)),
    getAllKeys: async () => [...items.keys()],
    clear: async () => items.clear(),
  };
  return { default: AsyncStorage, ...AsyncStorage };
});

/**
 * Expo's native modules don't load in Node. Logic that needs one is tested with its own `vi.mock`
 * in the test file (which wins over these); everything else just needs the import to work.
 */
vi.mock('expo-router', () => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), navigate: vi.fn() },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useRootNavigationState: () => ({ key: 'root' }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
}));
vi.mock('expo-image', () => ({
  Image: Object.assign(() => null, {
    prefetch: vi.fn(async () => true),
    clearDiskCache: vi.fn(async () => true),
    clearMemoryCache: vi.fn(async () => true),
    getCachePathAsync: vi.fn(async () => null),
    configureCache: vi.fn(),
  }),
}));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'en-US', languageCode: 'en' }] }));
vi.mock('expo-network', () => ({
  getNetworkStateAsync: vi.fn(async () => ({ isConnected: true, isInternetReachable: true, type: 'WIFI' })),
  addNetworkStateListener: vi.fn(() => ({ remove: () => {} })),
  NetworkStateType: { CELLULAR: 'CELLULAR', WIFI: 'WIFI', NONE: 'NONE', UNKNOWN: 'UNKNOWN' },
}));
vi.mock('expo-battery', () => ({
  isAvailableAsync: vi.fn(async () => true),
  getBatteryLevelAsync: vi.fn(async () => 0.85),
  getBatteryStateAsync: vi.fn(async () => 2),
  isLowPowerModeEnabledAsync: vi.fn(async () => false),
  BatteryState: { UNKNOWN: 0, UNPLUGGED: 1, CHARGING: 2, FULL: 3, NOT_CHARGING: 4 },
}));
vi.mock('expo-task-manager', () => ({
  defineTask: vi.fn(),
  isTaskRegisteredAsync: vi.fn(async () => false),
  unregisterTaskAsync: vi.fn(async () => {}),
}));
vi.mock('expo-background-task', () => ({
  registerTaskAsync: vi.fn(async () => {}),
  unregisterTaskAsync: vi.fn(async () => {}),
  getStatusAsync: vi.fn(async () => 2),
  BackgroundTaskStatus: { Restricted: 1, Available: 2 },
  BackgroundTaskResult: { Success: 1, Failed: 2 },
}));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(async () => null), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock('expo-file-system', () => {
  class Directory {
    exists = false;
    constructor(..._: unknown[]) {}
    create() {}
    delete() {}
    list() {
      return [];
    }
  }
  class File {
    exists = false;
    size = 0;
    constructor(..._: unknown[]) {}
    delete() {}
  }
  return { Directory, File, Paths: { document: '/doc', cache: '/cache' } };
});
vi.mock('expo-file-system/legacy', () => ({ getInfoAsync: vi.fn(async () => ({ exists: false })) }));
vi.mock('expo-audio', () => ({ setAudioModeAsync: vi.fn(), useAudioPlayer: vi.fn(), useAudioPlayerStatus: vi.fn(() => ({})) }));

/**
 * `react-native` is react-native-web here (vitest.config.ts), but the logic is tested as it runs on a
 * phone, like jest-expo did: Platform says iOS. A test can set `Platform.OS = 'web'` and put it back.
 */
import { Platform } from 'react-native';

const platform = Platform as { OS: string; select: <T>(o: Record<string, T>) => T | undefined };
platform.OS = 'ios';
platform.select = (o) => (platform.OS in o ? o[platform.OS] : platform.OS !== 'web' && 'native' in o ? o.native : o.default);
