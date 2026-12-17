import * as SecureStore from 'expo-secure-store';
import { describe, expect, it, vi } from 'vitest';

import { getSecret, setSecret } from './secure';

describe('secure storage', () => {
  it('never throws when the keychain refuses a write or a delete', async () => {
    vi.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('keychain locked'));
    vi.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('keychain locked'));
    await expect(setSecret('k', 'v')).resolves.toBeUndefined();
    await expect(setSecret('k', null)).resolves.toBeUndefined();
  });

  it('reads null when the keychain refuses a read', async () => {
    vi.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('restored on another device'));
    await expect(getSecret('k')).resolves.toBeNull();
  });

  it('writes and deletes', async () => {
    await setSecret('k', 'v');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('k', 'v');
    await setSecret('k', null);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('k');
  });
});
