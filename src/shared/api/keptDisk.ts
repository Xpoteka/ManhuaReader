/** Where kept answers live on Android and iOS: files in the cache folder (kept.ts). */
import { Directory, File, Paths } from 'expo-file-system';

export type KeptDisk = {
  folders: () => Promise<string[]>;
  list: (folder: string) => Promise<{ name: string; size: number; at: number }[]>;
  read: (folder: string, name: string) => Promise<string | null>;
  write: (folder: string, name: string, text: string) => Promise<void>;
  remove: (folder: string, name: string) => Promise<void>;
  drop: (folder: string) => Promise<void>;
};

const root = () => new Directory(Paths.cache, 'kept');

export const keptDisk: KeptDisk = {
  async folders() {
    const dir = root();
    if (!dir.exists) return [];
    return dir.list().flatMap((d) => (d instanceof Directory ? [d.name] : []));
  },
  async list(folder) {
    const dir = new Directory(root(), folder);
    if (!dir.exists) return [];
    return dir.list().flatMap((f) => (f instanceof File ? [{ name: f.name, size: f.size ?? 0, at: f.modificationTime ?? 0 }] : []));
  },
  async read(folder, name) {
    const f = new File(root(), folder, name);
    return f.exists ? f.text() : null;
  },
  async write(folder, name, text) {
    const dir = new Directory(root(), folder);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    await new File(dir, name).write(text);
  },
  async remove(folder, name) {
    const f = new File(root(), folder, name);
    if (f.exists) f.delete();
  },
  async drop(folder) {
    const dir = new Directory(root(), folder);
    if (dir.exists) dir.delete();
  },
};
