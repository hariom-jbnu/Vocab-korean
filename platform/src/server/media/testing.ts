/**
 * Hand-built pictures for tests: each carries metadata a phone or editor
 * would add (EXIF with a place name, text chunks, XMP, comments) around
 * pixel data that must come through unchanged.
 */
import { crc32, deflateSync } from 'node:zlib';

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const u16be = (n: number) => [n >> 8, n & 0xff];
const u32be = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u32le = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

export const SECRET = 'SECRET-PLACE-37.5665N';

/**
 * A little-endian TIFF block (what follows "Exif\0\0") with IFD0 holding an
 * ImageDescription (the secret) and, when given, an Orientation.
 */
export function exifTiff(orientation?: number): Uint8Array {
  const text = [...bytes(SECRET), 0];
  const entries: number[][] = [];
  const count = orientation ? 2 : 1;
  const dataAt = 8 + 2 + count * 12 + 4;
  // 0x010E ImageDescription, ASCII, stored after the IFD
  entries.push([0x0e, 0x01, 2, 0, ...u32le(text.length), ...u32le(dataAt)]);
  if (orientation) entries.push([0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0]);
  return Uint8Array.from([0x49, 0x49, 0x2a, 0x00, ...u32le(8), count, 0, ...entries.flat(), 0, 0, 0, 0, ...text]);
}

const segment = (marker: number, body: Uint8Array | number[]) => [0xff, marker, ...u16be(body.length + 2), ...body];

/**
 * A JPEG-shaped file: SOI, JFIF, EXIF (secret + orientation), XMP, an ICC
 * profile, a comment, tables, a frame, one scan whose data holds stuffed
 * 0xFF bytes and a restart marker, EOI, then trailing bytes. Not decodable;
 * for structure tests only (the browser test uses a real one).
 */
export function jpegWithMetadata(orientation = 6): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    ...segment(0xe0, [...bytes('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...segment(0xe1, [...bytes('Exif\0\0'), ...exifTiff(orientation)]),
    ...segment(0xe1, [...bytes('http://ns.adobe.com/xap/1.0/\0'), ...bytes(`<x>${SECRET}</x>`)]),
    ...segment(0xe2, [...bytes('ICC_PROFILE\0'), 1, 1, 9, 9, 9]),
    ...segment(0xed, [...bytes('Photoshop 3.0\0'), ...bytes(SECRET)]),
    ...segment(0xfe, bytes(SECRET)),
    ...segment(0xdb, [0, ...new Array(64).fill(1)]),
    ...segment(0xc0, [8, 0, 2, 0, 2, 1, 1, 0x11, 0]),
    ...segment(0xda, [1, 1, 0, 0, 0x3f, 0]),
    0x12,
    0xff,
    0x00,
    0x34,
    0xff,
    0xd0,
    0x56,
    0xff,
    0xd9,
    ...bytes(`trailing ${SECRET}`),
  ]);
}

function pngChunk(type: string, data: Uint8Array | number[]): number[] {
  const body = Uint8Array.from([...bytes(type), ...data]);
  return [...u32be(data.length), ...body, ...u32be(crc32(body))];
}

/** A real, decodable PNG (size × size, one colour) with text, time and EXIF chunks. */
export function pngWithMetadata(size = 4, rgb: [number, number, number] = [200, 30, 30]): Uint8Array {
  const rows = new Uint8Array(size * (1 + size * 3));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) rows.set(rgb, y * (1 + size * 3) + 1 + x * 3);
  return Uint8Array.from([
    0x89,
    ...bytes('PNG\r\n\x1a\n'),
    ...pngChunk('IHDR', [...u32be(size), ...u32be(size), 8, 2, 0, 0, 0]),
    ...pngChunk('tEXt', bytes(`Comment\0${SECRET}`)),
    ...pngChunk('tIME', [7, 234, 12, 7, 0, 0, 0]),
    ...pngChunk('eXIf', exifTiff()),
    ...pngChunk('IDAT', deflateSync(rows)),
    ...pngChunk('IEND', []),
  ]);
}

function riffChunk(type: string, data: Uint8Array | number[]): number[] {
  return [...bytes(type), ...u32le(data.length), ...data, ...(data.length & 1 ? [0] : [])];
}

/** A WebP-shaped file: VP8X with the EXIF and XMP flags, image data, EXIF and XMP chunks (odd length, padded). */
export function webpWithMetadata(): Uint8Array {
  const body = [
    ...riffChunk('VP8X', [0x2c, 0, 0, 0, 3, 0, 0, 3, 0, 0]), // ICC 0x20 | EXIF 0x08 | XMP 0x04
    ...riffChunk('ICCP', [1, 2, 3, 4]),
    ...riffChunk('VP8L', [0x2f, 3, 0, 0, 0, 0x10, 0x07, 0x10, 0x11]),
    ...riffChunk('EXIF', exifTiff()),
    ...riffChunk('XMP ', bytes(`<x>${SECRET}</x>`)),
  ];
  return Uint8Array.from([...bytes('RIFF'), ...u32le(body.length + 4), ...bytes('WEBP'), ...body]);
}

/** A real 1×1 GIF with a comment and an XMP application block, plus a looping block that must stay. */
export function gifWithMetadata(): Uint8Array {
  return Uint8Array.from([
    ...bytes('GIF89a'),
    1,
    0,
    1,
    0,
    0x80,
    0,
    0, // logical screen, global colour table of 2
    0,
    0,
    0,
    255,
    255,
    255,
    0x21,
    0xff,
    11,
    ...bytes('NETSCAPE2.0'),
    3,
    1,
    0,
    0,
    0,
    0x21,
    0xfe,
    SECRET.length,
    ...bytes(SECRET),
    0,
    0x21,
    0xff,
    11,
    ...bytes('XMP DataXMP'),
    SECRET.length,
    ...bytes(SECRET),
    0,
    0x2c,
    0,
    0,
    0,
    0,
    1,
    0,
    1,
    0,
    0,
    2,
    2,
    0x4c,
    0x01,
    0,
    0x3b,
  ]);
}

export const hasSecret = (b: Uint8Array) => Buffer.from(b).includes(SECRET);
