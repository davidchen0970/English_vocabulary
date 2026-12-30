import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Status, RATINGS, createReviewer } from '../../js/review.js';
import { parseWorkbook, createProgressStore } from '../../js/store.js';
import { FakeStorage } from './helpers.mjs';
import { test, asyncTest, ROOT, read } from './harness.mjs';

const html = read('index.html');
const css = read('style.css');
const jsSources = [
  'js/copy.js',
  'js/dom.js',
  'js/review.js',
  'js/review-list.js',
  'js/progress-tools.js',
  'js/sidebar.js',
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
