/**
 * The folders an admin can pick as libraries in Settings (1.22.0), and the folder browser behind it.
 *
 * In Docker, ManhuaReader only sees the folders mounted into its container. The places it offers
 * are those mounts (read from /proc/self/mountinfo: the volumes in the app's YAML) plus the folders
 * in MANHUAREADER_LIBRARY_ROOTS. A library must be one of them or inside one. The data folder
 * (database, secrets) and the system's own mounts are never offered.
 */
import { type Dirent, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, resolve, sep } from 'node:path';
import { type Say, sayIn } from './i18n.ts';

/** File systems that are never someone's media: the kernel's own, memory, the image itself. */
const SYSTEM_TYPES = new Set([
  'proc',
  'sysfs',
  'tmpfs',
  'devtmpfs',
  'devpts',
  'mqueue',
  'cgroup',
  'cgroup2',
  'overlay',
  'securityfs',
  'debugfs',
  'tracefs',
  'bpf',
  'pstore',
  'hugetlbfs',
  'configfs',
  'fusectl',
  'nsfs',
  'autofs',
  'binfmt_misc',
  'rpc_pipefs',
  'squashfs',
]);

/** Places inside the container that hold the system, never a library. */
const SYSTEM_DIRS = ['/proc', '/sys', '/dev', '/run', '/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/boot', '/var', '/app', '/opt', '/root'];

/** Folder names a NAS or a Mac leaves around, never series. */
const HIDDEN = new Set(['@eaDir', '#recycle', '#snapshot', 'lost+found', '$RECYCLE.BIN', 'System Volume Information']);

/** The most folders one listing returns. */
export const MAX_FOLDERS = 1000;

export function inside(path: string, root: string): boolean {
  return path === root || root === sep || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

/** Mount points from a mountinfo file (Linux); none elsewhere or when it can't be read. */
export function readMounts(file = '/proc/self/mountinfo'): string[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const line of text.split('\n')) {
    // "36 35 98:0 /mnt1 /mnt/parent rw,noatime master:1 - ext3 /dev/root rw,errors=continue"
    const [left, right] = line.split(' - ');
    if (!left || !right) continue;
    const point = left.split(' ')[4];
    const type = right.split(' ')[0];
    if (!point || !type || SYSTEM_TYPES.has(type)) continue;
    out.push(point.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8))));
  }
  return out;
}

export type FolderPlacesOptions = {
  /** MANHUAREADER_LIBRARY_ROOTS (and the book folders): always offered. Empty: any folder may be added. */
  roots: string[];
  /** The mounted folders, from readMounts(). */
  mounts: string[];
  /** Never offered, nor anything inside them or holding them: the data folder, the web app. */
  hidden: string[];
};

/**
 * The top folders an admin picks from: mounted volumes and the configured roots, the outermost of each
 * nest, sorted. With no roots set and nothing mounted, the whole disk ("/").
 */
export function folderPlaces(o: FolderPlacesOptions): string[] {
  const hidden = o.hidden.filter(Boolean).map((h) => resolve(h));
  const mounts = o.mounts
    .filter(Boolean)
    .map((p) => resolve(p))
    .filter((p) => p !== sep && !SYSTEM_DIRS.some((s) => inside(p, s)));
  const candidates = [...o.roots.filter(Boolean).map((p) => resolve(p)), ...mounts]
    .filter((p) => !hidden.some((h) => inside(p, h) || inside(h, p)))
    .filter((p) => {
      try {
        return statSync(p).isDirectory();
      } catch {
        return o.roots.map((r) => resolve(r)).includes(p); // a root that is not mounted (yet) still shows, as missing
      }
    });
  const unique = [...new Set(candidates)].sort();
  const top = unique.filter((p) => !unique.some((q) => q !== p && inside(p, q)));
  if (!top.length && !o.roots.filter(Boolean).length) return [sep];
  return top;
}

/** Whether a library may be at this path: inside one of the places (any folder when no roots are set). */
export function allowedPath(path: string, o: FolderPlacesOptions): boolean {
  const p = resolve(path);
  const hidden = o.hidden.filter(Boolean).map((h) => resolve(h));
  if (hidden.some((h) => inside(p, h) || inside(h, p))) return false;
  if (!o.roots.filter(Boolean).length) return true;
  return folderPlaces(o).some((place) => inside(p, place));
}

export type FolderEntry = { name: string; path: string };

/** The folders right inside a folder, sorted by name, without hidden and system ones. */
export function listFolders(path: string): {
  folders: FolderEntry[];
  more: boolean;
} {
  let entries: Dirent[];
  try {
    entries = readdirSync(path, { withFileTypes: true });
  } catch {
    throw new Error(`ManhuaReader can't open ${path}`);
  }
  const folders: FolderEntry[] = [];
  for (const e of entries) {
    if (e.name.startsWith('.') || HIDDEN.has(e.name)) continue;
    let dir = e.isDirectory();
    if (!dir && e.isSymbolicLink()) {
      try {
        dir = statSync(resolve(path, e.name)).isDirectory();
      } catch {
        dir = false;
      }
    }
    if (dir) folders.push({ name: e.name, path: resolve(path, e.name) });
  }
  folders.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: 'base',
    }),
  );
  return {
    folders: folders.slice(0, MAX_FOLDERS),
    more: folders.length > MAX_FOLDERS,
  };
}

/** The real path (links followed), or the path itself when it doesn't exist. */
export function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * What to tell an admin who typed a folder ManhuaReader can't see: it runs in a container and sees
 * only what is mounted. A NAS path (like /mnt/pool/manga) gets the YAML line that would mount it.
 */
export function notMountedHelp(typed: string, places: string[], say: Say = sayIn('en')): string {
  const p = resolve(typed.trim());
  const seen = places.length && places[0] !== sep ? ' ' + say('It sees {places}.', { places: places.join(', ') }) : '';
  return `${say("ManhuaReader doesn't see a folder at {path}: it runs in a container and only sees the folders mounted into it.", { path: p })}${seen} ${mountHow(p, say)}`;
}

/** How to make a folder pickable: the YAML line for a NAS path, or the general steps. */
export function mountHow(typed: string, say: Say = sayIn('en')): string {
  const p = resolve(typed.trim());
  const name = basename(p) || 'library2';
  const nasLike = /^\/(mnt|volume\d*|share|srv|media|Volumes)\//.test(p) && dirname(p) !== sep;
  return nasLike
    ? say('If {path} is a folder on the NAS, add {line} under volumes in ManhuaReader\'s YAML, restart the app, then pick {folder} here.', { path: p, line: `"- ${p}:/${name}:ro"`, folder: `/${name}` })
    : say('To add another folder, mount it into ManhuaReader (a volume in its YAML, read only is enough), restart the app, then pick it here.');
}
