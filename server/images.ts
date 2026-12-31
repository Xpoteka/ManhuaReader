/** Image type and size from the first bytes of a file: JPEG, PNG, WebP, GIF, AVIF. */

export const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

export const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

export function imageType(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return IMAGE_TYPES[ext] ?? 'application/octet-stream';
}

function hasExifPrefix(b: Buffer, offset: number, limit: number): boolean {
  const end = Math.min(limit, b.length);
  return (
    offset + 6 <= end &&
    b[offset] === 0x45 &&
    b[offset + 1] === 0x78 &&
    b[offset + 2] === 0x69 &&
    b[offset + 3] === 0x66 &&
    b[offset + 4] === 0x00 &&
    b[offset + 5] === 0x00
  );
}

/** Parses TIFF IFD0 tag 0x0112 (EXIF Orientation, 1..8) starting at `tiffStart`; returns 0 when absent or malformed. */
function tiffOrientation(b: Buffer, tiffStart: number, limit: number): number {
  const end = Math.min(limit, b.length);
  if (tiffStart < 0 || tiffStart + 8 > end) return 0;
  const le = b[tiffStart] === 0x49 && b[tiffStart + 1] === 0x49; // 'II'
  const be = b[tiffStart] === 0x4d && b[tiffStart + 1] === 0x4d; // 'MM'
  if (!le && !be) return 0;
  const u16 = (o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  if (u16(tiffStart + 2) !== 0x002a) return 0;
  const ifd = tiffStart + u32(tiffStart + 4);
  if (ifd < tiffStart + 8 || ifd + 2 > end) return 0;
  const count = u16(ifd);
  for (let k = 0, entry = ifd + 2; k < count && entry + 12 <= end; k++, entry += 12) {
    if (u16(entry) !== 0x0112) continue;
    const type = u16(entry + 2);
    if (u32(entry + 4) < 1) return 0;
    let val = 0;
    if (type === 3) val = u16(entry + 8);
    else if (type === 4) val = u32(entry + 8);
    else if (type === 1) val = b[entry + 8];
    return val >= 1 && val <= 8 ? val : 0;
  }
  return 0;
}

function applyOrientation(width: number, height: number, orientation: number): { width: number; height: number } {
  return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
}

/** Upright width and height (applying EXIF orientation), or null when the header is not one we know (or is cut short). */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  try {
    if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) {
      const width = b.readUInt32BE(16);
      const height = b.readUInt32BE(20);
      let orientation = 0;
      let off = 8;
      while (off + 12 <= b.length) {
        const len = b.readUInt32BE(off);
        const type = b.toString('latin1', off + 4, off + 8);
        const dataStart = off + 8;
        const next = dataStart + len + 4;
        if (type === 'eXIf') {
          const tiffStart = hasExifPrefix(b, dataStart, dataStart + len) ? dataStart + 6 : dataStart;
          orientation = tiffOrientation(b, tiffStart, dataStart + len);
          break;
        }
        if (type === 'IDAT' || type === 'IEND' || next <= off || next > b.length) break;
        off = next;
      }
      return applyOrientation(width, height, orientation);
    }
    if (b.length >= 10 && b.toString('latin1', 0, 3) === 'GIF') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (b.length >= 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
      const kind = b.toString('latin1', 12, 16);
      if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      if (kind === 'VP8L') {
        const bits = b.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (kind === 'VP8X') {
        const width = 1 + b.readUIntLE(24, 3);
        const height = 1 + b.readUIntLE(27, 3);
        let orientation = 0;
        if (b[20] & 0x08) {
          let foundExif = false;
          let off = 12;
          while (off + 8 <= b.length) {
            const cc = b.toString('latin1', off, off + 4);
            const len = b.readUInt32LE(off + 4);
            const dataStart = off + 8;
            const next = dataStart + len + (len & 1);
            if (cc === 'EXIF') {
              if (dataStart + len > b.length) return null;
              const tiffStart = hasExifPrefix(b, dataStart, dataStart + len) ? dataStart + 6 : dataStart;
              orientation = tiffOrientation(b, tiffStart, dataStart + len);
              foundExif = true;
              break;
            }
            if (next <= off || next > b.length) break;
            off = next;
          }
          const riffEnd = 8 + b.readUInt32LE(4);
          if (!foundExif && b.length < riffEnd) return null;
        }
        return applyOrientation(width, height, orientation);
      }
      return null;
    }
    if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      let width = 0;
      let height = 0;
      let orientation = 0;
      while (i + 1 < b.length) {
        if (b[i] !== 0xff) {
          i++;
          continue;
        }
        while (i + 1 < b.length && b[i + 1] === 0xff) i++;
        if (i + 1 >= b.length) break;
        const marker = b[i + 1];
        if (marker === 0x00 || marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          i += 2;
          continue;
        }
        // SOS (0xDA) begins entropy scan data; EOI (0xD9) ends the image.
        if (marker === 0xda || marker === 0xd9) break;
        if (i + 4 > b.length) break;
        const len = b.readUInt16BE(i + 2);
        if (len < 2) break;
        const segEnd = i + 2 + len;
        // SOF0..SOF15, except DHT (C4), JPG (C8) and DAC (CC)
        if (!width && marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          if (i + 9 <= b.length && len >= 7) {
            height = b.readUInt16BE(i + 5);
            width = b.readUInt16BE(i + 7);
            if (orientation) break;
          }
        } else if (!orientation && marker === 0xe1 && hasExifPrefix(b, i + 4, segEnd)) {
          orientation = tiffOrientation(b, i + 10, segEnd);
          if (orientation && width) break;
        }
        i = segEnd;
      }
      if (width > 0 && height > 0) return applyOrientation(width, height, orientation);
      return null;
    }
    if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp') {
      // AVIF/HEIF: the first 'ispe' box holds the size.
      const at = b.indexOf('ispe', 0, 'latin1');
      if (at > 0 && at + 16 <= b.length) return { width: b.readUInt32BE(at + 8), height: b.readUInt32BE(at + 12) };
      return null;
    }
    if (b.length >= 26 && b.toString('latin1', 0, 2) === 'BM') return { width: b.readInt32LE(18), height: Math.abs(b.readInt32LE(22)) };
  } catch {
    return null;
  }
  return null;
}
