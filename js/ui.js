import { Status } from './review.js';

const ELEMENT_IDS = {
  card: 'card',
  word: 'word',
  translation: 'translation',
  draw: 'draw',
  review: 'review',
  level: 'level',
  meta: 'meta',
};

export function createUi(scope = document) {
  const card = scope.getElementById(ELEMENT_IDS.card);
  const word = scope.getElementById(ELEMENT_IDS.word);
  const translation = scope.getElementById(ELEMENT_IDS.translation);
  const draw = scope.getElementById(ELEMENT_IDS.draw);
  const review = scope.getElementById(ELEMENT_IDS.review);
  const level = scope.getElementById(ELEMENT_IDS.level);
  const meta = scope.getElementById(ELEMENT_IDS.meta);
  const ratingButtons = [...scope.querySelectorAll('[data-status]')];

  if (!card || !word || !translation || !draw || !review || !level || !meta) {
    throw new Error('the page is missing required elements, cannot initialise');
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

  return {

    render({ entry, status }) {
      word.textContent = entry.en;
      translation.textContent = entry.zh;
      level.textContent = entry.level;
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
      setStatus(status);
      setRevealed(false);
    },

    setPractised(count, total) {
      meta.textContent = `已練習 ${count} / ${total}`;
    },

    setReady(ready) {
      draw.disabled = !ready;
      review.disabled = !ready;
    },

    markDrawUsed() {
      draw.textContent = '下一個';
    },

    onDraw(handler) {
      draw.addEventListener('click', handler);
    },

    onReview(handler) {
      review.addEventListener('click', handler);
    },

    onRate(handler) {
      ratingButtons.forEach((button) => {
        button.addEventListener('click', () => handler(button.dataset.status));
      });
    },

    notePersistenceUnavailable() {
      draw.title = '這個瀏覽器無法保存作答進度，重新整理後會遺失';
    },
  };
}
