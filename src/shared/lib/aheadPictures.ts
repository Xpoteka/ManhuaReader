/**
 * Covers of the next rows, fetched before they scroll in (1.46.0). A list draws a few screens ahead by itself,
 * a few rows at a time; a quick flick outruns that, and showed blocks of colour. Fetched here they only have to
 * be drawn. Each picture once, never on mobile data or a slow connection.
 */
import { Image } from 'expo-image';
import { PixelRatio, Platform } from 'react-native';

import type { Client } from '@/shared/api/client';
import { lite } from './connection';
import { pickSize } from './pictures';

const asked = new Set<string>();
const MOST = 1_000;

/** `paths`: API paths of pictures shown `width` points wide. Never fails. */
export function fetchPicturesAhead(client: Client | null, paths: (string | null | undefined)[], width: number): void {
  if (!client || lite()) return;
  const uris: string[] = [];
  for (const path of paths) {
    if (!path) continue;
    const pic = client.picture(path, pickSize(path, width, PixelRatio.get()).size);
    if (asked.has(pic.cacheKey)) continue;
    asked.add(pic.cacheKey);
    // Kept under the key `Picture` looks for: in the apps that is the address without the token, so there the
    // sign-in goes in a header (a prefetch can't be given a key of its own)
    uris.push(Platform.OS === 'web' ? pic.uri : pic.cacheKey);
  }
  while (asked.size > MOST) asked.delete(asked.keys().next().value!);
  if (!uris.length) return;
  const got =
    Platform.OS === 'web' || !client.token
      ? Image.prefetch(uris, 'disk')
      : Image.prefetch(uris, { cachePolicy: 'disk', headers: { Authorization: `Bearer ${client.token}` } });
  void got.catch(() => false);
}

/** Tests start with nothing fetched. */
export const forgetAhead = () => asked.clear();
