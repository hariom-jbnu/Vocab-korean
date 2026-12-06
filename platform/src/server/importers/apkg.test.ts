import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { zipSync, strToU8 } from 'fflate';
import { zstdCompressSync } from 'node:zlib';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnkiImportError, extractCollection, readAnkiPackage } from './apkg';
import { guessMapping, mappingProblem, tableToCards } from '../../core/importers/table';
import { createContainer, type Container } from '../container';
import { createApp } from '../http/app';

const NOTES = [
  { mid: 1, flds: ['먹다', 'to eat<br>to consume', '[sound:meokda.mp3]'], tags: ' korean::verbs ' },
  { mid: 1, flds: ['<b>물</b>', 'water&nbsp;', ''], tags: '' },
  { mid: 2, flds: ['저는 {{c1::학교}}에 가요.', 'school'], tags: 'cloze' },
];

/** A schema-11 collection as Anki 2.1 writes it (only the columns the reader uses). */
function legacyCollection(): Buffer {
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
function modernCollection(): Buffer {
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
  [
    ['학교', 'school', 'hakgyo'],
    ['친구', 'friend', 'chingu'],
  ].forEach((f, i) => {
    db.prepare('insert into notes (id, mid, tags, flds) values (?, 1, ?, ?)').run(i + 1, '', f.join('\x1f'));
    db.prepare('insert into cards values (?, ?, 5, 0)').run(i + 1, i + 1);
  });
  const out = db.serialize();
  db.close();
  return out;
}

describe('Anki packages', () => {
  it('reads a schema-11 package: field order, HTML, tags and the deck name', () => {
    const apkg = zipSync({ 'collection.anki2': legacyCollection(), media: strToU8('{"0":"meokda.mp3"}'), '0': new Uint8Array([1, 2, 3]) });
    const r = readAnkiPackage(apkg);
    expect(r.deckName).toBe('TOPIK I');
    expect(r.hadMedia).toBe(true);
    expect(r.tables.map((t) => [t.noteType, t.count])).toEqual([
      ['Korean Vocab', 2],
      ['Cloze', 1],
    ]);
    const vocab = r.tables[0];
    expect(vocab.columns).toEqual(['Front', 'Back', 'Audio', 'Tags']);
    expect(vocab.rows).toEqual([
      ['먹다', 'to eat; to consume', '', 'korean::verbs'],
      ['물', 'water', '', ''],
    ]);
    expect(vocab.notes?.join(' ')).toMatch(/not imported/);

    const mapping = guessMapping(vocab);
    expect(mapping).toEqual(['term', 'meaning', 'ignore', 'topic']);
    expect(tableToCards(vocab, mapping).cards[0]).toEqual({ term: '먹다', meaning: 'to eat; to consume', topic: 'verbs', examples: [] });

    expect(r.tables[1].rows[0][0]).toBe('저는 학교에 가요.');
  });

  it('reads a schema-18 package with a zstd collection and prefers it over the stub', () => {
    const stub = legacyCollection();
    const apkg = zipSync({ 'collection.anki2': stub, 'collection.anki21b': zstdCompressSync(modernCollection()), media: new Uint8Array([0x28, 0xb5, 0x2f, 0xfd]) });
    const r = readAnkiPackage(apkg);
    expect(r.deckName).toBe('Daily words');
    expect(r.hadMedia).toBe(false);
    expect(r.tables).toHaveLength(1);
    const t = r.tables[0];
    expect(t.columns).toEqual(['Korean', 'English', 'Romanization', 'Tags']);
    const mapping = guessMapping(t);
    expect(mapping).toEqual(['term', 'meaning', 'reading', 'topic']);
    expect(mappingProblem(mapping)).toBeNull();
    expect(tableToCards(t, mapping).cards.map((c) => c.reading)).toEqual(['hakgyo', 'chingu']);
  });

  it('accepts a bare or compressed collection (what the website sends) and the media flag', () => {
    expect(readAnkiPackage(legacyCollection()).tables[0].count).toBe(2);
    const r = readAnkiPackage(zstdCompressSync(modernCollection()), { hadMedia: true });
    expect(r.hadMedia).toBe(true);
    expect(extractCollection(new Uint8Array([1, 2, 3])).hadMedia).toBe(false);
  });

  it('explains bad files instead of crashing', () => {
    expect(() => readAnkiPackage(strToU8('hello, not a deck'))).toThrow(AnkiImportError);
    expect(() => readAnkiPackage(zipSync({ 'readme.txt': strToU8('x') }))).toThrow(/no Anki deck/);
    expect(() => readAnkiPackage(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9]))).toThrow(/not a working Anki package/);
    expect(() => readAnkiPackage(new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3]))).toThrow(/Could not unpack/);
    const empty = new Database(':memory:');
    empty.exec('create table other (x)');
    expect(() => readAnkiPackage(empty.serialize())).toThrow(/no Anki notes/);
  });
});

describe('HTTP: import and export', () => {
  let c: Container;
  let app: ReturnType<typeof createApp>;
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vocab-import-'));
    c = createContainer({ dbFile: ':memory:', mediaDir: dir });
    app = createApp(c);
  });
  afterEach(() => {
    c.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function member(username: string) {
    const res = await app.request('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'secret123' }) });
    return res.headers.get('set-cookie')!.split(';')[0];
  }

  it('previews an Anki package for members only', async () => {
    const body = zipSync({ 'collection.anki2': legacyCollection() });
    const octet = { 'Content-Type': 'application/octet-stream' };
    const anon = await app.request('/api/studio/import/anki', { method: 'POST', headers: octet, body });
    expect(anon.status).toBe(401);
    // Without a content type the body counts as a form post, which must come from our own pages.
    expect((await app.request('/api/studio/import/anki', { method: 'POST', body })).status).toBe(403);

    const cookie = await member('priya');
    const ok = await app.request('/api/studio/import/anki?media=1', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/octet-stream' }, body });
    expect(ok.status).toBe(200);
    const json = (await ok.json()) as { deckName: string; hadMedia: boolean; tables: { rows: string[][] }[] };
    expect(json.deckName).toBe('TOPIK I');
    expect(json.hadMedia).toBe(true);
    expect(json.tables[0].rows).toHaveLength(2);

    const bad = await app.request('/api/studio/import/anki', { method: 'POST', headers: { Cookie: cookie, ...octet }, body: 'nope' });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/not an Anki deck/);
  });

  it('creates a 2,000-card deck from imported cards and exports it as CSV and Anki text, owner only', async () => {
    const cookie = await member('priya');
    const cards = Array.from({ length: 2000 }, (_, i) => ({ term: `단어${i}`, meaning: `word ${i}`, topic: 'Lesson 1', examples: i === 0 ? [{ text: '예문', translation: 'example' }] : [] }));
    const created = await app.request('/api/studio/decks', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Big import', targetLang: 'ko', sourceLang: 'en', cards }),
    });
    expect(created.status).toBe(201);
    const { deck } = (await created.json()) as { deck: { id: string; code: string } };

    const csv = await app.request(`/api/studio/decks/${deck.id}/export?format=csv`, { headers: { Cookie: cookie } });
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toMatch(/text\/csv/);
    expect(csv.headers.get('content-disposition')).toBe(`attachment; filename="big-import-${deck.code}.csv"`);
    const text = await csv.text();
    expect(text.split('\r\n')[1]).toBe('단어0,word 0,,,,Lesson 1,예문,example,,,,');
    expect(text.trim().split('\r\n')).toHaveLength(2001);

    const anki = await app.request(`/api/studio/decks/${deck.id}/export?format=anki`, { headers: { Cookie: cookie } });
    expect((await anki.text()).startsWith('#separator:tab\n')).toBe(true);

    expect((await app.request(`/api/studio/decks/${deck.id}/export?format=xls`, { headers: { Cookie: cookie } })).status).toBe(400);
    const other = await member('ravi');
    expect((await app.request(`/api/studio/decks/${deck.id}/export`, { headers: { Cookie: other } })).status).toBe(403);
  });
});
