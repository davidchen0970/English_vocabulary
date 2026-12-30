import { createReviewer, Status } from './review.js';
import { createReviewList } from './review-list.js';
import { createProgressStore, fetchDecks, removeLegacyRecords } from './store.js';
import { createUi } from './ui.js';

const COPY = Object.freeze({
  loading: (percent) => `單字表載入中… ${percent}%`,
  loadingBytes: (kb) => `單字表載入中… ${kb} KB`,
  loadFailed: '單字表載入失敗\n請重新整理頁面再試一次',
  empty: '單字表裡沒有可出的單字',
  noReview: '目前沒有需要複習的單字',
  ready: (total) => `共 ${total} 個單字，按「隨機選一個」開始`,
});

const ui = createUi();
const reviewList = createReviewList();

function countCards(decks) {
  return [...decks.values()].reduce((sum, entries) => sum + entries.length, 0);
}

async function main() {
  ui.setReady(false);
  reviewList.setReady(false);
  let shownPercent = 0;
  ui.showMessage(COPY.loading(shownPercent), Status.NONE);

  const showProgress = ({ phase, loaded, total }) => {
    if (phase === 'parse') {
      ui.showMessage(COPY.loading(100), Status.NONE);
      return;
    }
    if (!total) {
      ui.showMessage(COPY.loadingBytes(Math.max(1, Math.round(loaded / 1024))), Status.NONE);
      return;
    }
    const percent = Math.min(100, Math.round((loaded / total) * 100));
    if (percent === shownPercent) return;
    shownPercent = percent;
    ui.showMessage(COPY.loading(percent), Status.NONE);
  };

  removeLegacyRecords();
  const progress = createProgressStore();
  if (!progress.persistent) ui.notePersistenceUnavailable();

  let decks;
  try {
    decks = await fetchDecks({ onProgress: showProgress });
  } catch (error) {
    console.error('vocab: could not load the word list', error);
    ui.showMessage(COPY.loadFailed, Status.NONE);
    return;
  }

  const reviewer = createReviewer({ decks, progress });
  const total = countCards(decks);
  ui.setPractised(progress.answered, total);

  ui.onDraw(() => {
    const question = reviewer.next();
    if (!question) {
      ui.showMessage(COPY.empty, Status.NONE);
      return;
    }
    ui.render(question);
    ui.markDrawUsed();
  });

  ui.onReview(() => {
    const question = reviewer.nextReview();
    if (question) ui.render(question);
    else ui.showMessage(COPY.noReview, Status.NONE);
  });

  reviewList.bindOpen(() => reviewList.open(reviewer.pool()));
  reviewList.onSelect((id) => {
    const question = reviewer.pick(id);
    if (question) ui.render(question);
  });

  ui.onRate((status) => {
    const applied = reviewer.rate(status);
    if (applied) {
      ui.paint(applied);
      ui.setPractised(progress.answered, total);
    }
  });

  ui.setReady(true);
  reviewList.setReady(true);
  ui.showMessage(COPY.ready(total), Status.NONE);
}

main();
