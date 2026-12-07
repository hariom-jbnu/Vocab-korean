import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnkiImportError, extractCollection, readAnkiPackage, readMediaIndex } from './apkg';
import { decodeMediaEntries, decodePackageVersion, encodeMediaEntries, ProtobufError, readFields } from './protobuf';
import { legacyCollection, modernCollection, modernPackage, TINY_MP3, TINY_OGG } from './testing';
import { guessMapping, mappingProblem, tableToCards } from '../../core/importers/table';
import { imageRefs } from '../../core/importers/html';
import { createContainer, type Container } from '../container';
import { createApp } from '../http/app';
import { pngWithMetadata } from '../media/testing';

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
    expect(vocab.notes?.join(' ')).toMatch(/1 note with audio: the files come along with the words./);
    // The audio reference is kept per field, and the media index says where the file is.
    expect(vocab.sounds).toEqual([
      ['', '', 'meokda.mp3', ''],
      ['', '', '', ''],
    ]);
    expect(r.media).toEqual({ files: { 'meokda.mp3': '0' }, compressed: false });

    const mapping = guessMapping(vocab);
    expect(mapping).toEqual(['term', 'meaning', 'ignore', 'topic']);
    expect(tableToCards(vocab, mapping).cards[0]).toEqual({ term: '먹다', meaning: 'to eat; to consume', topic: 'verbs', examples: [], audioFile: 'meokda.mp3' });
    expect(tableToCards(vocab, mapping).cards[1].audioFile).toBeUndefined();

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

describe('Anki audio', () => {
  it('reads the zstd + protobuf media list of new packages, and only keeps audio and pictures the notes use', () => {
    const apkg = modernPackage(
      [
        ['학교 [sound:hakgyo.mp3]', 'school', 'hakgyo'],
        ['친구', 'friend <img src="friends.jpg">', 'chingu'],
        ['물', 'water [sound:missing.mp3] <img src="https://example.com/x.png">', 'mul'],
      ],
      { 'friends.jpg': new Uint8Array([1]), 'hakgyo.mp3': TINY_MP3, 'unused.mp3': TINY_MP3 },
    );
    const r = readAnkiPackage(apkg);
    expect(r.media).toEqual({ files: { 'hakgyo.mp3': '1', 'friends.jpg': '0' }, compressed: true });
    const t = r.tables[0];
    expect(t.rows[0][0]).toBe('학교');
    expect(t.rows[1][1]).toBe('friend');
    expect(t.sounds?.map((row) => row[0])).toEqual(['hakgyo.mp3', '', '']);
    expect(t.pictures?.map((row) => row[1])).toEqual(['', 'friends.jpg', '']);
    expect(t.notes?.join(' ')).toMatch(/1 note with audio and 1 note with a picture: the files come along/);
    const cards = tableToCards(t, guessMapping(t)).cards;
    expect(cards.map((c) => c.audioFile)).toEqual(['hakgyo.mp3', undefined, undefined]);
    expect(cards.map((c) => c.imageFile)).toEqual([undefined, 'friends.jpg', undefined]);
  });

  it('finds pictures however the src is written', () => {
    expect(imageRefs(`<img src="a b.jpg"><IMG alt=x SRC='c&amp;d.png'><img src=e.gif><img src="%ED%95%99.png"><img src="data:image/png;base64,xx">`)).toEqual([
      'a b.jpg',
      'c&d.png',
      'e.gif',
      '%ED%95%99.png',
      '학.png',
    ]);
  });

  it('reads the small zip the website sends (collection, meta and media list, no media files)', () => {
    const full = modernPackage([['학교 [sound:hakgyo.mp3]', 'school', 'hakgyo']], { 'hakgyo.mp3': TINY_MP3 }, { stub: false });
    const parts = unzipSync(full);
    const kit = zipSync({ meta: parts.meta, media: parts.media, 'collection.anki21b': parts['collection.anki21b'] });
    const r = readAnkiPackage(kit, { hadMedia: true });
    expect(r.hadMedia).toBe(true);
    expect(r.media).toEqual({ files: { 'hakgyo.mp3': '0' }, compressed: true });
  });

  it('prefers the word field, skips sentence audio, and uses an audio-only field', () => {
    const table = { columns: ['Word', 'Meaning', 'Sentence', 'Audio'], rows: [['a', 'b', 'c', '']], sounds: [['', '', 'sentence.mp3', 'word.mp3']] };
    expect(tableToCards(table, ['term', 'meaning', 'example', 'ignore']).cards[0].audioFile).toBe('word.mp3');
    const own = { ...table, sounds: [['own.mp3', '', 'sentence.mp3', 'word.mp3']] };
    expect(tableToCards(own, ['term', 'meaning', 'example', 'ignore']).cards[0].audioFile).toBe('own.mp3');
    const onlySentence = { ...table, sounds: [['', '', 'sentence.mp3', '']] };
    expect(tableToCards(onlySentence, ['term', 'meaning', 'example', 'ignore']).cards[0].audioFile).toBeUndefined();
  });

  it('a damaged or unsafe media list costs the audio, not the words', () => {
    const bad = zipSync({ 'collection.anki2': legacyCollection(), media: strToU8('{not json') });
    const r = readAnkiPackage(bad);
    expect(r.media).toBeUndefined();
    expect(r.tables[0].rows).toHaveLength(2);
    const index = readMediaIndex(strToU8(JSON.stringify({ 0: '../evil.mp3', 1: 'a/b.mp3', 2: 'ok.mp3', x: 'bad-key.mp3' })), 2);
    expect([...index.files]).toEqual([['ok.mp3', '2']]);
  });

  it('protobuf: reads what it writes, and refuses truncated messages', () => {
    const names = ['가방.mp3', 'b.ogg', ''];
    expect(decodeMediaEntries(encodeMediaEntries(names))).toEqual(names);
    expect(decodePackageVersion(new Uint8Array([0x08, 0x03]))).toBe(3);
    expect(decodePackageVersion(new Uint8Array([]))).toBe(0);
    // A 64-bit field and a 32-bit field are skipped by length.
    expect(readFields(new Uint8Array([0x09, 1, 2, 3, 4, 5, 6, 7, 8, 0x15, 1, 2, 3, 4, 0x08, 0x96, 0x01]))).toEqual([{ field: 1, wire: 0, int: 150 }]);
    expect(() => readFields(new Uint8Array([0x0a, 0x05, 1]))).toThrow(ProtobufError);
    expect(() => readFields(new Uint8Array([0x08, 0x80]))).toThrow(ProtobufError);
    expect(() => readFields(new Uint8Array([0x0b]))).toThrow(/wire type 3/);
  });
});

/** Decks written by Anki 26.09's own exporter (scripts/make-anki-fixtures.py). */
const realPackage = (name: 'anki-modern' | 'anki-legacy') => new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', `${name}.apkg`)));

describe('Packages exported by Anki itself', () => {
  it.each([
    ['anki-modern', true],
    ['anki-legacy', false],
  ] as const)('%s: reads the words, the deck name and the audio and pictures the notes use', (name, compressed) => {
    // The new format has a WAL header and `COLLATE unicase` columns, which plain SQLite cannot open or scan.
    const r = readAnkiPackage(realPackage(name));
    expect(r.deckName).toBe('Audio test');
    expect(r.media?.compressed).toBe(compressed);
    expect(Object.keys(r.media!.files).sort()).toEqual(['물.png', '친구.wav', '학교.wav']); // not unused.wav
    const t = r.tables[0];
    expect(t.columns).toEqual(['Front', 'Back', 'Tags']);
    expect(t.rows).toEqual([
      ['학교', 'school', ''],
      ['친구', 'friend', ''],
      ['물', 'water', ''],
    ]);
    expect(t.sounds?.map((row) => row[0])).toEqual(['학교.wav', '친구.wav', '']);
    expect(t.pictures?.map((row) => row[1])).toEqual(['', '', '물.png']);
    const cards = tableToCards(t, guessMapping(t)).cards;
    expect(cards[2]).toMatchObject({ term: '물', meaning: 'water', imageFile: '물.png' });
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

  async function postMedia(cookie: string | null, files: Record<string, Uint8Array>) {
    const headers: Record<string, string> = { 'Content-Type': 'application/zip' };
    if (cookie) headers.Cookie = cookie;
    return app.request('/api/studio/import/media', { method: 'POST', headers, body: zipSync(files) });
  }

  it('stores imported audio by its bytes, then puts it on new cards of the same owner only', async () => {
    expect((await postMedia(null, { 'a.mp3': TINY_MP3 })).status).toBe(401);
    const cookie = await member('priya');
    const res = await postMedia(cookie, {
      'meokda.mp3': TINY_MP3,
      // New Anki packages compress each file with zstd; the server unpacks it.
      '학교.ogg': zstdCompressSync(TINY_OGG),
      'fake.mp3': strToU8('this is not audio at all, just text'),
      'notes.txt': strToU8('hello'),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { stored: Record<string, string>; skipped: { name: string; reason: string }[]; usage: { bytes: number } };
    expect(Object.keys(body.stored).sort()).toEqual(['meokda.mp3', '학교.ogg']);
    expect(body.skipped).toEqual([
      { name: 'fake.mp3', reason: 'not a known audio format' },
      { name: 'notes.txt', reason: 'not audio or a picture' },
    ]);
    expect(body.usage.bytes).toBe(TINY_MP3.length + TINY_OGG.length);
    const ogg = await app.request(`/media/${body.stored['학교.ogg']}`);
    expect(ogg.headers.get('content-type')).toBe('audio/ogg');
    expect(new Uint8Array(await ogg.arrayBuffer())).toEqual(TINY_OGG);

    const create = (who: string, audioMediaId: string) =>
      app.request('/api/studio/decks', {
        method: 'POST',
        headers: { Cookie: who, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'With audio', targetLang: 'ko', sourceLang: 'en', cards: [{ term: '먹다', meaning: 'to eat', audioMediaId }] }),
      });
    const ok = await create(cookie, body.stored['meokda.mp3']);
    expect(ok.status).toBe(201);
    const { deck } = (await ok.json()) as { deck: { code: string } };
    const practice = (await (await app.request(`/api/decks/code/${deck.code}`)).json()) as { cards: { audioMediaId?: string }[] };
    expect(practice.cards[0].audioMediaId).toBe(body.stored['meokda.mp3']);

    // Someone else's file, or a made-up id, cannot be put on a card.
    const ravi = await member('ravi');
    const stolen = await create(ravi, body.stored['meokda.mp3']);
    expect(stolen.status).toBe(400);
    expect(((await stolen.json()) as { error: string }).error).toMatch(/audio for “먹다” was not found/);
    expect((await create(cookie, 'nope.mp3')).status).toBe(400);
  });

  it('imports a package exported by Anki with its audio, as the website does', async () => {
    const cookie = await member('priya');
    const apkg = realPackage('anki-modern');
    const parts = unzipSync(apkg);
    // Step 1: the website sends the collection, meta and media list only.
    const kit = zipSync({ meta: parts.meta, media: parts.media, 'collection.anki21b': parts['collection.anki21b'] });
    const preview = await app.request('/api/studio/import/anki?media=1', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/octet-stream' }, body: kit });
    expect(preview.status).toBe(200);
    const { media, tables } = (await preview.json()) as { media: { files: Record<string, string> }; tables: { sounds: string[][] }[] };
    expect(tables[0].sounds.map((r) => r[0])).toEqual(['학교.wav', '친구.wav', '']);
    // Step 2: it sends the files the cards use, still zstd-packed as Anki left them.
    const res = await postMedia(cookie, Object.fromEntries(Object.entries(media.files).map(([name, entry]) => [name, parts[entry]])));
    const body = (await res.json()) as { stored: Record<string, string>; skipped: unknown[] };
    expect(body.skipped).toEqual([]);
    const wav = await app.request(`/media/${body.stored['학교.wav']}`);
    expect(wav.headers.get('content-type')).toBe('audio/wav');
    expect(new Uint8Array(await wav.arrayBuffer())).toEqual(new Uint8Array(zstdDecompressSync(parts[media.files['학교.wav']])));
    // The picture is stored as PNG, minus the text chunk Anki's file carried.
    const png = await app.request(`/media/${body.stored['물.png']}`);
    expect(png.headers.get('content-type')).toBe('image/png');
    const original = zstdDecompressSync(parts[media.files['물.png']]);
    expect(original.includes('made for a test')).toBe(true);
    expect(Buffer.from(await png.arrayBuffer()).includes('made for a test')).toBe(false);
  });

  it('skips a file whose bytes do not match its name, and pictures over 2 MB', async () => {
    const cookie = await member('priya');
    const res = await postMedia(cookie, { 'photo.jpg': TINY_MP3, 'voice.mp3': pngWithMetadata(), 'ok.png': pngWithMetadata(), 'huge.png': new Uint8Array(2_100_000) });
    const body = (await res.json()) as { stored: Record<string, string>; skipped: { name: string; reason: string }[] };
    expect(Object.keys(body.stored)).toEqual(['ok.png']);
    expect(body.skipped).toEqual([
      { name: 'huge.png', reason: 'larger than 2 MB' },
      { name: 'photo.jpg', reason: 'not a PNG, JPEG, WebP or GIF picture' },
      { name: 'voice.mp3', reason: 'not a known audio format' },
    ]);
  });

  it("puts a picture on a word: only the owner's own pictures, never a recording", async () => {
    const cookie = await member('priya');
    const json = { Cookie: cookie, 'Content-Type': 'application/json' };
    const created = await app.request('/api/studio/decks', { method: 'POST', headers: json, body: JSON.stringify({ title: 'Pictures', targetLang: 'ko', sourceLang: 'en', cardText: '물 | water' }) });
    const { deck } = (await created.json()) as { deck: { id: string; code: string } };
    const card = ((await (await app.request(`/api/decks/code/${deck.code}`)).json()) as { cards: { id: string }[] }).cards[0];
    const upload = async (who: string, bytes: Uint8Array) => {
      const fd = new FormData();
      fd.append('file', new Blob([Uint8Array.from(bytes)]), 'x');
      return ((await (await app.request('/api/media', { method: 'POST', headers: { Cookie: who, Origin: 'http://localhost' }, body: fd })).json()) as { id: string }).id;
    };
    const put = (who: string, mediaId: string | null) =>
      app.request(`/api/studio/decks/${deck.id}/cards/${card.id}/image`, { method: 'PUT', headers: { ...json, Cookie: who }, body: JSON.stringify({ mediaId }) });

    const picture = await upload(cookie, pngWithMetadata());
    expect(picture).toMatch(/\.png$/);
    expect((await put(cookie, picture)).status).toBe(200);
    const practice = (await (await app.request(`/api/decks/code/${deck.code}`)).json()) as { cards: { imageMediaId?: string }[] };
    expect(practice.cards[0].imageMediaId).toBe(picture);

    const recording = await upload(cookie, TINY_MP3);
    const wrongKind = await put(cookie, recording);
    expect(wrongKind.status).toBe(400);
    expect(((await wrongKind.json()) as { error: string }).error).toMatch(/not a picture/);
    const ravi = await member('ravi');
    expect((await put(cookie, await upload(ravi, pngWithMetadata()))).status).toBe(400);
    expect((await put(ravi, picture)).status).toBe(403);

    expect((await put(cookie, null)).status).toBe(200);
    const after = (await (await app.request(`/api/decks/code/${deck.code}`)).json()) as { cards: { imageMediaId?: string }[] };
    expect(after.cards[0].imageMediaId).toBeUndefined();
  });

  it('keeps each account within its media quota', async () => {
    c.close();
    c = createContainer({ dbFile: ':memory:', mediaDir: dir, mediaQuotaBytes: 100 });
    app = createApp(c);
    const cookie = await member('priya');
    expect((await postMedia(cookie, { 'a.mp3': TINY_MP3 })).status).toBe(200);
    const over = await postMedia(cookie, { 'b.mp3': TINY_MP3 });
    expect(over.status).toBe(413);
    expect(((await over.json()) as { error: string }).error).toMatch(/limit for this account/);
    // The same quota applies to single uploads.
    const form = new FormData();
    form.set('file', new File([TINY_MP3], 'c.mp3', { type: 'audio/mpeg' }));
    expect((await app.request('/api/media', { method: 'POST', headers: { Cookie: cookie, Origin: 'http://localhost' }, body: form })).status).toBe(413);
  });

  it('refuses a broken zip and oversized batches', async () => {
    const cookie = await member('priya');
    const broken = await app.request('/api/studio/import/media', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/zip' }, body: 'not a zip' });
    expect(broken.status).toBe(400);
    const many = Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`${i}.mp3`, TINY_MP3]));
    const tooMany = await postMedia(cookie, many);
    expect(tooMany.status).toBe(400);
    expect(((await tooMany.json()) as { error: string }).error).toMatch(/at most 1000 files/);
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
