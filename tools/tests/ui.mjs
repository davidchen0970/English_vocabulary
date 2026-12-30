import assert from 'node:assert/strict';
import { Status } from '../../js/review.js';
import { createReviewList } from '../../js/review-list.js';
import { createProgressTools } from '../../js/progress-tools.js';
import { createSidebar } from '../../js/sidebar.js';
import { createUi } from '../../js/ui.js';
import { makeFakeDom } from './helpers.mjs';
import { test } from './harness.mjs';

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


test('the sidebar starts closed and opens from the hamburger button', () => {
  const dom = makeFakeDom();
  const sidebar = createSidebar(dom);
  const panel = dom.els.sidebar;
  const toggle = dom.els['sidebar-toggle'];
  const backdrop = dom.els['sidebar-backdrop'];

  assert.equal(sidebar.isOpen, false);
  assert.equal(panel.dataset.open, 'false');
  assert.equal(panel.inert, true);
  assert.equal(panel.getAttribute('aria-hidden'), 'true');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(toggle.getAttribute('aria-label'), '開啟選單');

  toggle.click();
  assert.equal(sidebar.isOpen, true);
  assert.equal(panel.dataset.open, 'true');
  assert.equal(panel.inert, false);
  assert.equal(panel.getAttribute('aria-hidden'), 'false');
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(toggle.getAttribute('aria-label'), '關閉選單');
  assert.equal(panel.focused, true);

  backdrop.click();
  assert.equal(sidebar.isOpen, false);
  assert.equal(panel.dataset.open, 'false');
  assert.equal(toggle.focused, true);

  toggle.click();
  const escape = dom.pressKey('Escape');
  assert.equal(escape.prevented ?? escape.defaultPrevented, true);
  assert.equal(sidebar.isOpen, false);
  assert.equal(toggle.focused, true);
});

test('Escape leaves an open dialog open while closing the sidebar', () => {
  const dom = makeFakeDom();
  const sidebar = createSidebar(dom);
  dom.els['sidebar-toggle'].click();
  dom.querySelector = (selector) => (selector === 'dialog[open]' ? {} : null);
  dom.pressKey('Escape');

  assert.equal(sidebar.isOpen, true);
  dom.querySelector = () => null;
  dom.pressKey('Escape');
  assert.equal(sidebar.isOpen, false);
});

test('a page missing a required element fails loudly instead of silently', () => {
  const dom = makeFakeDom();
  dom.getElementById = (id) => (id === 'word' ? null : dom.els[id] ?? null);
  assert.throws(() => createUi(dom), /missing #word/);
});
