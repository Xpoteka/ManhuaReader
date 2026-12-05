/** Small JSON values kept on the device (settings, the server address, pending progress). */
import AsyncStorage from '@react-native-async-storage/async-storage';

export async function load<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw === null ? fallback : { ...fallbackObject(fallback), ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

function fallbackObject<T>(v: T): object {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as object) : {};
}

export async function loadRaw<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export async function save(key: string, value: unknown): Promise<void> {
  try {
    if (value === undefined || value === null) await AsyncStorage.removeItem(key);
    else await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or unavailable: settings fall back to defaults next time
  }
}
