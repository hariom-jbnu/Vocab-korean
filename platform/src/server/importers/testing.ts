/**
 * Small Anki packages for tests: built the way Anki writes them (only the
 * tables and columns our reader uses), in the legacy and the current format.
 * Test-only: nothing in the app imports this file.
 */
import Database from 'better-sqlite3';
import { strToU8, zipSync } from 'fflate';
import { zstdCompressSync } from 'node:zlib';
import { encodeMediaEntries } from './protobuf';

export const NOTES = [
  { mid: 1, flds: ['먹다', 'to eat<br>to consume', '[sound:meokda.mp3]'], tags: ' korean::verbs ' },
  { mid: 1, flds: ['<b>물</b>', 'water&nbsp;', ''], tags: '' },
  { mid: 2, flds: ['저는 {{c1::학교}}에 가요.', 'school'], tags: 'cloze' },
];

/** A schema-11 collection as Anki 2.1 writes it (only the columns the reader uses). */
export function legacyCollection(): Buffer {
  const db = new Database(':memory:');
  db.exec(`create table col (id integer primary key, models text, decks text);
    create table notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld text, csum integer, flags integer, data text);
    create table cards (id integer primary key, nid integer, did integer, ord integer);`);
  const models = {
    1: {
      name: 'Korean Vocab',
      flds: [
        { name: 'Back', ord: 1 },
        { name: 'Front', ord: 0 },
        { name: 'Audio', ord: 2 },
      ],
    },
    2: {
      name: 'Cloze',
      flds: [
        { name: 'Text', ord: 0 },
        { name: 'Extra', ord: 1 },
      ],
    },
  };
  const decks = { 1: { name: 'Default' }, 1700: { name: 'Korean::TOPIK I' } };
  db.prepare('insert into col values (1, ?, ?)').run(JSON.stringify(models), JSON.stringify(decks));
  NOTES.forEach((n, i) => {
    db.prepare('insert into notes (id, mid, tags, flds) values (?, ?, ?, ?)').run(i + 1, n.mid, n.tags, n.flds.join('\x1f'));
    db.prepare('insert into cards values (?, ?, ?, 0)').run(i + 1, i + 1, 1700);
  });
  const out = db.serialize();
  db.close();
  return out;
}

/** A schema-18 collection (Anki 2.1.50+): note types and fields in their own tables, sub-decks split by 0x1f. */
const DEFAULT_MODERN_NOTES = [
  ['학교', 'school', 'hakgyo'],
  ['친구', 'friend', 'chingu'],
];

export function modernCollection(notes: string[][] = DEFAULT_MODERN_NOTES): Buffer {
  const db = new Database(':memory:');
  db.exec(`create table col (id integer primary key, models text, decks text);
    create table notetypes (id integer primary key, name text, mtime_secs integer, usn integer, config blob);
    create table fields (ntid integer, ord integer, name text, config blob, primary key (ntid, ord));
    create table decks (id integer primary key, name text, mtime_secs integer, usn integer, common blob, kind blob);
    create table notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld text, csum integer, flags integer, data text);
    create table cards (id integer primary key, nid integer, did integer, ord integer);`);
  db.prepare("insert into col values (1, '', '')").run();
  db.prepare("insert into notetypes (id, name) values (1, 'Basic')").run();
  db.prepare("insert into fields (ntid, ord, name) values (1, 0, 'Korean'), (1, 1, 'English'), (1, 2, 'Romanization')").run();
  db.prepare("insert into decks (id, name) values (1, 'Default'), (5, 'Korean\x1fDaily words')").run();
  notes.forEach((f, i) => {
    db.prepare('insert into notes (id, mid, tags, flds) values (?, 1, ?, ?)').run(i + 1, '', f.join('\x1f'));
    db.prepare('insert into cards values (?, ?, 5, 0)').run(i + 1, i + 1);
  });
  const out = db.serialize();
  db.close();
  return out;
}

/** A few bytes that sniff as MP3 (ID3 header) and as Ogg. Not playable; enough for type checks. */
export const TINY_MP3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x64, ...new Array(64).fill(0)]);
export const TINY_OGG = new Uint8Array([...strToU8('OggS'), 0, 2, ...new Array(64).fill(0)]);

/**
 * A package as Anki 2.1.50+ exports it: `meta` says version 3, the
 * collection and the media list are zstd-compressed, and so is every
 * media file, stored as "0", "1" ... in list order.
 */
export function modernPackage(notes: string[][], media: Record<string, Uint8Array> = {}, opts: { stub?: boolean } = {}): Uint8Array {
  const names = Object.keys(media);
  const files: Record<string, Uint8Array> = {
    meta: new Uint8Array([0x08, 0x03]),
    'collection.anki21b': zstdCompressSync(modernCollection(notes)),
    media: zstdCompressSync(encodeMediaEntries(names)),
  };
  if (opts.stub !== false) files['collection.anki2'] = legacyCollection();
  names.forEach((n, i) => (files[String(i)] = zstdCompressSync(media[n])));
  return zipSync(files);
}
