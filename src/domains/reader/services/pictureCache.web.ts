/** On the web the browser keeps pictures, within its own limits: nothing to do here (pictureCache.ts). */
export const LIMIT_MB = 0;
export const pictureCacheSupported = false;
export function startPictureCache(): void {}
export function notePage(_chapterId: number, _key: string, _ahead?: boolean): void {}
export async function forgetOldPages(): Promise<number> {
  return 0;
}
export async function keptBytes(): Promise<number> {
  return 0;
}
export async function clearPictures(): Promise<void> {}
