/** The sign-in token, in the Keychain (iOS) or Keystore-backed storage (Android). */
import * as SecureStore from 'expo-secure-store';

export async function getSecret(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null; // e.g. restored from a backup on another device: sign in again
  }
}

/**
 * Never throws: a keychain that refuses (locked before the first unlock, a broken Keystore) must not
 * stop a sign-in or a sign-out. The sign-in then lasts until the app closes.
 */
export async function setSecret(key: string, value: string | null): Promise<void> {
  try {
    if (value === null) await SecureStore.deleteItemAsync(key);
    else await SecureStore.setItemAsync(key, value);
  } catch {
    // kept in memory only this time
  }
}
