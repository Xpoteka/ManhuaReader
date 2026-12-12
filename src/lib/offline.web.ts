/**
 * The web app has no offline downloads: browsers may clear stored files at any time, and the
 * pages are cached by the browser while reading anyway. The Android and iOS apps have them.
 */
import type { ChapterDetail, Client } from './api';
import type { OfflineEntry, OfflineIndex } from './offline-types';
import { t } from './i18n';

export const offlineSupported = false;

export async function loadIndex(): Promise<OfflineIndex> {
  return {};
}

export async function downloadChapter(_client: Client, _chapterId: number): Promise<OfflineEntry> {
  throw new Error(t('Offline downloads are in the Android and iOS apps'));
}

export async function removeChapter(_chapterId: number): Promise<void> {}

export async function offlineChapter(_chapterId: number): Promise<ChapterDetail | null> {
  return null;
}

export function offlineCover(_seriesId: number): string | null {
  return null;
}
