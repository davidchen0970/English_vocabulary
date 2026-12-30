import assert from 'node:assert/strict';
import {
  parseCell,
  parseWorkbook,
  fetchDecks,
  createProgressStore,
  parseProgressFile,
  removeLegacyRecords,
  LEGACY_KEYS,
} from '../../js/store.js';
import { Status } from '../../js/review.js';
import { fakeXlsx, withQuietWarnings, FakeStorage } from './helpers.mjs';
import { test, asyncTest } from './harness.mjs';

test('parseCell splits a normal cell into word and definition', () => {
  assert.deepEqual(parseCell('able@(adj.4)能;有能力的'), { en: 'able', zh: '(adj.4)能;有能力的' });
});

test('parseCell separates on the first @ only', () => {
  assert.deepEqual(parseCell('a@b@c'), { en: 'a', zh: 'b@c' });
});

test('parseCell returns null on junk instead of throwing', () => {
  assert.equal(parseCell(undefined), null);
  assert.equal(parseCell(null), null);
  assert.equal(parseCell(123), null);
  assert.equal(parseCell('no separator here'), null);
  assert.equal(parseCell('@definition but no word'), null);
  assert.equal(parseCell('   '), null);
});

test('parseCell trims the cell', () => {
  assert.deepEqual(parseCell('  able  @(adj)能 '), { en: 'able', zh: '(adj)能' });
});

test('parseWorkbook takes levels from sheet names, not a hard-coded six', () => {
  const { XLSX, workbook } = fakeXlsx({
    '1級': { rows: [['able@(adj)能'], ['bad row'], [undefined], ['zero@零']] },
    '7級': { rows: [['zebra@(n)斑馬']] },
  });
  const skipped = [];
  const decks = parseWorkbook(workbook, { XLSX }, (info) => skipped.push(info));

  assert.deepEqual([...decks.keys()], ['1級', '7級']);
  assert.equal(decks.get('1級').length, 2, 'the two malformed rows should be skipped');
  assert.equal(decks.get('7級').length, 1);
  assert.equal(skipped.length, 2);
  assert.deepEqual(skipped[0], { reason: 'malformed', sheet: '1級', row: 2, raw: 'bad row' });
});

test('a parsed card carries an id usable as a progress key', () => {
  const { XLSX, workbook } = fakeXlsx({ '1級': { rows: [['able@(adj)能']] } });
  const [entry] = parseWorkbook(workbook, { XLSX }).get('1級');
  assert.deepEqual(entry, { id: '1級|able|(adj)能', level: '1級', en: 'able', zh: '(adj)能' });
});

test('same spelling with another part of speech stays a separate card', () => {

  const { XLSX, workbook } = fakeXlsx({
    '1級': {
      rows: [
        ['above@(adj.5)上文的,前述的'],
        ['above@(adv.5)在上面;在上文;更高'],
        ['above@(prep.5)在…之上'],
      ],
    },
  });
  const entries = parseWorkbook(workbook, { XLSX }).get('1級');

  assert.equal(entries.length, 3, 'de-duplicating part-of-speech variants loses a quarter of the words');
  assert.equal(new Set(entries.map((e) => e.id)).size, 3, 'colliding ids make one rating mark its siblings known');
  assert.equal(new Set(entries.map((e) => e.en)).size, 1);
});

test('only a fully identical row counts as a duplicate, across levels never', () => {
  const { XLSX, workbook } = fakeXlsx({
    '1級': { rows: [['able@(adj)能'], ['able@(adj)能'], ['able@(n)能力']] },
    '2級': { rows: [['able@(adj)能']] },
  });
  const skipped = [];
  const decks = parseWorkbook(workbook, { XLSX }, (info) => skipped.push(info));

  assert.equal(decks.get('1級').length, 2, 'same level, word and definition is the only real duplicate');
  assert.equal(decks.get('2級').length, 1, 'the same word at another level is its own card');
  assert.deepEqual(skipped.map((s) => s.reason), ['duplicate']);
});


test('the progress store bumps its revision on every change', () => {
  const store = createProgressStore(new FakeStorage());
  const start = store.revision;
  store.set('1級|a|甲', Status.FORGOT);
  const afterSet = store.revision;
  assert.ok(afterSet > start);
  store.replaceAll({ '1級|b|乙': Status.MIXED });
  const afterReplace = store.revision;
  assert.ok(afterReplace > afterSet);
  store.remove('1級|b|乙');
  const afterRemove = store.revision;
  assert.ok(afterRemove > afterReplace);
  assert.equal(store.get('1級|b|乙'), null);
  assert.equal(store.remove('1級|b|乙'), false);
  assert.equal(store.revision, afterRemove, 'a missing id must not bump the revision');
  store.clear();
  assert.ok(store.revision > afterRemove);
});


test('parseProgressFile accepts wrapped and plain maps, drops bad records', () => {
  assert.deepEqual(
    parseProgressFile(JSON.stringify({ version: 1, progress: { '1級|a|甲': 'forgot' } })),
    { '1級|a|甲': 'forgot' },
  );
  assert.deepEqual(
    parseProgressFile(JSON.stringify({ '1級|b|乙': 'mixed', bad: 'NEW', worse: 3 })),
    { '1級|b|乙': 'mixed' },
  );
  assert.throws(() => parseProgressFile('[]'), /object of records/);
  assert.throws(() => parseProgressFile('null'), /object of records/);
  assert.throws(() => parseProgressFile('{oops'), SyntaxError);
});

test('the progress store replaces and clears all records at once', () => {
  const store = createProgressStore(new FakeStorage());
  store.set('1級|a|甲', Status.FORGOT);

  assert.deepEqual(store.snapshot(), { '1級|a|甲': 'forgot' });
  const count = store.replaceAll({ '1級|b|乙': Status.KNOWN, junk: 'NEW' });
  assert.equal(count, 1);
  assert.equal(store.get('1級|a|甲'), null);
  assert.equal(store.get('1級|b|乙'), Status.KNOWN);
  assert.equal(store.answered, 1);

  store.clear();
  assert.equal(store.answered, 0);
  assert.deepEqual(store.snapshot(), {});
});


test('createProgressStore works with nothing stored yet', () => {
  const store = createProgressStore(new FakeStorage());
  assert.equal(store.get('anything'), null);
  assert.equal(store.persistent, true);
  assert.equal(store.answered, 0);
});

test('the progress store counts distinct answered cards', () => {
  const store = createProgressStore(new FakeStorage());
  store.set('1級|a|甲', Status.FORGOT);
  store.set('1級|a|甲', Status.KNOWN);
  store.set('1級|b|乙', Status.MIXED);

  assert.equal(store.answered, 2, 'rating the same card again must not count twice');
});

asyncTest('unreadable saved progress is dropped without switching storing off', async () => {
  const storage = new FakeStorage();
  storage.setItem('eng-vocab.progress.v1', '{ this is not JSON');

  const { warnings } = withQuietWarnings(() => {
    const store = createProgressStore(storage);
    assert.equal(store.persistent, true, 'bad old data must not stop all future saving');
    store.set('1級|a|(adj)能', Status.FORGOT);
  });
  assert.ok(warnings.some((w) => w.includes('unreadable')), 'dropping data should be said out loud');

  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual(
    JSON.parse(storage.getItem('eng-vocab.progress.v1')),
    { '1級|a|(adj)能': 'forgot' },
    'answers after the unreadable record still have to be written',
  );

  storage.setItem('eng-vocab.progress.v1', JSON.stringify({ good: 'known', bad: 5, worse: 'x' }));
  const store = createProgressStore(storage);
  assert.equal(store.get('good'), Status.KNOWN);
  assert.equal(store.get('bad'), null, 'the legacy format stored 0/1/2/4/5, which is not a status');
  assert.equal(store.get('worse'), null);
});

asyncTest('createProgressStore degrades to memory when localStorage throws', async () => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.map(String).join(' '));
  try {
    const readable = createProgressStore(new FakeStorage({ throwOnRead: true }));
    assert.equal(readable.persistent, false);
    readable.set('1級|a|(adj)能', Status.FORGOT);
    assert.equal(readable.get('1級|a|(adj)能'), Status.FORGOT, 'studiting has to work even when saving cannot');

    const writable = createProgressStore(new FakeStorage({ throwOnWrite: true }));
    writable.set('1級|a|(adj)能', Status.KNOWN);
    assert.equal(writable.persistent, true);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(writable.persistent, false, 'once a write fails, stop claiming it was saved');
    assert.equal(writable.get('1級|a|(adj)能'), Status.KNOWN);
    assert.ok(warnings.some((w) => w.includes('QuotaExceededError')), 'the reason should be kept');
  } finally {
    console.warn = originalWarn;
  }
});

test('createProgressStore survives having no localStorage at all', () => {
  const store = createProgressStore(undefined);
  assert.equal(store.persistent, false);
  store.set('x', Status.MIXED);
  assert.equal(store.get('x'), Status.MIXED);
});

asyncTest('createProgressStore flushes answers to storage on a debounce', async () => {
  const storage = new FakeStorage();
  const store = createProgressStore(storage);
  store.set('1級|a|甲', Status.FORGOT);
  store.set('1級|b|乙', Status.KNOWN);
  await new Promise((resolve) => setTimeout(resolve, 600));

  assert.deepEqual(
    JSON.parse(storage.getItem('eng-vocab.progress.v1')),
    { '1級|a|甲': 'forgot', '1級|b|乙': 'known' },
  );

  assert.equal(createProgressStore(storage).get('1級|a|甲'), Status.FORGOT);
});

test('removeLegacyRecords clears the whole-sheet keys the old code wrote', () => {
  const storage = new FakeStorage();
  LEGACY_KEYS.forEach((key) => storage.setItem(key, ' huge json blob '));
  removeLegacyRecords(storage);

  assert.equal(storage.map.size, 0);
  assert.doesNotThrow(() => removeLegacyRecords(undefined));
});

asyncTest('fetchDecks handles an HTTP error, a missing XLSX and an empty file', async () => {
  const { XLSX, workbook } = fakeXlsx({ '1級': { rows: [] } });
  XLSX.read = () => workbook;

  await assert.rejects(
    () => fetchDecks({ fetchImpl: async () => ({ ok: true }), XLSX: undefined }),
    /XLSX/,
  );
  await assert.rejects(
    () => fetchDecks({ fetchImpl: async () => ({ ok: false, status: 404 }), XLSX }),
    /HTTP 404/,
  );
  await assert.rejects(() => fetchDecks({ fetchImpl: null, XLSX }), /fetch/);

  const emptyFetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
  await assert.rejects(() => fetchDecks({ fetchImpl: emptyFetch, XLSX }), /no readable/);
});

asyncTest('fetchDecks returns parsed cards on the happy path', async () => {
  const { XLSX, workbook } = fakeXlsx({ '1級': { rows: [['able@(adj)能']] } });
  XLSX.read = () => workbook;

  const decks = await fetchDecks({
    url: './x.xls',
    XLSX,
    fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array(0) }),
  });

  assert.equal(decks.get('1級')[0].en, 'able');
});

asyncTest('fetchDecks streams the download and reports progress', async () => {
  const { XLSX, workbook } = fakeXlsx({ '1級': { rows: [['able@(adj)能']] } });
  XLSX.read = () => workbook;
  const payload = new TextEncoder().encode('12345678');
  const chunks = [payload.slice(0, 4), payload.slice(4)];
  let step = 0;
  const response = {
    ok: true,
    headers: { get: (name) => (name === 'content-length' ? '8' : null) },
    body: {
      getReader: () => ({
        read: async () =>
          step < chunks.length ? { done: false, value: chunks[step++] } : { done: true },
      }),
    },
  };
  const events = [];

  const decks = await fetchDecks({
    url: './x.xls',
    XLSX,
    fetchImpl: async () => response,
    onProgress: (event) => events.push(event),
  });

  assert.equal(decks.get('1級')[0].en, 'able');
  assert.deepEqual(
    events.filter((event) => event.phase === 'download'),
    [
      { phase: 'download', loaded: 4, total: 8 },
      { phase: 'download', loaded: 8, total: 8 },
    ],
  );
  assert.equal(events.at(-1).phase, 'parse');
  assert.equal(events.at(-1).total, 8);
});
