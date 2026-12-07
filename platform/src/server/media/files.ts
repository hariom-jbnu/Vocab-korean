/**
 * What an uploaded file really is (from its first bytes, never its name or
 * the browser's word), and pictures with their hidden data removed.
 *
 * Phone photos carry EXIF: GPS position, time, camera serial number. A
 * teacher's picture of their kitchen should not tell every learner where
 * they live. JPEG keeps only its orientation (so portrait photos stay
 * upright), colour profile and the segments a decoder needs; PNG, WebP and
 * GIF lose their text, EXIF and XMP blocks. Pixel data is copied unchanged.
 */
import { MediaRejectedError, type MediaStore } from '../ports';

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));

/** The type of a picture or recording we accept, or null. */
export function sniffMedia(b: Uint8Array): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE') return 'audio/wav';
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (ascii(b, 0, 4) === 'OggS') return 'audio/ogg';
  // MP4 audio; HEIC/AVIF photos share the container and are not accepted.
  if (ascii(b, 4, 8) === 'ftyp') return /^(hei[cxms]|hev[cx]|mif1|msf1|avi[fs])$/.test(ascii(b, 8, 12)) ? null : 'audio/mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  return null;
}

export const kindOf = (mime: string) => (mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : null);

/** The picture without its metadata; other files come back as they are. A file we cannot walk is refused. */
export function stripImageMetadata(bytes: Uint8Array, mime: string): Uint8Array {
  switch (mime) {
    case 'image/jpeg':
      return stripJpeg(bytes);
    case 'image/png':
      return stripPng(bytes);
    case 'image/webp':
      return stripWebp(bytes);
    case 'image/gif':
      return stripGif(bytes);
    default:
      return bytes;
  }
}

export class DamagedImageError extends Error {
  constructor() {
    super('This picture is damaged. Save it again and retry.');
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/* ---------------- JPEG ---------------- */

const SOS = 0xda;
const EOI = 0xd9;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP14 = 0xee;
const COM = 0xfe;

function stripJpeg(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation = 1;
  let i = 2;
  let inScan = false;
  while (i < b.length) {
    if (inScan) {
      // Entropy-coded data: 0xFF is followed by 0x00 (a literal byte) or a restart marker.
      const start = i;
      while (i < b.length && !(b[i] === 0xff && b[i + 1] !== 0x00 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7))) i++;
      parts.push(b.subarray(start, i));
      inScan = false;
      continue;
    }
    if (b[i] !== 0xff) throw new DamagedImageError();
    while (b[i + 1] === 0xff) i++; // fill bytes
    const marker = b[i + 1];
    if (marker === EOI) {
      parts.push(b.subarray(i, i + 2));
      break; // anything after the image (embedded thumbnails, gain maps) is dropped
    }
    if (i + 4 > b.length) throw new DamagedImageError();
    const len = (b[i + 2] << 8) | b[i + 3];
    const end = i + 2 + len;
    if (len < 2 || end > b.length) throw new DamagedImageError();
    const body = b.subarray(i + 4, end);
    const isApp = marker >= APP0 && marker <= 0xef;
    const keep = marker !== COM && (!isApp || marker === APP0 || marker === APP14 || (marker === APP2 && ascii(body, 0, 12) === 'ICC_PROFILE\0'));
    if (marker === APP1 && ascii(body, 0, 6) === 'Exif\0\0') orientation = exifOrientation(body.subarray(6)) ?? orientation;
    if (keep) parts.push(b.subarray(i, end));
    i = end;
    if (marker === SOS) inScan = true;
  }
  if (orientation !== 1) {
    // Only the orientation goes back, right after the JFIF header, so portrait photos stay upright.
    const at = parts.length > 1 && parts[1][1] === APP0 ? 2 : 1;
    parts.splice(at, 0, orientationSegment(orientation));
  }
  return concat(parts);
}

/** The Orientation tag (0x0112) of IFD0 in a TIFF block, if present and valid. */
export function exifOrientation(tiff: Uint8Array): number | undefined {
  if (tiff.length < 8) return undefined;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!le && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return undefined;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ifd = view.getUint32(4, le);
  if (ifd + 2 > tiff.length) return undefined;
  const count = view.getUint16(ifd, le);
  for (let k = 0; k < count; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > tiff.length) return undefined;
    if (view.getUint16(e, le) === 0x0112) {
      const v = view.getUint16(e + 8, le);
      return v >= 1 && v <= 8 ? v : undefined;
    }
  }
  return undefined;
}

/** A minimal APP1 EXIF segment holding only the orientation. */
function orientationSegment(orientation: number): Uint8Array {
  const tiff = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const body = [...'Exif\0\0'].map((c) => c.charCodeAt(0)).concat(tiff);
  const len = body.length + 2;
  return Uint8Array.from([0xff, APP1, len >> 8, len & 0xff, ...body]);
}

/* ---------------- PNG ---------------- */

/** Ancillary chunks that only carry text, dates or EXIF. */
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

function stripPng(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 8;
  while (i < b.length) {
    if (i + 12 > b.length) throw new DamagedImageError();
    const len = view.getUint32(i);
    const type = ascii(b, i + 4, i + 8);
    const end = i + 12 + len;
    if (end > b.length) throw new DamagedImageError();
    if (!PNG_DROP.has(type)) parts.push(b.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return concat(parts);
}

/* ---------------- WebP ---------------- */

const WEBP_EXIF_FLAG = 0x08;
const WEBP_XMP_FLAG = 0x04;

function stripWebp(b: Uint8Array): Uint8Array {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const chunks: Uint8Array[] = [];
  let i = 12;
  const riffEnd = Math.min(b.length, 8 + view.getUint32(4, true));
  while (i + 8 <= riffEnd) {
    const type = ascii(b, i, i + 4);
    const len = view.getUint32(i + 4, true);
    const end = i + 8 + len + (len & 1);
    if (i + 8 + len > riffEnd) throw new DamagedImageError();
    if (type === 'VP8X') {
      const copy = Uint8Array.from(b.subarray(i, Math.min(end, riffEnd)));
      copy[8] &= ~(WEBP_EXIF_FLAG | WEBP_XMP_FLAG);
      chunks.push(copy);
    } else if (type !== 'EXIF' && type !== 'XMP ') chunks.push(b.subarray(i, Math.min(end, riffEnd)));
    i = end;
  }
  const body = concat(chunks);
  const head = Uint8Array.from(b.subarray(0, 12));
  new DataView(head.buffer).setUint32(4, body.length + 4, true);
  return concat([head, body]);
}

/* ---------------- GIF ---------------- */

/** Application extensions that change how the picture plays (looping); every other one is dropped, as are comments. */
const GIF_KEEP_APPS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0']);

function stripGif(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  const subBlocksEnd = (at: number) => {
    while (at < b.length && b[at] !== 0) at += b[at] + 1;
    if (at >= b.length) throw new DamagedImageError();
    return at + 1;
  };
  let i = 13;
  if (b.length < 13) throw new DamagedImageError();
  if (b[10] & 0x80) i += 3 * 2 ** ((b[10] & 0x07) + 1); // global colour table
  parts.push(b.subarray(0, i));
  while (i < b.length) {
    const intro = b[i];
    if (intro === 0x3b) {
      parts.push(b.subarray(i, i + 1));
      break;
    }
    if (intro === 0x21) {
      const label = b[i + 1];
      const end = subBlocksEnd(i + 2);
      const app = label === 0xff ? ascii(b, i + 3, i + 3 + b[i + 2]) : '';
      if (label !== 0xfe && (label !== 0xff || GIF_KEEP_APPS.has(app))) parts.push(b.subarray(i, end));
      i = end;
    } else if (intro === 0x2c) {
      let at = i + 10;
      if (at > b.length) throw new DamagedImageError();
      if (b[i + 9] & 0x80) at += 3 * 2 ** ((b[i + 9] & 0x07) + 1); // local colour table
      const end = subBlocksEnd(at + 1); // LZW minimum code size, then data sub-blocks
      parts.push(b.subarray(i, end));
      i = end;
    } else throw new DamagedImageError();
  }
  return concat(parts);
}

/* ---------------- Every upload ---------------- */

/**
 * Wraps any media store (local folder, S3 …) so every upload is typed by its
 * bytes and pictures lose their metadata before they are kept.
 */
export function checkedMediaStore(inner: MediaStore): MediaStore {
  return {
    ...inner,
    async put({ bytes, ownerId }) {
      const mime = sniffMedia(bytes);
      if (!mime) throw new MediaRejectedError('Use a picture (PNG, JPEG, WebP, GIF) or a recording (MP3, M4A, OGG, WAV, WebM).');
      let clean: Uint8Array;
      try {
        clean = stripImageMetadata(bytes, mime);
      } catch (e) {
        if (e instanceof DamagedImageError) throw new MediaRejectedError(e.message);
        throw e;
      }
      return inner.put({ bytes: clean, mime, ownerId });
    },
  };
}
