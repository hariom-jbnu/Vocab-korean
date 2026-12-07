import { describe, expect, it } from 'vitest';
import { checkedMediaStore, exifOrientation, sniffMedia, stripImageMetadata } from './files';
import { exifTiff, gifWithMetadata, hasSecret, jpegWithMetadata, pngWithMetadata, webpWithMetadata } from './testing';
import { MediaRejectedError, type MediaStore } from '../ports';
import { TINY_MP3, TINY_OGG } from '../importers/testing';

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** JPEG segments as [marker, body] up to the scan. */
function jpegSegments(b: Uint8Array): [number, Uint8Array][] {
  const out: [number, Uint8Array][] = [];
  let i = 2;
  while (i < b.length) {
    const marker = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    out.push([marker, b.subarray(i + 4, i + 2 + len)]);
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return out;
}

function pngChunks(b: Uint8Array): string[] {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: string[] = [];
  for (let i = 8; i < b.length; i += 12 + view.getUint32(i)) out.push(String.fromCharCode(...b.subarray(i + 4, i + 8)));
  return out;
}

describe('file types come from the bytes', () => {
  it('knows pictures and recordings, and refuses the rest', () => {
    expect(sniffMedia(pngWithMetadata())).toBe('image/png');
    expect(sniffMedia(jpegWithMetadata())).toBe('image/jpeg');
    expect(sniffMedia(webpWithMetadata())).toBe('image/webp');
    expect(sniffMedia(gifWithMetadata())).toBe('image/gif');
    expect(sniffMedia(TINY_MP3)).toBe('audio/mpeg');
    expect(sniffMedia(TINY_OGG)).toBe('audio/ogg');
    expect(sniffMedia(Uint8Array.from([0, 0, 0, 0x20, ...ascii('ftypM4A '), 0, 0, 0, 0]))).toBe('audio/mp4');
    // iPhone photos share the MP4 container and must not pass as audio.
    expect(sniffMedia(Uint8Array.from([0, 0, 0, 0x20, ...ascii('ftypheic'), 0, 0, 0, 0]))).toBeNull();
    expect(sniffMedia(ascii('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffMedia(ascii('<!doctype html><script>alert(1)</script>'))).toBeNull();
  });
});

describe('pictures lose their metadata', () => {
  it('JPEG: keeps the JFIF header, colour profile, tables and scan; keeps only the orientation of the EXIF', () => {
    const before = jpegWithMetadata(6);
    expect(hasSecret(before)).toBe(true);
    const after = stripImageMetadata(before, 'image/jpeg');
    expect(hasSecret(after)).toBe(false);
    const segs = jpegSegments(after);
    expect(segs.map(([m]) => m.toString(16))).toEqual(['e0', 'e1', 'e2', 'db', 'c0', 'da']);
    expect(exifOrientation(segs[1][1].subarray(6))).toBe(6);
    // The scan, its stuffed bytes and restart marker come through byte for byte, and the file ends at EOI.
    expect([...after.subarray(-9)]).toEqual([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd9]);
  });

  it('JPEG: an upright photo needs no EXIF at all', () => {
    const after = stripImageMetadata(jpegWithMetadata(1), 'image/jpeg');
    expect(jpegSegments(after).map(([m]) => m.toString(16))).toEqual(['e0', 'e2', 'db', 'c0', 'da']);
  });

  it('JPEG: refuses a file whose segments do not add up', () => {
    const broken = jpegWithMetadata().subarray(0, 30);
    expect(() => stripImageMetadata(broken, 'image/jpeg')).toThrow(/damaged/);
  });

  it('PNG: drops text, time and EXIF chunks and keeps the image', () => {
    const after = stripImageMetadata(pngWithMetadata(), 'image/png');
    expect(hasSecret(after)).toBe(false);
    expect(pngChunks(after)).toEqual(['IHDR', 'IDAT', 'IEND']);
  });

  it('WebP: drops EXIF and XMP, clears their flags, and fixes the RIFF size', () => {
    const after = stripImageMetadata(webpWithMetadata(), 'image/webp');
    expect(hasSecret(after)).toBe(false);
    const view = new DataView(after.buffer, after.byteOffset);
    expect(view.getUint32(4, true)).toBe(after.length - 8);
    expect(after[20]).toBe(0x20); // only the ICC flag is left
    expect(Buffer.from(after).includes('ICCP')).toBe(true);
    expect(Buffer.from(after).includes('VP8L')).toBe(true);
  });

  it('GIF: drops comments and XMP, keeps the looping block and the image', () => {
    const before = gifWithMetadata();
    const after = stripImageMetadata(before, 'image/gif');
    expect(hasSecret(after)).toBe(false);
    expect(Buffer.from(after).includes('NETSCAPE2.0')).toBe(true);
    expect(after.at(-1)).toBe(0x3b);
    expect(after.length).toBe(before.length - (3 + 21 + 1) - (3 + 11 + 1 + 21 + 1));
  });

  it('reads the orientation in either byte order', () => {
    expect(exifOrientation(exifTiff(8))).toBe(8);
    expect(exifOrientation(exifTiff())).toBeUndefined();
    const be = Uint8Array.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 3, 0, 0, 0, 0, 0, 0]);
    expect(exifOrientation(be)).toBe(3);
    expect(exifOrientation(ascii('nonsense'))).toBeUndefined();
  });
});

describe('every upload is checked', () => {
  const kept: { bytes: Uint8Array; mime: string }[] = [];
  const inner = { put: async (f: { bytes: Uint8Array; mime: string }) => (kept.push(f), { id: 'x', mime: f.mime, size: f.bytes.length, url: '/media/x' }) } as unknown as MediaStore;
  const store = checkedMediaStore(inner);

  it('stores the type the bytes show, without metadata, whatever the browser claimed', async () => {
    await store.put({ bytes: pngWithMetadata(), mime: 'audio/mpeg', ownerId: 'u' });
    expect(kept.at(-1)!.mime).toBe('image/png');
    expect(hasSecret(kept.at(-1)!.bytes)).toBe(false);
  });

  it('refuses files that are not a picture or recording, and damaged pictures', async () => {
    await expect(store.put({ bytes: ascii('<svg onload="alert(1)"></svg>'.padEnd(40)), mime: 'image/png', ownerId: 'u' })).rejects.toBeInstanceOf(MediaRejectedError);
    await expect(store.put({ bytes: jpegWithMetadata().subarray(0, 30), mime: 'image/jpeg', ownerId: 'u' })).rejects.toThrow(/damaged/);
  });
});
