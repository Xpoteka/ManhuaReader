/**
 * What is inside an audio file, read from its first and last bytes only: length, tags (title, author,
 * narrator, album, year, genre, description), chapters and where an embedded cover sits. MP4/M4B/M4A
 * (QuickTime and Nero chapters), MP3 (ID3v2, Xing/VBRI or a constant bit rate), FLAC and Ogg (Vorbis,
 * Opus). Nothing here decodes audio; a file it can't read gives what it could find.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

export const AUDIO_EXT = /\.(m4b|m4a|mp4|aac|mp3|flac|ogg|oga|opus|wav)$/i;

export type AudioTags = {
  title?: string;
  artist?: string;
  album_artist?: string;
  album?: string;
  composer?: string;
  narrator?: string;
  year?: string;
  genre?: string;
  description?: string;
  track?: number;
  disc?: number;
};

/** A chapter mark inside one file, in seconds from its start. */
export type AudioMark = { title: string; start: number };

/** Where a cover picture is in the file: read `length` bytes at `offset`. */
export type EmbeddedPicture = { offset: number; length: number; type: string };

export type AudioProbe = { duration: number | null; tags: AudioTags; chapters: AudioMark[]; picture: EmbeddedPicture | null };

const AUDIO_TYPES: Record<string, string> = {
  m4b: 'audio/mp4',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
};

export function audioType(name: string): string {
  return AUDIO_TYPES[name.toLowerCase().split('.').pop() ?? ''] ?? 'application/octet-stream';
}

class Reader {
  fd: number;
  size: number;
  constructor(fd: number) {
    this.fd = fd;
    this.size = fstatSync(fd).size;
  }
  read(offset: number, length: number): Buffer {
    const len = Math.max(0, Math.min(length, this.size - offset));
    const buf = Buffer.alloc(len);
    let got = 0;
    while (got < len) {
      const n = readSync(this.fd, buf, got, len - got, offset + got);
      if (!n) break;
      got += n;
    }
    return got === len ? buf : buf.subarray(0, got);
  }
}

export function probeAudio(path: string): AudioProbe {
  const fd = openSync(path, 'r');
  try {
    const r = new Reader(fd);
    const head = r.read(0, 12);
    const ext = path.toLowerCase().split('.').pop() ?? '';
    try {
      if (head.length >= 8 && head.toString('latin1', 4, 8) === 'ftyp') return probeMp4(r);
      if (head.toString('latin1', 0, 4) === 'fLaC') return probeFlac(r);
      if (head.toString('latin1', 0, 4) === 'OggS') return probeOgg(r);
      if (head.toString('latin1', 0, 3) === 'ID3' || ext === 'mp3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return probeMp3(r);
      if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WAVE') return probeWav(r);
    } catch {
      // a damaged file: whatever was found is lost, the file is still listed
    }
    return { duration: null, tags: {}, chapters: [], picture: null };
  } finally {
    closeSync(fd);
  }
}

const clean = (s: string | undefined): string | undefined => {
  const v = s?.replace(/\0+$/g, '').trim();
  return v ? v : undefined;
};

// ---------------------------------------------------------------------- MP4 / M4B

type Box = { type: string; start: number; size: number; body: number };

function boxes(r: Reader, from: number, to: number): Box[] {
  const out: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    const h = r.read(at, 16);
    if (h.length < 8) break;
    let size = h.readUInt32BE(0);
    const type = h.toString('latin1', 4, 8);
    let body = at + 8;
    if (size === 1) {
      if (h.length < 16) break;
      size = Number(h.readBigUInt64BE(8));
      body = at + 16;
    } else if (size === 0) size = to - at;
    if (size < 8 || at + size > to + 8) break;
    out.push({ type, start: at, size, body });
    at += size;
  }
  return out;
}

const child = (r: Reader, b: Box | undefined, type: string, skip = 0) =>
  b ? boxes(r, b.body + skip, b.start + b.size).find((x) => x.type === type) : undefined;

function probeMp4(r: Reader): AudioProbe {
  const top = boxes(r, 0, r.size);
  const moov = top.find((b) => b.type === 'moov');
  const out: AudioProbe = { duration: null, tags: {}, chapters: [], picture: null };
  if (!moov) return out;
  const mvhd = child(r, moov, 'mvhd');
  if (mvhd) {
    const b = r.read(mvhd.body, 32);
    const v = b[0];
    const scale = v === 1 ? b.readUInt32BE(20) : b.readUInt32BE(12);
    const dur = v === 1 ? Number(b.readBigUInt64BE(24)) : b.readUInt32BE(16);
    if (scale > 0) out.duration = dur / scale;
  }
  const udta = child(r, moov, 'udta');
  const meta = child(r, udta, 'meta') ?? child(r, moov, 'meta');
  // 'meta' is a full box in MP4 (4 bytes of version and flags first), a plain one in QuickTime
  const metaSkip = meta && r.read(meta.body + 4, 4).toString('latin1') === 'hdlr' ? 0 : 4;
  const ilst = child(r, meta, 'ilst', metaSkip);
  if (ilst) {
    for (const item of boxes(r, ilst.body, ilst.start + ilst.size)) {
      const data = child(r, item, 'data');
      if (!data) continue;
      const kind = r.read(data.body, 4).readUInt32BE(0) & 0xffffff;
      const valueAt = data.body + 8;
      const valueLen = data.start + data.size - valueAt;
      if (item.type === 'covr') {
        if (!out.picture && valueLen > 0) out.picture = { offset: valueAt, length: valueLen, type: kind === 14 ? 'image/png' : 'image/jpeg' };
        continue;
      }
      if (item.type === 'trkn' || item.type === 'disk') {
        const b = r.read(valueAt, 4);
        if (b.length === 4) out.tags[item.type === 'trkn' ? 'track' : 'disc'] = b.readUInt16BE(2) || undefined;
        continue;
      }
      if (valueLen > 65_536 && item.type !== '©lyr') continue;
      const text = clean(r.read(valueAt, Math.min(valueLen, 65_536)).toString('utf8'));
      const key = MP4_TAGS[item.type];
      if (key && text) (out.tags as Record<string, string>)[key] ??= text;
    }
  }
  // Chapters: Nero's chpl list, else a QuickTime chapter text track.
  const chpl = child(r, udta, 'chpl');
  if (chpl) {
    const b = r.read(chpl.body, chpl.size - 8);
    let at = 4;
    if (b[0] === 1) at += 4;
    const count = b[at++];
    for (let i = 0; i < count && at + 9 <= b.length; i++) {
      const start = Number(b.readBigUInt64BE(at)) / 10_000_000;
      const len = b[at + 8];
      const title = b.toString('utf8', at + 9, at + 9 + len);
      at += 9 + len;
      out.chapters.push({ title: title.trim() || `Chapter ${i + 1}`, start });
    }
  }
  if (!out.chapters.length) out.chapters = quickTimeChapters(r, moov);
  return out;
}

const MP4_TAGS: Record<string, Exclude<keyof AudioTags, 'track' | 'disc'>> = {
  '©nam': 'title',
  '©ART': 'artist',
  aART: 'album_artist',
  '©alb': 'album',
  '©wrt': 'composer',
  '©nrt': 'narrator',
  '©day': 'year',
  '©gen': 'genre',
  desc: 'description',
  ldes: 'description',
  '©cmt': 'description',
};

function quickTimeChapters(r: Reader, moov: Box): AudioMark[] {
  const traks = boxes(r, moov.body, moov.start + moov.size).filter((b) => b.type === 'trak');
  const idOf = (t: Box) => {
    const tkhd = child(r, t, 'tkhd');
    if (!tkhd) return -1;
    const b = r.read(tkhd.body, 24);
    return b[0] === 1 ? b.readUInt32BE(20) : b.readUInt32BE(12);
  };
  let chapId = -1;
  for (const t of traks) {
    const chap = child(r, child(r, t, 'tref'), 'chap');
    if (chap) chapId = r.read(chap.body, 4).readUInt32BE(0);
  }
  const trak = traks.find((t) => idOf(t) === chapId);
  if (!trak) return [];
  const mdia = child(r, trak, 'mdia');
  const mdhd = child(r, mdia, 'mdhd');
  const stbl = child(r, child(r, mdia, 'minf'), 'stbl');
  if (!mdhd || !stbl) return [];
  const mh = r.read(mdhd.body, 24);
  const scale = mh[0] === 1 ? mh.readUInt32BE(20) : mh.readUInt32BE(12);
  const full = (type: string) => {
    const b = child(r, stbl, type);
    return b ? r.read(b.body, b.size - 8) : null;
  };
  const stts = full('stts');
  const stsz = full('stsz');
  const stsc = full('stsc');
  const stco = full('stco');
  const co64 = full('co64');
  if (!stts || !stsz || !stsc || (!stco && !co64) || !scale) return [];
  // sample start times
  const starts: number[] = [];
  let t = 0;
  for (let i = 0, n = stts.readUInt32BE(4); i < n; i++) {
    const count = stts.readUInt32BE(8 + i * 8);
    const delta = stts.readUInt32BE(12 + i * 8);
    for (let k = 0; k < count && starts.length < 2000; k++) {
      starts.push(t / scale);
      t += delta;
    }
  }
  const fixed = stsz.readUInt32BE(4);
  const sizes = starts.map((_, i) => (fixed || stsz.readUInt32BE(12 + i * 4)) as number);
  const chunkOffsets: number[] = [];
  if (co64) for (let i = 0, n = co64.readUInt32BE(4); i < n; i++) chunkOffsets.push(Number(co64.readBigUInt64BE(8 + i * 8)));
  else for (let i = 0, n = stco!.readUInt32BE(4); i < n; i++) chunkOffsets.push(stco!.readUInt32BE(8 + i * 4));
  const runs: { first: number; per: number }[] = [];
  for (let i = 0, n = stsc.readUInt32BE(4); i < n; i++) runs.push({ first: stsc.readUInt32BE(8 + i * 12), per: stsc.readUInt32BE(12 + i * 12) });
  const out: AudioMark[] = [];
  let sample = 0;
  for (let c = 0; c < chunkOffsets.length && sample < starts.length; c++) {
    const run = [...runs].reverse().find((x) => x.first <= c + 1);
    let at = chunkOffsets[c];
    for (let k = 0; k < (run?.per ?? 1) && sample < starts.length; k++, sample++) {
      const b = r.read(at, Math.min(sizes[sample], 1024));
      at += sizes[sample];
      const len = b.length >= 2 ? b.readUInt16BE(0) : 0;
      const title = b.toString('utf8', 2, 2 + len).trim();
      out.push({ title: title || `Chapter ${sample + 1}`, start: starts[sample] });
    }
  }
  return out;
}

// ---------------------------------------------------------------------- MP3

const BITRATES = {
  v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] } as Record<number, number[]>;

function syncsafe(b: Buffer, at: number): number {
  return ((b[at] & 0x7f) << 21) | ((b[at + 1] & 0x7f) << 14) | ((b[at + 2] & 0x7f) << 7) | (b[at + 3] & 0x7f);
}

function decodeText(b: Buffer): string {
  const enc = b[0];
  const body = b.subarray(1);
  if (enc === 1 || enc === 2) {
    let s = body;
    let le = enc === 1;
    if (s.length >= 2 && s[0] === 0xff && s[1] === 0xfe) ((le = true), (s = s.subarray(2)));
    else if (s.length >= 2 && s[0] === 0xfe && s[1] === 0xff) ((le = false), (s = s.subarray(2)));
    if (!le) {
      const swapped = Buffer.from(s.subarray(0, s.length - (s.length % 2)));
      swapped.swap16();
      s = swapped;
    }
    return s.toString('utf16le').replace(/\0.*$/s, '');
  }
  return body.toString(enc === 3 ? 'utf8' : 'latin1').replace(/\0.*$/s, '');
}

const ID3_TAGS: Record<string, keyof AudioTags> = {
  TIT2: 'title',
  TPE1: 'artist',
  TPE2: 'album_artist',
  TALB: 'album',
  TCOM: 'composer',
  TYER: 'year',
  TDRC: 'year',
  TCON: 'genre',
  TT2: 'title',
  TP1: 'artist',
  TP2: 'album_artist',
  TAL: 'album',
  TCM: 'composer',
  TYE: 'year',
  TCO: 'genre',
};

function probeMp3(r: Reader): AudioProbe {
  const out: AudioProbe = { duration: null, tags: {}, chapters: [], picture: null };
  let audioStart = 0;
  const h = r.read(0, 10);
  if (h.toString('latin1', 0, 3) === 'ID3') {
    const major = h[3];
    const size = syncsafe(h, 6);
    audioStart = 10 + size + (h[5] & 0x10 ? 10 : 0);
    const tag = r.read(10, Math.min(size, 8 * 1024 * 1024));
    const v22 = major === 2;
    let at = h[5] & 0x40 && !v22 ? 4 + (major === 4 ? syncsafe(tag, 0) - 4 : tag.readUInt32BE(0)) : 0;
    const ctoc: { id: string; title: string; start: number }[] = [];
    while (at + (v22 ? 6 : 10) <= tag.length) {
      const id = tag.toString('latin1', at, at + (v22 ? 3 : 4));
      if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
      const len = v22 ? tag.readUIntBE(at + 3, 3) : major === 4 ? syncsafe(tag, at + 4) : tag.readUInt32BE(at + 4);
      const bodyAt = at + (v22 ? 6 : 10);
      const body = tag.subarray(bodyAt, bodyAt + len);
      at = bodyAt + len;
      if (!len) continue;
      const key = ID3_TAGS[id];
      if (key && id[0] === 'T') {
        const v = clean(decodeText(body));
        if (v && key !== 'track' && key !== 'disc') (out.tags as Record<string, string>)[key] ??= v;
      } else if (id === 'TRCK' || id === 'TPOS') {
        const n = parseInt(decodeText(body), 10);
        if (n > 0) out.tags[id === 'TRCK' ? 'track' : 'disc'] = n;
      } else if (id === 'COMM' && body.length > 4) {
        const text = decodeText(Buffer.concat([body.subarray(0, 1), body.subarray(4)]));
        const parts = text.split('\0');
        const v = clean(parts.length > 1 ? parts.slice(1).join(' ') : parts[0]);
        if (v) out.tags.description ??= v;
      } else if ((id === 'APIC' || id === 'PIC') && !out.picture) {
        const enc = body[0];
        let p = 1;
        let mime = 'image/jpeg';
        if (id === 'APIC') {
          const end = body.indexOf(0, p);
          mime = body.toString('latin1', p, end) || mime;
          p = end + 1;
        } else {
          mime = body.toString('latin1', 1, 4).toLowerCase() === 'png' ? 'image/png' : 'image/jpeg';
          p = 4;
        }
        p += 1; // picture type
        // description, ended by one or two zero bytes
        if (enc === 1 || enc === 2) {
          while (p + 1 < body.length && !(body[p] === 0 && body[p + 1] === 0)) p += 2;
          p += 2;
        } else {
          while (p < body.length && body[p] !== 0) p++;
          p += 1;
        }
        if (!mime.includes('/')) mime = `image/${mime.toLowerCase() === 'png' ? 'png' : 'jpeg'}`;
        out.picture = { offset: 10 + bodyAt + p, length: len - p, type: mime };
      } else if (id === 'CHAP') {
        const end = body.indexOf(0);
        const start = body.readUInt32BE(end + 1) / 1000;
        let title = '';
        let p = end + 17;
        while (p + 10 <= body.length) {
          const sid = body.toString('latin1', p, p + 4);
          const slen = major === 4 ? syncsafe(body, p + 4) : body.readUInt32BE(p + 4);
          if (sid === 'TIT2') title = decodeText(body.subarray(p + 10, p + 10 + slen));
          p += 10 + slen;
        }
        ctoc.push({ id: body.toString('latin1', 0, end), title: title.trim(), start });
      }
    }
    out.chapters = ctoc.sort((a, b) => a.start - b.start).map((c, i) => ({ title: c.title || `Chapter ${i + 1}`, start: c.start }));
  }
  // The first frame: Xing/Info or VBRI give the frame count, else the bit rate gives the length.
  const buf = r.read(audioStart, 65_536);
  for (let i = 0; i + 4 < buf.length; i++) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) continue;
    const ver = (buf[i + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
    const layer = (buf[i + 1] >> 1) & 3; // 1 = layer III
    const bri = buf[i + 2] >> 4;
    const sri = (buf[i + 2] >> 2) & 3;
    if (ver === 1 || layer === 0 || bri === 0 || bri === 15 || sri === 3) continue;
    const rate = RATES[ver][sri];
    const mono = buf[i + 3] >> 6 === 3;
    const perFrame = layer === 3 ? 384 : layer === 2 || ver === 3 ? 1152 : 576;
    const sideInfo = ver === 3 ? (mono ? 17 : 32) : mono ? 9 : 17;
    const x = i + 4 + sideInfo;
    const tagId = buf.toString('latin1', x, x + 4);
    let frames = 0;
    if ((tagId === 'Xing' || tagId === 'Info') && buf.readUInt32BE(x + 4) & 1) frames = buf.readUInt32BE(x + 8);
    else if (buf.toString('latin1', i + 36, i + 40) === 'VBRI') frames = buf.readUInt32BE(i + 36 + 14);
    if (frames) out.duration = (frames * perFrame) / rate;
    else {
      const kbps = (ver === 3 ? BITRATES.v1 : BITRATES.v2)[bri];
      if (kbps) out.duration = ((r.size - audioStart - i) * 8) / (kbps * 1000);
    }
    break;
  }
  return out;
}

// ---------------------------------------------------------------------- FLAC, Ogg, WAV

function vorbisComments(b: Buffer, at: number, tags: AudioTags): void {
  const vendor = b.readUInt32LE(at);
  at += 4 + vendor;
  const n = b.readUInt32LE(at);
  at += 4;
  for (let i = 0; i < n && at + 4 <= b.length; i++) {
    const len = b.readUInt32LE(at);
    const s = b.toString('utf8', at + 4, at + 4 + len);
    at += 4 + len;
    const eq = s.indexOf('=');
    if (eq < 0) continue;
    const k = s.slice(0, eq).toUpperCase();
    const v = clean(s.slice(eq + 1));
    if (!v) continue;
    const map: Record<string, keyof AudioTags> = {
      TITLE: 'title',
      ARTIST: 'artist',
      ALBUMARTIST: 'album_artist',
      ALBUM: 'album',
      COMPOSER: 'composer',
      NARRATOR: 'narrator',
      PERFORMER: 'narrator',
      DATE: 'year',
      GENRE: 'genre',
      DESCRIPTION: 'description',
      COMMENT: 'description',
    };
    if (k === 'TRACKNUMBER' || k === 'DISCNUMBER') {
      const num = parseInt(v, 10);
      if (num > 0) tags[k === 'TRACKNUMBER' ? 'track' : 'disc'] = num;
    } else if (map[k]) (tags as Record<string, string>)[map[k]] ??= v;
  }
}

function probeFlac(r: Reader): AudioProbe {
  const out: AudioProbe = { duration: null, tags: {}, chapters: [], picture: null };
  let at = 4;
  for (let guard = 0; guard < 64 && at + 4 <= r.size; guard++) {
    const h = r.read(at, 4);
    const last = !!(h[0] & 0x80);
    const type = h[0] & 0x7f;
    const len = h.readUIntBE(1, 3);
    if (type === 0) {
      const b = r.read(at + 4, 18);
      const rate = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
      const total = (b[13] & 0x0f) * 2 ** 32 + b.readUInt32BE(14);
      if (rate) out.duration = total / rate;
    } else if (type === 4 && len < 4 * 1024 * 1024) vorbisComments(r.read(at + 4, len), 0, out.tags);
    else if (type === 6 && !out.picture) {
      const b = r.read(at + 4, Math.min(len, 4096));
      let p = 4;
      const mimeLen = b.readUInt32BE(p);
      const mime = b.toString('latin1', p + 4, p + 4 + mimeLen);
      p += 4 + mimeLen;
      p += 4 + b.readUInt32BE(p) + 16;
      const dataLen = b.readUInt32BE(p);
      out.picture = { offset: at + 4 + p + 4, length: dataLen, type: mime || 'image/jpeg' };
    }
    at += 4 + len;
    if (last) break;
  }
  return out;
}

function probeOgg(r: Reader): AudioProbe {
  const out: AudioProbe = { duration: null, tags: {}, chapters: [], picture: null };
  const head = r.read(0, 65_536);
  let rate = 0;
  let preSkip = 0;
  const opus = head.indexOf('OpusHead');
  const vorbis = head.indexOf('\x01vorbis');
  if (opus >= 0) {
    rate = 48000;
    preSkip = head.readUInt16LE(opus + 10);
    const tags = head.indexOf('OpusTags');
    if (tags >= 0) vorbisComments(head, tags + 8, out.tags);
  } else if (vorbis >= 0) {
    rate = head.readUInt32LE(vorbis + 12);
    const tags = head.indexOf('\x03vorbis');
    if (tags >= 0) vorbisComments(head, tags + 7, out.tags);
  }
  if (rate) {
    const tail = r.read(Math.max(0, r.size - 65_536), 65_536);
    const last = tail.lastIndexOf('OggS');
    if (last >= 0 && last + 14 <= tail.length) {
      const granule = Number(tail.readBigUInt64LE(last + 6));
      out.duration = Math.max(0, granule - preSkip) / rate;
    }
  }
  return out;
}

function probeWav(r: Reader): AudioProbe {
  const out: AudioProbe = { duration: null, tags: {}, chapters: [], picture: null };
  const b = r.read(12, 4096);
  let at = 0;
  let byteRate = 0;
  while (at + 8 <= b.length) {
    const id = b.toString('latin1', at, at + 4);
    const len = b.readUInt32LE(at + 4);
    if (id === 'fmt ') byteRate = b.readUInt32LE(at + 16);
    if (id === 'data' && byteRate) {
      out.duration = len / byteRate;
      break;
    }
    at += 8 + len + (len % 2);
  }
  return out;
}

/** Reads `length` bytes at `offset` (an embedded cover). */
export function readBytes(path: string, offset: number, length: number): Buffer {
  const fd = openSync(path, 'r');
  try {
    return new Reader(fd).read(offset, Math.min(length, 20 * 1024 * 1024));
  } finally {
    closeSync(fd);
  }
}
