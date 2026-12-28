/**
 * The web app has no persistent offline file downloads: browsers may clear stored files at any time,
 * and pages are cached by the browser while reading anyway. The Android and iOS apps have them.
 */
import type { Merged } from '../model/merged';
import type { ChapterDetail } from '../model/types';
import type { Client } from '@/shared/api/client';
import type { OfflineEntry, OfflineIndex, OfflineQualityLevel } from '../model/offline-types';
import { t } from '@/shared/i18n/i18n';

export const offlineSupported = false;

export type DownloadOptions = {
  quality?: OfflineQualityLevel;
  source?: 'pinned' | 'ring';
  shownPoints?: number;
};

export async function loadIndex(): Promise<OfflineIndex> {
  return {};
}

export async function promoteChapter(_chapterId: number): Promise<OfflineEntry | null> {
  return null;
}

export async function downloadChapter(
  _client: Client,
  _chapterId: number,
  _onProgress?: (done: number, total: number) => void,
  _signal?: AbortSignal,
  _opts?: DownloadOptions,
): Promise<OfflineEntry> {
  throw new Error(t('Offline downloads are in the Android and iOS apps'));
}

export async function removeChapter(_chapterId: number): Promise<void> {}

export async function offlineChapter(_chapterId: number): Promise<ChapterDetail | null> {
  return null;
}

export function offlineCover(_seriesId: number): string | null {
  return null;
}

export function warmOfflineCovers(): Promise<void> {
  return Promise.resolve();
}

export async function adoptMerged(_merged: Merged): Promise<OfflineIndex | null> {
  return null;
}

export function cleanUpOffline(): Promise<void> {
  return Promise.resolve();
}
