import { requireElement } from './dom.js';
import { RATINGS } from './review.js';

const STATUS_LABELS = Object.fromEntries(RATINGS.map(({ status, label }) => [status, label]));

export function createReviewList(scope = document) {
  const dialog = requireElement(scope, 'review-dialog');
  const list = requireElement(scope, 'review-list');
  const empty = requireElement(scope, 'review-empty');
  const openButton = requireElement(scope, 'review-open');
  const closeButton = requireElement(scope, 'review-close');

  let selectHandler = null;

  function closeDialog() {
    if (dialog.open) dialog.close();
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

  function open(items) {
    list.replaceChildren(...items.map(makeRow));
    empty.hidden = items.length > 0;
    if (!dialog.open) dialog.showModal();
  }

  closeButton.addEventListener('click', closeDialog);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog();
  });

  return {
    open,
    close: closeDialog,
    setReady(ready) {
      openButton.disabled = !ready;
    },
    setPoolCount(count) {
      openButton.textContent = count > 0 ? `複習清單 (${count})` : '複習清單';
    },
    bindOpen(handler) {
      openButton.addEventListener('click', handler);
    },
    onSelect(handler) {
      selectHandler = handler;
    },
  };
}
