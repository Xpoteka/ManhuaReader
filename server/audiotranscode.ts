/**
 * Optional low-bandwidth spoken-word Opus transcoding for audiobooks (docs/resilient-reading-paper.md §8).
 *
 * When a mobile client requests `?lite=1` on an audiobook file and `ffmpeg` is available on the host,
 * transcodes to 28 kbps mono VBR Opus in Ogg (~12.6 MB/hr vs 58–86 MB/hr for 128–192 kbps MP3/M4B)
 * and caches the result under `<data>/shrunk/audio`. Always fails soft to null when `ffmpeg` is absent
 * or transcoding fails, preserving ManhuaReader's zero-mandatory-dependency design.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

let ffmpegAvailable: boolean | null = null;

function checkFfmpeg(): Promise<boolean> {
  if (ffmpegAvailable !== null) return Promise.resolve(ffmpegAvailable);
  return new Promise((resolve) => {
    execFile('ffmpeg', ['-version'], { timeout: 3_000 }, (err) => {
      ffmpegAvailable = !err;
      resolve(ffmpegAvailable);
    });
  });
}

export class AudioTranscoder {
  readonly dir: string;
  private inflight = new Map<string, Promise<string | null>>();

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'shrunk', 'audio');
  }

  /** Returns path to cached 28 kbps mono Opus copy, or null if unavailable / not smaller. */
  async getLite(sourcePath: string, bitrateKbps = 28): Promise<string | null> {
    if (!(await checkFfmpeg())) return null;
    let st;
    try {
      st = statSync(sourcePath);
    } catch {
      return null;
    }
    const id = createHash('sha1').update(`${sourcePath}|${st.size}|${Math.floor(st.mtimeMs)}|opus${bitrateKbps}`).digest('hex');
    const outPath = join(this.dir, `${id}.ogg`);
    if (existsSync(outPath)) return outPath;
    const running = this.inflight.get(id);
    if (running) return running;
    const job = this.encode(sourcePath, outPath, st.size, bitrateKbps).finally(() => this.inflight.delete(id));
    this.inflight.set(id, job);
    return job;
  }

  private encode(sourcePath: string, outPath: string, sourceSize: number, bitrateKbps: number): Promise<string | null> {
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${outPath}.${process.pid}.tmp.ogg`;
    return new Promise((resolve) => {
      execFile(
        'ffmpeg',
        ['-y', '-v', 'error', '-i', sourcePath, '-vn', '-c:a', 'libopus', '-b:a', `${bitrateKbps}k`, '-ac', '1', '-application', 'voip', '-vbr', 'on', tmp],
        { timeout: 120_000 },
        (err) => {
          if (err) {
            try {
              if (existsSync(tmp)) unlinkSync(tmp);
            } catch {
              // ignore
            }
            return resolve(null);
          }
          try {
            const outSt = statSync(tmp);
            if (outSt.size >= sourceSize * 0.9) {
              unlinkSync(tmp);
              return resolve(null);
            }
            renameSync(tmp, outPath);
            resolve(outPath);
          } catch {
            resolve(null);
          }
        },
      );
    });
  }
}
