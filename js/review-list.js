import { COPY } from './copy.js';
import { requireElement } from './dom.js';
import { RATINGS, Status } from './review.js';

const STATUS_LABELS = Object.fromEntries(RATINGS.map(({ status, label }) => [status, label]));
const STATUS_ORDER = Object.freeze({ [Status.FORGOT]: 0, [Status.MIXED]: 1 });

function levelRank(level) {
  const parsed = Number.parseInt(level, 10);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

function compareItems(a, b) {
  const byStatus = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
  if (byStatus !== 0) return byStatus;
  const byLevel = levelRank(a.entry.level) - levelRank(b.entry.level);
  if (byLevel !== 0) return byLevel;
  return a.entry.en.localeCompare(b.entry.en, 'en');
}

export function createReviewList(scope = document) {
  const dialog = requireElement(scope, 'review-dialog');
  const list = requireElement(scope, 'review-list');
  const empty = requireElement(scope, 'review-empty');
  const openButton = requireElement(scope, 'review-open');
  const closeButton = requireElement(scope, 'review-close');
  const countEl = requireElement(scope, 'review-count');
  const filter = requireElement(scope, 'review-filter');
  const levelSelect = requireElement(scope, 'review-level');

  let selectHandler = null;
  let items = [];

  function closeDialog() {
    if (!dialog.open) return;
    dialog.close();
    openButton.focus();
  }

  function makeOption(value, label) {
    const option = scope.createElement('option');
    option.value = value;
    option.textContent = label;
    return option;
  }

  function makeRow({ entry, status }) {
    const item = scope.createElement('li');
    const button = scope.createElement('button');
    button.type = 'button';
    button.className = 'review-item';

    const level = scope.createElement('span');
    level.className = 'review-item__level';
    level.textContent = entry.level;

    const word = scope.createElement('span');
    word.className = 'review-item__word';
    word.textContent = entry.en;

    const meaning = scope.createElement('span');
    meaning.className = 'review-item__zh';
    meaning.textContent = entry.zh;

    const tag = scope.createElement('span');
    tag.className = 'review-item__status';
    tag.dataset.status = status;
    tag.textContent = STATUS_LABELS[status] ?? status;

    button.append(level, word, meaning, tag);
    button.addEventListener('click', () => {
      selectHandler?.(entry.id);
      closeDialog();
    });

    item.append(button);
    return item;
  }

  function render() {
    const chosen = levelSelect.value;
    const visible = chosen ? items.filter(({ entry }) => entry.level === chosen) : items;
    list.replaceChildren(...visible.map(makeRow));
    empty.hidden = visible.length > 0;
    if (visible.length === 0) {
      empty.textContent = items.length === 0 ? COPY.review.empty : COPY.review.emptyLevel;
    }
    countEl.textContent = COPY.review.count(items.length);
  }

  function open(nextItems) {
    items = [...nextItems].sort(compareItems);
    const levels = [...new Set(items.map(({ entry }) => entry.level))].sort(
      (a, b) => levelRank(a) - levelRank(b),
    );
    levelSelect.replaceChildren(
      makeOption('', COPY.allLevels),
      ...levels.map((level) => makeOption(level, level)),
    );
    levelSelect.value = '';
    filter.hidden = items.length === 0;
    render();
    if (!dialog.open) dialog.showModal();
  }

  closeButton.addEventListener('click', closeDialog);
  levelSelect.addEventListener('change', render);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog();
  });
  dialog.addEventListener('close', () => openButton.focus());

  return {
    open,
    close: closeDialog,
    setReady(ready) {
      openButton.disabled = !ready;
    },
    setPoolCount(count) {
      openButton.textContent = COPY.review.open(count);
    },
    bindOpen(handler) {
      openButton.addEventListener('click', handler);
    },
    onSelect(handler) {
      selectHandler = handler;
    },
  };
}
