/** The sign-in token in the browser's local storage (the web has no keychain). */

export async function getSecret(key: string): Promise<string | null> {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export async function setSecret(key: string, value: string | null): Promise<void> {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch {
    // private mode with storage blocked: the session lasts until the tab closes
  }
}
