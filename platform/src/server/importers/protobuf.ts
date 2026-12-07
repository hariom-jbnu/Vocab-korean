/**
 * Just enough Protocol Buffers to read two small messages in Anki packages
 * (the package version and the media list). Varints and length-delimited
 * fields only; anything else is skipped by its wire type.
 */
export class ProtobufError extends Error {}

export interface Field {
  field: number;
  /** 0 varint, 1 64-bit, 2 length-delimited, 5 32-bit. */
  wire: number;
  /** Varints as numbers (Anki's values fit in 53 bits). */
  int?: number;
  bytes?: Uint8Array;
}

/** Read every top-level field of a message. */
export function readFields(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let pos = 0;
  const varint = (): number => {
    let result = 0;
    let scale = 1;
    for (let i = 0; i < 10; i++) {
      if (pos >= buf.length) throw new ProtobufError('Message ends inside a number.');
      const b = buf[pos++];
      result += (b & 0x7f) * scale;
      if (!(b & 0x80)) return result;
      scale *= 128;
    }
    throw new ProtobufError('Number too long.');
  };
  while (pos < buf.length) {
    const key = varint();
    const field = Math.floor(key / 8);
    const wire = key % 8;
    if (wire === 0) out.push({ field, wire, int: varint() });
    else if (wire === 2) {
      const len = varint();
      if (pos + len > buf.length) throw new ProtobufError('Message ends inside a field.');
      out.push({ field, wire, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === 1 || wire === 5) {
      const len = wire === 1 ? 8 : 4;
      if (pos + len > buf.length) throw new ProtobufError('Message ends inside a field.');
      pos += len;
    } else throw new ProtobufError(`Unsupported wire type ${wire}.`);
  }
  return out;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Anki's MediaEntries: `repeated MediaEntry entries = 1`, each with
 * `string name = 1`. A file's position in the list is its name in the zip.
 */
export function decodeMediaEntries(buf: Uint8Array): string[] {
  return readFields(buf)
    .filter((f) => f.field === 1 && f.bytes)
    .map((f) => {
      const name = readFields(f.bytes!).find((x) => x.field === 1 && x.bytes);
      return name ? utf8.decode(name.bytes) : '';
    });
}

/** Anki's PackageMetadata: `Version version = 1` (1 and 2 legacy, 3 latest). */
export function decodePackageVersion(buf: Uint8Array): number {
  return readFields(buf).find((f) => f.field === 1 && f.wire === 0)?.int ?? 0;
}

/** Encode, for tests and fixtures: the same two messages. */
export function encodeMediaEntries(names: readonly string[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: number[] = [];
  const varint = (n: number, into: number[]) => {
    while (n >= 0x80) {
      into.push((n % 128) | 0x80);
      n = Math.floor(n / 128);
    }
    into.push(n);
  };
  for (const name of names) {
    const nameBytes = enc.encode(name);
    const entry: number[] = [0x0a];
    varint(nameBytes.length, entry);
    entry.push(...nameBytes);
    parts.push(0x0a);
    varint(entry.length, parts);
    parts.push(...entry);
  }
  return new Uint8Array(parts);
}
