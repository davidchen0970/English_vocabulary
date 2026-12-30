import assert from 'node:assert/strict';
import { Status, RATINGS, pickRandom, createReviewer } from '../../js/review.js';
import { test } from './harness.mjs';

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
