import { COPY } from './copy.js';
import { requireElement } from './dom.js';
import { Status } from './review.js';

const RATING_KEYS = Object.freeze({
  '1': Status.FORGOT,
  '2': Status.MIXED,
  '3': Status.KNOWN,
});

const ELEMENT_IDS = {
  card: 'card',
  word: 'word',
  translation: 'translation',
  draw: 'draw',
  speak: 'speak',
  review: 'review',
  level: 'level',
  meta: 'meta',
  undo: 'undo',
  levelPicker: 'level-picker',
};

export function createUi(scope = document) {
  const card = requireElement(scope, ELEMENT_IDS.card);
  const word = requireElement(scope, ELEMENT_IDS.word);
  const translation = requireElement(scope, ELEMENT_IDS.translation);
  const draw = requireElement(scope, ELEMENT_IDS.draw);
  const speak = requireElement(scope, ELEMENT_IDS.speak);
  const review = requireElement(scope, ELEMENT_IDS.review);
  const level = requireElement(scope, ELEMENT_IDS.level);
  const meta = requireElement(scope, ELEMENT_IDS.meta);
  const undo = requireElement(scope, ELEMENT_IDS.undo);
  const levelPicker = requireElement(scope, ELEMENT_IDS.levelPicker);
  const ratingButtons = [...scope.querySelectorAll('[data-status]')];
  let rateHandler = null;

  function makeOption(value, label) {
    const option = scope.createElement('option');
    option.value = value;
    option.textContent = label;
    return option;
  }

  function setStatus(status) {
    const known = Object.values(Status);
    card.dataset.status = known.includes(status) ? status : Status.NONE;
  }

  function setRevealed(visible) {
    card.dataset.revealed = String(visible);
    card.setAttribute('aria-expanded', String(visible));
  }

  function toggleRevealed() {
    setRevealed(card.dataset.revealed !== 'true');
  }

  card.addEventListener('click', toggleRevealed);
  card.addEventListener('keydown', (event) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      toggleRevealed();
    }
  });
  scope.addEventListener('keydown', (event) => {
    if (!rateHandler || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const status = RATING_KEYS[event.key];
    if (!status) return;
    if (event.target?.closest?.('input, select, textarea')) return;
    if (scope.querySelector?.('dialog[open]')) return;
    rateHandler(status);
  });

  return {

    render({ entry, status }) {
      word.textContent = entry.en;
      translation.textContent = entry.zh;
      level.textContent = entry.level;
      speak.disabled = false;
      setStatus(status);
      setRevealed(false);
    },

    paint(status) {
      setStatus(status);
    },

    showMessage(text, status = Status.NONE) {
      word.textContent = text;
      translation.textContent = '';
      level.textContent = '';
      speak.disabled = true;
      setStatus(status);
      setRevealed(false);
    },

    setPractised(count, total) {
      meta.textContent = COPY.practised(count, total);
    },

    setUndoReady(ready) {
      undo.disabled = !ready;
    },

    onUndo(handler) {
      undo.addEventListener('click', handler);
    },

    setLevels(levels) {
      levelPicker.replaceChildren(
        makeOption('', COPY.allLevels),
        ...levels.map((level) => makeOption(level, level)),
      );
      levelPicker.value = '';
    },

    selectedLevel() {
      return levelPicker.value || null;
    },

    onLevelChange(handler) {
      levelPicker.addEventListener('change', () => handler(levelPicker.value || null));
    },

    setReady(ready) {
      draw.disabled = !ready;
      review.disabled = !ready;
      levelPicker.disabled = !ready;
    },

    markDrawUsed() {
      draw.textContent = COPY.drawNext;
    },

    onDraw(handler) {
      draw.addEventListener('click', handler);
    },

    onSpeak(handler) {
      speak.addEventListener('click', handler);
    },

    onReview(handler) {
      review.addEventListener('click', handler);
    },

    onRate(handler) {
      rateHandler = handler;
      ratingButtons.forEach((button) => {
        button.addEventListener('click', () => handler(button.dataset.status));
      });
    },

    notePersistenceUnavailable() {
      draw.title = COPY.persistenceUnavailable;
    },
  };
}
