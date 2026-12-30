import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

import { Status, RATINGS, pickRandom, createReviewer } from '../js/review.js';
import { createReviewList } from '../js/review-list.js';
import { createProgressTools } from '../js/progress-tools.js';
import { createUi } from '../js/ui.js';
import {
  parseCell,
  parseWorkbook,
  fetchDecks,
  createProgressStore,
  parseProgressFile,
  removeLegacyRecords,
  LEGACY_KEYS,
} from '../js/store.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(join(ROOT, relative), 'utf8');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    const result = fn();
    if (result instanceof Promise) throw new Error('test() takes a synchronous function; use asyncTest()');
    passed += 1;
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

const asyncTests = [];
function asyncTest(name, fn) {
  asyncTests.push({ name, fn });
}

function fakeXlsx(rowsBySheet) {
  return {
    XLSX: {
      utils: {
        sheet_to_json: (sheet) => sheet.rows,
      },
    },
    workbook: {
      SheetNames: Object.keys(rowsBySheet),
      Sheets: rowsBySheet,
    },
  };
}

function withQuietWarnings(fn) {
  const original = console.warn;
  const seen = [];
  console.warn = (...args) => seen.push(args.map(String).join(' '));
  try {
    const result = fn();
    if (result instanceof Promise) throw new Error('withQuietWarnings only wraps synchronous code');
    return { result, warnings: seen };
  } finally {
    console.warn = original;
  }
}

class FakeStorage {
  constructor({ throwOnRead = false, throwOnWrite = false } = {}) {
    this.map = new Map();
    this.throwOnRead = throwOnRead;
    this.throwOnWrite = throwOnWrite;
  }

  getItem(key) {
    if (this.throwOnRead) throw new Error('SecurityError');
    return this.map.has(key) ? this.map.get(key) : null;
  }

  setItem(key, value) {
    if (this.throwOnWrite) throw new Error('QuotaExceededError');
    this.map.set(key, String(value));
  }

  removeItem(key) {
    this.map.delete(key);
  }
}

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

test('pickRandom: empty input gives null, rnd near 1 stays in range', () => {
  assert.equal(pickRandom([], () => 0.5), null);
  assert.equal(pickRandom(null, () => 0.5), null);
  const items = ['a', 'b', 'c'];
  assert.equal(pickRandom(items, () => 0), 'a');
  assert.equal(pickRandom(items, () => 0.999999), 'c');
  assert.equal(items.length, 3, 'pickRandom must not modify the array it was given');
});

test('createReviewer picks a level then a card, both uniformly', () => {
  const decks = new Map([
    ['1級', [{ id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' }]],
    ['2級', [{ id: '2級|b|乙', level: '2級', en: 'b', zh: '乙' }]],
  ]);

  const reviewer = createReviewer({ decks, rnd: () => 0.9 });
  const question = reviewer.next();

  assert.equal(question.entry.level, '2級');
  assert.equal(question.status, Status.NEW, 'an unanswered card should be NEW (grey)');
  assert.equal(reviewer.current.id, '2級|b|乙');
});

test('next(level) draws only from the chosen level when one is given', () => {
  const decks = new Map([
    ['1級', [{ id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' }]],
    ['2級', [{ id: '2級|b|乙', level: '2級', en: 'b', zh: '乙' }]],
  ]);
  const reviewer = createReviewer({ decks, rnd: () => 0.99 });

  for (let i = 0; i < 5; i += 1) {
    const question = reviewer.next('2級');
    assert.equal(question.entry.level, '2級');
    assert.equal(question.entry.id, '2級|b|乙');
  }
  assert.equal(reviewer.next().entry.level, '2級', 'no level still draws across all decks');
});

test('createReviewer ignores empty sheets', () => {
  const decks = new Map([
    ['1級', []],
    ['2級', [{ id: '2級|b|乙', level: '2級', en: 'b', zh: '乙' }]],
  ]);
  const reviewer = createReviewer({ decks, rnd: () => 0 });

  assert.deepEqual([...reviewer.levels], ['2級']);
  assert.equal(reviewer.next().entry.level, '2級');
});

test('next() returns null with nothing to draw instead of throwing', () => {
  const reviewer = createReviewer({ decks: new Map(), rnd: () => 0 });
  assert.equal(reviewer.next(), null);
  assert.equal(reviewer.current, null);
});

test('rating really writes (the old page bound no handler at all)', () => {
  const decks = new Map([['1級', [{ id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' }]]]);
  const storage = new Map();
  const progress = {
    get: (id) => storage.get(id) ?? null,
    set: (id, status) => storage.set(id, status),
  };
  const reviewer = createReviewer({ decks, progress, rnd: () => 0 });

  reviewer.next();
  for (const rating of RATINGS) {
    assert.equal(reviewer.rate(rating.status), rating.status);
    assert.equal(storage.get('1級|a|甲'), rating.status);
  }
});

test('rate rejects unknown statuses and refuses to score before a draw', () => {
  const decks = new Map([['1級', [{ id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' }]]]);
  const progress = new Map();
  const reviewer = createReviewer({ decks, progress, rnd: () => 0 });

  assert.equal(reviewer.rate(Status.KNOWN), null, 'rating before a draw must be a no-op');
  reviewer.next();
  assert.equal(reviewer.rate('not-a-status'), null, 'an unrecognised status must be refused');
  assert.equal(progress.size, 0);
});

test('drawing a card that was answered before shows its stored status', () => {
  const entry = { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' };
  const progress = new Map([[entry.id, Status.KNOWN]]);
  const reviewer = createReviewer({ decks: new Map([['1級', [entry]]]), progress, rnd: () => 0 });

  assert.equal(reviewer.next().status, Status.KNOWN);
});

test('an unreadable stored status falls back to NEW instead of painting junk', () => {
  const entry = { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' };
  const reviewer = createReviewer({
    decks: new Map([['1級', [entry]]]),
    progress: { get: () => 'the legacy number 5' },
    rnd: () => 0,
  });

  assert.equal(reviewer.next().status, Status.NEW);
});

test('pool lists only forgotten and mixed cards with their status', () => {
  const entries = [
    { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' },
    { id: '1級|b|乙', level: '1級', en: 'b', zh: '乙' },
    { id: '1級|c|丙', level: '1級', en: 'c', zh: '丙' },
    { id: '1級|d|丁', level: '1級', en: 'd', zh: '丁' },
  ];
  const progress = new Map([
    [entries[0].id, Status.FORGOT],
    [entries[1].id, Status.MIXED],
    [entries[2].id, Status.KNOWN],
  ]);
  const reviewer = createReviewer({
    decks: new Map([['1級', entries]]),
    progress,
    rnd: () => 0,
  });

  assert.deepEqual(
    reviewer.pool().map(({ entry, status }) => [entry.id, status]),
    [
      [entries[0].id, Status.FORGOT],
      [entries[1].id, Status.MIXED],
    ],
  );
});

test('pick selects a card by id and reports its stored status', () => {
  const entries = [
    { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' },
    { id: '1級|b|乙', level: '1級', en: 'b', zh: '乙' },
  ];
  const reviewer = createReviewer({
    decks: new Map([['1級', entries]]),
    progress: new Map([[entries[1].id, Status.MIXED]]),
    rnd: () => 0,
  });

  const question = reviewer.pick(entries[1].id);
  assert.equal(reviewer.current.id, entries[1].id);
  assert.equal(question.status, Status.MIXED);
  assert.equal(reviewer.pick('no such id'), null);
  assert.equal(reviewer.current, null);
});

test('nextReview prefers forgotten cards over mixed ones', () => {
  const entries = [
    { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' },
    { id: '1級|b|乙', level: '1級', en: 'b', zh: '乙' },
    { id: '1級|c|丙', level: '1級', en: 'c', zh: '丙' },
  ];
  const progress = new Map([
    [entries[0].id, Status.MIXED],
    [entries[1].id, Status.FORGOT],
    [entries[2].id, Status.FORGOT],
  ]);
  const reviewer = createReviewer({
    decks: new Map([['1級', entries]]),
    progress,
    rnd: () => 0,
  });

  assert.equal(reviewer.nextReview().entry.id, entries[1].id, 'mixed came before forgotten in the pool');
  progress.set(entries[1].id, Status.KNOWN);
  assert.equal(reviewer.nextReview().entry.id, entries[2].id);
  progress.set(entries[2].id, Status.KNOWN);
  const fallback = reviewer.nextReview();
  assert.equal(fallback.entry.id, entries[0].id, 'mixed is still drawn when no forgotten cards remain');
  assert.equal(fallback.status, Status.MIXED);
});

test('nextReview draws only cards rated forgot or mixed', () => {
  const entries = [
    { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' },
    { id: '1級|b|乙', level: '1級', en: 'b', zh: '乙' },
    { id: '1級|c|丙', level: '1級', en: 'c', zh: '丙' },
    { id: '1級|d|丁', level: '1級', en: 'd', zh: '丁' },
  ];
  const progress = new Map([
    [entries[0].id, Status.KNOWN],
    [entries[1].id, Status.MIXED],
    [entries[2].id, Status.NEW],
  ]);
  const reviewer = createReviewer({
    decks: new Map([['1級', entries]]),
    progress,
    rnd: () => 0.99,
  });

  const question = reviewer.nextReview();
  assert.equal(question.entry.id, entries[1].id);
  assert.equal(question.status, Status.MIXED);
});

test('nextReview returns null and clears current when the pool is empty', () => {
  const entries = [{ id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' }];
  const reviewer = createReviewer({
    decks: new Map([['1級', entries]]),
    progress: new Map([[entries[0].id, Status.KNOWN]]),
    rnd: () => 0,
  });
  reviewer.next();
  assert.ok(reviewer.current);

  assert.equal(reviewer.nextReview(), null);
  assert.equal(reviewer.current, null, 'a stale current card would still accept a rating');
});

test('rating a review card as known removes it from the pool', () => {
  const entry = { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' };
  const progress = new Map([[entry.id, Status.FORGOT]]);
  const reviewer = createReviewer({
    decks: new Map([['1級', [entry]]]),
    progress,
    rnd: () => 0,
  });

  assert.equal(reviewer.nextReview().entry.id, entry.id);
  reviewer.rate(Status.KNOWN);
  assert.equal(reviewer.nextReview(), null);
});

test('the rating list matches Status and the on-screen button order', () => {

  assert.deepEqual(RATINGS.map((r) => r.label), ['忘記了', '還可以', '我記得!']);
  RATINGS.forEach((r) => assert.ok(Object.values(Status).includes(r.status)));
});

function fakeElement(id) {
  return {
    id,
    dataset: {},
    attributes: {},
    textContent: '',
    title: '',
    disabled: false,
    hidden: false,
    open: false,
    children: [],
    _listeners: {},
    addEventListener(type, handler) {
      (this._listeners[type] ??= []).push(handler);
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this.children = [...nodes];
    },
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
    focus() {
      this.focused = true;
    },
    click() {
      (this._listeners.click ?? []).forEach((handler) => handler({ target: this }));
    },
    press(key) {
      const event = {
        key,
        target: this,
        prevented: false,
        preventDefault() {
          this.prevented = true;
        },
      };
      (this._listeners.keydown ?? []).forEach((handler) => handler(event));
      return event;
    },
  };
}

function makeFakeDom() {
  const els = {
    card: fakeElement('card'),
    word: fakeElement('word'),
    translation: fakeElement('translation'),
    draw: fakeElement('draw'),
    speak: fakeElement('speak'),
    review: fakeElement('review'),
    level: fakeElement('level'),
    meta: fakeElement('meta'),
    undo: fakeElement('undo'),
    'level-picker': fakeElement('level-picker'),
    'review-open': fakeElement('review-open'),
    'review-dialog': fakeElement('review-dialog'),
    'review-count': fakeElement('review-count'),
    'review-filter': fakeElement('review-filter'),
    'review-level': fakeElement('review-level'),
    'review-list': fakeElement('review-list'),
    'review-empty': fakeElement('review-empty'),
    'review-close': fakeElement('review-close'),
    'progress-open': fakeElement('progress-open'),
    'progress-dialog': fakeElement('progress-dialog'),
    'progress-close': fakeElement('progress-close'),
    'progress-export': fakeElement('progress-export'),
    'progress-import': fakeElement('progress-import'),
    'progress-file': fakeElement('progress-file'),
    'progress-clear': fakeElement('progress-clear'),
    'progress-count': fakeElement('progress-count'),
    'progress-status': fakeElement('progress-status'),
  };
  const ratings = ['forgot', 'mixed', 'known'].map((status) => {
    const element = fakeElement(`rate-${status}`);
    element.dataset.status = status;
    return element;
  });
  const listeners = {};
  return {
    els,
    ratings,
    getElementById: (id) => els[id] ?? null,
    createElement: (tag) => fakeElement(tag),
    querySelectorAll: (selector) => (selector === '[data-status]' ? ratings : []),
    querySelector: () => null,
    addEventListener(type, handler) {
      (listeners[type] ??= []).push(handler);
    },
    pressKey(key, extra = {}) {
      const event = {
        key,
        target: null,
        defaultPrevented: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        ...extra,
      };
      (listeners.keydown ?? []).forEach((handler) => handler(event));
      return event;
    },
  };
}

test('ui.render puts the word, the definition and the state in the right places', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'above', zh: '(adj.5)上文的' }, status: Status.NEW });

  assert.equal(dom.els.word.textContent, 'above');
  assert.equal(dom.els.translation.textContent, '(adj.5)上文的');
  assert.equal(
    dom.els.card.dataset.status,
    'new',
    'Status keys are NEW and values are new; comparing the wrong side whitens every card',
  );
});

test('the level picker lists the decks and reports its selection', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  const seen = [];
  ui.onLevelChange((level) => seen.push(level));

  ui.setLevels(['1級', '2級']);
  const picker = dom.els['level-picker'];
  assert.deepEqual(
    picker.children.map((option) => [option.value, option.textContent]),
    [['', '全部等級'], ['1級', '1級'], ['2級', '2級']],
  );
  assert.equal(ui.selectedLevel(), null);

  picker.value = '2級';
  picker._listeners.change[0]({ target: picker });
  assert.equal(ui.selectedLevel(), '2級');
  assert.deepEqual(seen, ['2級']);

  ui.setReady(false);
  assert.equal(picker.disabled, true);
  ui.setReady(true);
  assert.equal(picker.disabled, false);
});

test('the speak button unlocks for a card and locks for a message', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  const clicks = [];
  ui.onSpeak(() => clicks.push('speak'));

  ui.showMessage('載入中');
  assert.equal(dom.els.speak.disabled, true);
  ui.render({ entry: { en: 'above', zh: '上文的', level: '1級' }, status: Status.NEW });
  assert.equal(dom.els.speak.disabled, false);
  dom.els.speak.click();
  assert.deepEqual(clicks, ['speak']);
});

test('render writes the level badge and a message clears it', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'above', zh: '(adj.5)上文的', level: '4級' }, status: Status.NEW });

  assert.equal(dom.els.level.textContent, '4級');
  ui.showMessage('單字表載入中…');
  assert.equal(dom.els.level.textContent, '');
});

test('setPractised writes the answered count against the total', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.setPractised(3, 8798);
  assert.equal(dom.els.meta.textContent, '已練習 3 / 8798');
});

test('a drawn card starts with the definition hidden', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'above', zh: '(adj.5)上文的' }, status: Status.NEW });

  assert.equal(dom.els.translation.textContent, '(adj.5)上文的');
  assert.equal(dom.els.card.dataset.revealed, 'false');
  assert.equal(dom.els.card.getAttribute('aria-expanded'), 'false');
});

test('clicking the card reveals the definition and clicking again hides it', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'above', zh: '(adj.5)上文的' }, status: Status.NEW });

  dom.els.card.click();
  assert.equal(dom.els.card.dataset.revealed, 'true');
  assert.equal(dom.els.card.getAttribute('aria-expanded'), 'true');

  dom.els.card.click();
  assert.equal(dom.els.card.dataset.revealed, 'false');
  assert.equal(dom.els.card.getAttribute('aria-expanded'), 'false');
});

test('Space and Enter toggle the definition and swallow the default scroll', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'a', zh: '甲' }, status: Status.NEW });

  const space = dom.els.card.press(' ');
  assert.equal(space.prevented, true);
  assert.equal(dom.els.card.dataset.revealed, 'true');

  const enter = dom.els.card.press('Enter');
  assert.equal(enter.prevented, true);
  assert.equal(dom.els.card.dataset.revealed, 'false');
});

test('another key does not toggle the definition', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'a', zh: '甲' }, status: Status.NEW });

  const tab = dom.els.card.press('Tab');
  assert.equal(tab.prevented, false);
  assert.equal(dom.els.card.dataset.revealed, 'false');
});

test('drawing a new card hides the definition again', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'a', zh: '甲' }, status: Status.NEW });
  dom.els.card.click();
  assert.equal(dom.els.card.dataset.revealed, 'true');

  ui.render({ entry: { en: 'b', zh: '乙' }, status: Status.NEW });
  assert.equal(dom.els.card.dataset.revealed, 'false');
  assert.equal(dom.els.translation.textContent, '乙');
});

test('a message also resets the reveal state', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'a', zh: '甲' }, status: Status.KNOWN });
  dom.els.card.click();
  assert.equal(dom.els.card.dataset.revealed, 'true');

  ui.showMessage('單字表載入中…');
  assert.equal(dom.els.card.dataset.revealed, 'false');
});

test('ui.paint changes the state and leaves the text alone', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'above', zh: '(adj.5)上文的' }, status: Status.NEW });
  ui.paint(Status.KNOWN);

  assert.equal(dom.els.card.dataset.status, 'known');
  assert.equal(dom.els.word.textContent, 'above', 'scoring must not clear the card');
});

test('an unrecognised status degrades to none instead of leaving a dirty attribute', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'a', zh: '甲' }, status: 'NEW' });

  assert.equal(dom.els.card.dataset.status, Status.NONE, 'a key (NEW) was passed where a value (new) belongs');
});

test('ui.showMessage reuses the word slot and clears the definition', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.render({ entry: { en: 'a', zh: '甲' }, status: Status.KNOWN });
  ui.showMessage('單字表載入中…');

  assert.equal(dom.els.word.textContent, '單字表載入中…');
  assert.equal(dom.els.translation.textContent, '');
  assert.equal(dom.els.card.dataset.status, Status.NONE);
});

test('the three rating buttons deliver their status when clicked', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  const seen = [];
  ui.onRate((status) => seen.push(status));
  dom.ratings.forEach((button) => button.click());

  assert.deepEqual(seen, ['forgot', 'mixed', 'known']);
});

test('keys 1, 2, and 3 rate, ignoring inputs, modifiers, and open dialogs', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  const seen = [];
  ui.onRate((status) => seen.push(status));

  dom.pressKey('1');
  dom.pressKey('2');
  dom.pressKey('3');
  dom.pressKey('1', { target: { closest: () => ({}) } });
  dom.pressKey('2', { ctrlKey: true });
  dom.querySelector = (selector) => (selector === 'dialog[open]' ? {} : null);
  dom.pressKey('3');
  dom.querySelector = () => null;
  dom.pressKey('4');

  assert.deepEqual(seen, ['forgot', 'mixed', 'known']);
});

test('the undo button reports clicks and follows setUndoReady', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  let clicks = 0;
  ui.onUndo(() => {
    clicks += 1;
  });

  ui.setUndoReady(false);
  assert.equal(dom.els.undo.disabled, true);
  ui.setUndoReady(true);
  assert.equal(dom.els.undo.disabled, false);
  dom.els.undo.click();
  assert.equal(clicks, 1);
});

test('onReview fires when the review button is clicked', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  let clicks = 0;
  ui.onReview(() => {
    clicks += 1;
  });
  dom.els.review.click();
  assert.equal(clicks, 1);
});

test('setReady drives both draw buttons; the persistence note lands on title', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  ui.setReady(false);
  assert.equal(dom.els.draw.disabled, true);
  assert.equal(dom.els.review.disabled, true);
  ui.setReady(true);
  assert.equal(dom.els.draw.disabled, false);
  assert.equal(dom.els.review.disabled, false);
  ui.notePersistenceUnavailable();

  assert.match(dom.els.draw.title, /無法保存/);
});

test('markDrawUsed renames the draw button once a card is out', () => {
  const dom = makeFakeDom();
  const ui = createUi(dom);
  dom.els.draw.textContent = '隨機選一個';
  ui.markDrawUsed();
  assert.equal(dom.els.draw.textContent, '下一個');
});

test('the review list renders pooled cards with level, word and status', () => {
  const dom = makeFakeDom();
  const list = createReviewList(dom);
  list.open([
    { entry: { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' }, status: Status.FORGOT },
    { entry: { id: '2級|b|乙', level: '2級', en: 'b', zh: '乙' }, status: Status.MIXED },
  ]);

  const dialog = dom.els['review-dialog'];
  assert.equal(dialog.open, true);
  assert.equal(dom.els['review-empty'].hidden, true);
  const rows = dom.els['review-list'].children.map((item) => item.children[0]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].className, 'review-item');
  assert.deepEqual(
    rows[0].children.map((span) => [span.className, span.dataset.status ?? null, span.textContent]),
    [
      ['review-item__level', null, '1級'],
      ['review-item__word', null, 'a'],
      ['review-item__zh', null, '甲'],
      ['review-item__status', 'forgot', '忘記了'],
    ],
  );
  assert.equal(rows[1].children[3].textContent, '還可以');
});

test('the review list sorts forgotten first, then by level and word', () => {
  const dom = makeFakeDom();
  const list = createReviewList(dom);
  list.open([
    { entry: { id: '2級|b|乙', level: '2級', en: 'b', zh: '乙' }, status: Status.MIXED },
    { entry: { id: '3級|z|丙', level: '3級', en: 'z', zh: '丙' }, status: Status.FORGOT },
    { entry: { id: '1級|b|丁', level: '1級', en: 'b', zh: '丁' }, status: Status.FORGOT },
    { entry: { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' }, status: Status.FORGOT },
  ]);

  const words = dom.els['review-list'].children.map((item) => item.children[0].children[1].textContent);
  assert.deepEqual(words, ['a', 'b', 'z', 'b']);
  assert.equal(dom.els['review-count'].textContent, '共 4 個');
});

test('the review list filters by level while keeping the total count', () => {
  const dom = makeFakeDom();
  const list = createReviewList(dom);
  list.open([
    { entry: { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' }, status: Status.FORGOT },
    { entry: { id: '2級|b|乙', level: '2級', en: 'b', zh: '乙' }, status: Status.MIXED },
  ]);

  const select = dom.els['review-level'];
  assert.equal(dom.els['review-filter'].hidden, false);
  assert.deepEqual(
    select.children.map((option) => [option.value, option.textContent]),
    [['', '全部等級'], ['1級', '1級'], ['2級', '2級']],
  );

  select.value = '2級';
  select._listeners.change[0]({ target: select });
  assert.equal(dom.els['review-list'].children.length, 1);
  assert.equal(dom.els['review-list'].children[0].children[0].children[1].textContent, 'b');
  assert.equal(dom.els['review-count'].textContent, '共 2 個');

  select.value = '9級';
  select._listeners.change[0]({ target: select });
  assert.equal(dom.els['review-list'].children.length, 0);
  assert.equal(dom.els['review-empty'].hidden, false);
  assert.equal(dom.els['review-empty'].textContent, '這個等級目前沒有需要複習的單字');
});

test('the review list shows its empty message and closes from its button', () => {
  const dom = makeFakeDom();
  const list = createReviewList(dom);
  list.open([]);

  assert.equal(dom.els['review-empty'].hidden, false);
  assert.equal(dom.els['review-empty'].textContent, '目前沒有需要複習的單字');
  assert.equal(dom.els['review-filter'].hidden, true);
  assert.equal(dom.els['review-count'].textContent, '共 0 個');
  assert.equal(dom.els['review-list'].children.length, 0);
  dom.els['review-close'].click();
  assert.equal(dom.els['review-dialog'].open, false);
  assert.equal(dom.els['review-open'].focused, true, 'focus should return to the opener');
});

test('clicking a review item reports its id and closes the dialog', () => {
  const dom = makeFakeDom();
  const list = createReviewList(dom);
  const seen = [];
  list.onSelect((id) => seen.push(id));
  list.open([{ entry: { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' }, status: Status.FORGOT }]);

  dom.els['review-list'].children[0].children[0].click();
  assert.deepEqual(seen, ['1級|a|甲']);
  assert.equal(dom.els['review-dialog'].open, false);
});

test('a click on the dialog backdrop closes it', () => {
  const dom = makeFakeDom();
  const list = createReviewList(dom);
  list.open([]);
  const dialog = dom.els['review-dialog'];
  assert.equal(dialog.open, true);
  dialog.click();
  assert.equal(dialog.open, false);
});

test('the review list button shows the pool size once it is non-zero', () => {
  const dom = makeFakeDom();
  const list = createReviewList(dom);
  list.setPoolCount(0);
  assert.equal(dom.els['review-open'].textContent, '複習清單');
  list.setPoolCount(12);
  assert.equal(dom.els['review-open'].textContent, '複習清單 (12)');
});

test('the review list opens from its button and respects setReady', () => {
  const dom = makeFakeDom();
  const list = createReviewList(dom);
  let opened = 0;
  list.bindOpen(() => {
    opened += 1;
  });
  list.setReady(false);
  assert.equal(dom.els['review-open'].disabled, true);
  list.setReady(true);
  assert.equal(dom.els['review-open'].disabled, false);
  dom.els['review-open'].click();
  assert.equal(opened, 1);
});

test('the progress dialog exports, imports, and arms clear before wiping', () => {
  const dom = makeFakeDom();
  const tools = createProgressTools(dom);
  const calls = [];
  tools.onExport(() => calls.push('export'));
  tools.onImport((file) => calls.push(`import:${file.name}`));
  tools.onClear(() => calls.push('clear'));

  tools.open(3, 8798);
  assert.equal(dom.els['progress-dialog'].open, true);
  assert.equal(dom.els['progress-count'].textContent, '已練習 3 / 8798 個單字');
  assert.equal(dom.els['progress-clear'].textContent, '清除進度');

  dom.els['progress-export'].click();
  dom.els['progress-import'].click();
  dom.els['progress-file'].files = [{ name: 'backup.json', text: async () => '{}' }];
  dom.els['progress-file']._listeners.change[0]({ target: dom.els['progress-file'] });

  dom.els['progress-clear'].click();
  assert.equal(dom.els['progress-clear'].textContent, '再按一次確認清除');
  assert.deepEqual(calls, ['export', 'import:backup.json'], 'first clear click must not wipe');

  dom.els['progress-clear'].click();
  assert.deepEqual(calls, ['export', 'import:backup.json', 'clear']);
  assert.equal(dom.els['progress-clear'].textContent, '清除進度');

  dom.els['progress-clear'].click();
  dom.els['progress-close'].click();
  assert.equal(dom.els['progress-dialog'].open, false);
  assert.equal(dom.els['progress-open'].focused, true, 'focus should return to the opener');
  tools.open(0);
  assert.equal(dom.els['progress-clear'].textContent, '清除進度', 'closing must disarm clear');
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

test('the reviewer caches its pool until the progress revision moves', () => {
  const entries = [
    { id: '1級|a|甲', level: '1級', en: 'a', zh: '甲' },
    { id: '1級|b|乙', level: '1級', en: 'b', zh: '乙' },
  ];
  const statuses = new Map([[entries[0].id, Status.FORGOT]]);
  let revision = 1;
  let reads = 0;
  const progress = {
    get(id) {
      reads += 1;
      return statuses.get(id) ?? null;
    },
    get revision() {
      return revision;
    },
  };
  const reviewer = createReviewer({ decks: new Map([['1級', entries]]), progress });

  assert.equal(reviewer.pool().length, 1);
  const firstReads = reads;
  assert.equal(reviewer.pool().length, 1);
  assert.equal(reads, firstReads, 'an unchanged revision must reuse the cached pool');

  revision += 1;
  statuses.set(entries[1].id, Status.MIXED);
  assert.equal(reviewer.pool().length, 2);
  assert.ok(reads > firstReads);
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

test('a page missing a required element fails loudly instead of silently', () => {
  const dom = makeFakeDom();
  dom.getElementById = (id) => (id === 'word' ? null : dom.els[id] ?? null);
  assert.throws(() => createUi(dom), /missing #word/);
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

const html = read('index.html');
const css = read('style.css');
const jsSources = [
  'js/copy.js',
  'js/dom.js',
  'js/review.js',
  'js/review-list.js',
  'js/progress-tools.js',
  'js/store.js',
  'js/ui.js',
  'js/main.js',
];
const jsAll = jsSources.map(read).join('\n');

const jsCode = jsAll.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const statusValues = Object.values(Status);

test('Chinese UI copy lives only in js/copy.js', () => {
  for (const file of jsSources.filter((name) => name !== 'js/copy.js')) {
    const offending = read(file)
      .split('\n')
      .filter((line) => /[\u3400-\u9fff]/.test(line) && !line.includes('LEGACY_KEYS'));
    assert.equal(
      offending.length,
      0,
      `${file} hard-codes Chinese copy; move it into js/copy.js: ${offending[0] ?? ''}`,
    );
  }
});

test('every local file index.html references exists', () => {
  const refs = [...html.matchAll(/(?:src|href)="(?!https?:)([^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 2, `expected style.css and js/main.js, found ${refs.length} references`);
  refs.forEach((ref) => assert.doesNotThrow(() => read(ref), `index.html points at a missing ${ref}`));
});

test('every id the JS looks up exists in the HTML', () => {
  const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const table = jsAll.match(/const ELEMENT_IDS = \{([\s\S]*?)\};/);
  assert.ok(table, 'ui.js should keep its ids in the ELEMENT_IDS table');

  const wanted = [...table[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(wanted.length >= 4, `expected card/word/translation/draw, found ${wanted.length}`);
  wanted.forEach((id) => assert.ok(htmlIds.has(id), `ui.js wants #${id} but index.html has no such id`));

  [...jsAll.matchAll(/getElementById\('([^']+)'\)/g)]
    .map((m) => m[1])
    .forEach((id) => assert.ok(htmlIds.has(id), `JS reads #${id}, which index.html does not have`));

  [...jsAll.matchAll(/requireElement\(scope, '([^']+)'\)/g)]
    .map((m) => m[1])
    .forEach((id) => assert.ok(htmlIds.has(id), `requireElement wants #${id}, which index.html does not have`));
});

test('every data-status in the HTML is a status the code knows', () => {
  const used = [...html.matchAll(/data-status="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(used.length >= 3, 'all three rating buttons need a data-status');
  used.forEach((value) => assert.ok(statusValues.includes(value), `index.html has unknown data-status="${value}"`));
});

test('every CSS data-status selector is real, and every rateable one has a colour', () => {
  const styled = new Set([...css.matchAll(/\[data-status="([^"]+)"\]/g)].map((m) => m[1]));
  [...styled].forEach((value) =>
    assert.ok(statusValues.includes(value), `style.css has an unknown [data-status="${value}"]`),
  );
  RATINGS.forEach(({ status }) =>
    assert.ok(styled.has(status), `${status} can be reached by a button but style.css gives it no colour`),
  );
});

test('JavaScript no longer decides colours', () => {
  assert.doesNotMatch(jsCode, /#[0-9a-fA-F]{3,6}\b/, 'no hex colours belong in js/');
  assert.doesNotMatch(jsCode, /style\.backgroundColor/, 'no inline styling from JavaScript');
  assert.doesNotMatch(jsCode, /innerHTML/, 'card text comes from a data file, so use textContent');
});

test('the superseded scripts are gone and are not double-loaded', () => {
  assert.doesNotMatch(html, /script\.js/, 'index.html still references the old script.js');
  assert.doesNotMatch(html, /onclick=/, 'no inline onclick handlers');
  let exists = true;
  try {
    read('script.js');
  } catch {
    exists = false;
  }
  assert.equal(exists, false, 'js/main.js replaced script.js; the old file should be git rm-ed');
});

test('a Chinese page declares its charset', () => {
  assert.match(html, /<meta charset="utf-8">/i);
});

test('the draw button starts disabled and is enabled once data is ready', () => {
  assert.match(html, /id="draw"[^>]*disabled/, 'the draw button should start disabled in index.html');
  assert.match(jsAll, /setReady\(true\)/, 'main.js should enable it after the word list arrives');
});

asyncTest('the real senior_7000.xls parses through the same path', async () => {
  let XLSX;
  try {
    XLSX = createRequire(import.meta.url)('xlsx');
  } catch {
    console.log('   (skipping the real-data test: no xlsx package; point NODE_PATH at one to run it)');
    return;
  }
  const fs = await import('node:fs/promises');
  const bytes = await fs.readFile(join(ROOT, 'senior_7000.xls'));
  const workbook = XLSX.read(bytes, { type: 'buffer' });
  const decks = parseWorkbook(workbook, { XLSX });

  assert.deepEqual([...decks.keys()], ['1級', '2級', '3級', '4級', '5級', '6級']);
  const all = [...decks.values()].flat();

  assert.equal(all.length, 8798, 'dropping part-of-speech variants as duplicates loses a quarter');
  assert.equal(new Set(all.map((e) => e.id)).size, all.length, 'ids must be unique');

  const perHeadword = new Map();
  all.forEach((e) => {
    const key = `${e.level}|${e.en}`;
    perHeadword.set(key, (perHeadword.get(key) ?? 0) + 1);
  });
  const variants = [...perHeadword.values()].filter((n) => n > 1);
  assert.ok(variants.length > 400, `${variants.length} headwords have part-of-speech siblings that need own scores`);

  all.forEach((entry) => {
    assert.ok(entry.en.length > 0 && entry.zh.length > 0, `${JSON.stringify(entry)} did not split cleanly`);
    assert.ok(!entry.en.includes('@'), 'the separator should leave no residue');
  });

  const reviewer = createReviewer({ decks, progress: createProgressStore(new FakeStorage()) });
  for (let i = 0; i < 500; i += 1) {
    const { entry, status } = reviewer.next();
    assert.ok(statusValues.includes(status));
    reviewer.rate(RATINGS[i % RATINGS.length].status);
    assert.ok(entry.en && entry.zh);
  }
});

const CHECKER = join(ROOT, 'scripts', 'check_commit_msg.py');
const MSG_DIR = mkdtempSync(join(tmpdir(), 'vocab-commit-msg-'));

function messageFile(name, text) {
  const path = join(MSG_DIR, name);
  writeFileSync(path, text, 'utf8');
  return path;
}

function runChecker(args) {
  return spawnSync('python3', [CHECKER, ...args], { encoding: 'utf8' });
}

const complaints = (stderr) => stderr.split('\n').filter((line) => line.startsWith('  - '));

function accepts(name, text) {
  test(`commit shape: ${name} is accepted`, () => {
    const result = runChecker([messageFile('msg.txt', text)]);
    assert.equal(result.status, 0, `expected acceptance, got:\n${result.stderr}`);
  });
}

function rejects(name, text, complaint) {
  test(`commit shape: ${name} is rejected`, () => {
    const result = runChecker([messageFile('msg.txt', text)]);
    assert.equal(result.status, 1, `${JSON.stringify(text)} should have been rejected`);
    assert.ok(
      result.stderr.includes(complaint),
      `expected the complaint "${complaint}", got:\n${result.stderr}`,
    );
  });
}

if (spawnSync('python3', ['--version'], { encoding: 'utf8' }).status !== 0) {
  console.log('   (skipping the commit-shape checks: no python3 on this machine)');
} else if (!existsSync(CHECKER)) {
  console.log(`   (skipping the commit-shape checks: ${CHECKER} is missing)`);
} else {

  accepts('numbered items', `refactor(store): keep the level in the progress key

1. A progress key now carries level, word and definition.
2. Part-of-speech siblings stop sharing one answer.
`);

  accepts('sub-items', `docs(tools): write down how to run the two suites

1. Each suite answers a different question.
   a. The logic suite runs without a browser.
   b. The browser suite needs Chrome and puppeteer-core.
2. Both are documented so nobody reads one as the other.
`);

  accepts('CJK inside backticks', 'fix(ui): hold the card to the values of Status\n\n1. The sheet names are `1級` through `6級` and one shows up in a fixture.\n');

  accepts('subject alone', 'chore(git): track the gitignore this repo has been missing\n');

  rejects('a subject ending in a period', 'feat(store): add a rule.\n', 'ends with a period');
  rejects('an unknown type', 'vocab(store): add a rule\n', 'unknown type');
  rejects('a made-up type', 'frobnicate(store): add a rule\n', 'unknown type');
  rejects(
    'no blank line under the subject',
    'feat(store): add a rule\n1. Needs a blank line under the subject.\n',
    'a blank line has to separate',
  );
  rejects(
    'a bullet',
    'feat(store): add a rule\n\n* A bullet, which this log does not use.\n',
    'bullets are not used here',
  );
  rejects('a dash instead', 'feat(store): add a rule\n\n- A dash instead.\n', 'bullets are not used here');
  rejects(
    'a soft-wrapped item',
    'feat(store): add a rule\n\n1. First item that continues\n   onto a second line.\n',
    'neither an item',
  );
  rejects(
    'a gap in the numbering',
    'feat(store): add a rule\n\n1. First item.\n3. Third without a second.\n',
    'numbered 3. where the next number is 2.',
  );
  rejects(
    'a citation marker',
    'docs(readme): record the run\n\n1. Eleven findings [1], none blocking.\n',
    'citation marker',
  );
  rejects(
    'a subject that is not English',
    'feat(store): 用模組把頁面拆開\n\n1. The body is English but the subject is not.\n',
    'subject is not English',
  );
  rejects(
    'a body item that is not English',
    'feat(store): add a rule\n\n1. 這一條沒有放在反引號裡面。\n',
    'not English outside a backtick span',
  );
  rejects('an empty message', '', 'message is empty');

  rejects('a body line over the limit', `feat(store): add a rule\n\n1. ${'x'.repeat(90)}\n`, 'the limit is 79');

  test('commit shape: a long subject is reported once and as a subject', () => {
    const subject = `feat(store): ${'a'.repeat(80)}`;
    const result = runChecker([messageFile('long-subject.txt', `${subject}\n`)]);
    const found = complaints(result.stderr);
    assert.equal(found.length, 1, `expected one complaint, got:\n${result.stderr}`);

    assert.ok(found[0].includes(`line 1: subject is ${subject.length} characters`), found[0]);
    assert.ok(found[0].includes('the limit is 79'), found[0]);
  });

  const GENERATED = [
    "Merge branch 'main' into next/commit-shape\n",
    'Revert "feat(store): keep the level in the progress key"\n',
    'fixup! feat(store): keep the level in the progress key\n',
  ];

  GENERATED.forEach((message, index) => {
    test(`commit shape: what git writes for you is not held to the shape (${index})`, () => {
      const file = messageFile(`generated-${index}.txt`, message);
      assert.equal(runChecker([file]).status, 0, 'merge/Revert/fixup messages come from git');
      assert.equal(
        runChecker([file, '--strict']).status,
        1,
        '--strict is what says otherwise, and it has to actually check them',
      );
    });
  });

  test('commit shape: the exit code separates a bad message from bad input', () => {
    const good = messageFile('good.txt', 'chore(git): track the gitignore this repo has been missing\n');
    assert.equal(runChecker([good]).status, 0);
    assert.equal(runChecker([messageFile('bad.txt', 'feat(store): add a rule\n\n* a bullet\n')]).status, 1);

    const missing = runChecker([join(MSG_DIR, 'does-not-exist.txt')]);
    assert.equal(missing.status, 2, 'the tool failing is not the same as the message failing');
    assert.equal(runChecker([good, '--history', 'HEAD']).status, 2, 'two input sources check different things');
    assert.equal(runChecker([]).status, 2);
  });

  test('commit shape: the newest commit on this branch follows the shape', () => {
    const logged = spawnSync('git', ['-C', ROOT, 'log', '-1', '--format=%B'], { encoding: 'utf8' });
    if (logged.status !== 0 || !logged.stdout.trim()) {
      console.log('   (no git history available, skipping the newest-commit check)');
      return;
    }
    const result = runChecker([messageFile('head.txt', logged.stdout)]);
    assert.equal(result.status, 0, `the newest commit does not follow the shape:\n${result.stderr}`);
  });
}

const EOL_ACCEPTABLE = new Set(['lf', 'none', '-text', '']);

function eolReport() {
  const listed = spawnSync('git', ['-C', ROOT, 'ls-files', '--eol'], { encoding: 'utf8' });
  if (listed.status !== 0) return null;
  return listed.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [marks, path] = line.split('\t');
      const [inStore, inTree] = marks.trim().split(/\s+/);
      return { path, inStore: inStore.slice(2), inTree: inTree.slice(2) };
    });
}

if (eolReport() === null) {
  console.log('   (skipping the line-ending checks: not a git checkout, or no git on PATH)');
} else {
  test('every tracked file holds lf both in the store and on disk', () => {
    const wrong = eolReport().filter(
      (row) => !EOL_ACCEPTABLE.has(row.inStore) || !EOL_ACCEPTABLE.has(row.inTree),
    );
    const named = wrong
      .slice(0, 12)
      .map((row) => `${row.path} (store ${row.inStore}, tree ${row.inTree})`)
      .join(', ');
    assert.equal(
      wrong.length,
      0,
      `${wrong.length} tracked files carry CRLF or mixed endings: ${named}${wrong.length > 12 ? ' ...' : ''}`,
    );
  });

  test('the rule this check leans on is still declared', () => {
    const rulePath = join(ROOT, '.gitattributes');
    assert.ok(existsSync(rulePath), '.gitattributes is gone; the check above has nothing to lean on');

    const declared = readFileSync(rulePath, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));

    assert.ok(
      declared.includes('* text=auto eol=lf'),
      '.gitattributes no longer declares eol=lf for every file',
    );
    assert.equal(
      declared.filter((line) => line.includes('crlf')).length,
      0,
      '.gitattributes itself asks for crlf, breaking the rule it exists to keep',
    );
  });

  test('only the named hook carries the executable bit', () => {
    const listed = spawnSync('git', ['-C', ROOT, 'ls-files', '-s'], { encoding: 'utf8' });
    const executable = new Set(
      listed.stdout
        .split('\n')
        .filter(Boolean)
        .filter((line) => line.split(' ')[0] === '100755')
        .map((line) => line.split('\t')[1]),
    );

    assert.deepEqual(
      [...executable].sort(),
      ['scripts/githooks/commit-msg'],
      `the executable set changed and has to be a decision: ${[...executable].join(', ')}`,
    );
  });
}

for (const { name, fn } of asyncTests) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

console.log(`\n${passed} checks passed`);
if (failures.length > 0) {
  console.log(`${failures.length} failed:`);
  failures.forEach((failure) => console.log(`  x ${failure}`));
  process.exit(1);
}
console.log('all green');
