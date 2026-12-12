/** On the web the browser keeps pictures, within its own limits: nothing to do here (pictureCache.ts). */
export const LIMIT_MB = 0;
export const pictureCacheSupported = false;
export function startPictureCache(): void {}
export function notePage(_chapterId: number, _key: string): void {}
export async function forgetOldPages(): Promise<number> {
  return 0;
}
export function storageUse(): { kept: number; saved: number } {
  return { kept: 0, saved: 0 };
}
export async function clearPictures(): Promise<void> {}
