import { createReviewer, Status } from './review.js';
import { createProgressStore, fetchDecks, removeLegacyRecords } from './store.js';
import { createUi } from './ui.js';

const COPY = Object.freeze({
  loading: '單字表載入中…',
  loadFailed: '單字表載入失敗\n請重新整理頁面再試一次',
  empty: '單字表裡沒有可出的單字',
  ready: (total) => `共 ${total} 個單字，按「隨機選一個」開始`,
});

const ui = createUi();

function countCards(decks) {
  return [...decks.values()].reduce((sum, entries) => sum + entries.length, 0);
}

async function main() {
  ui.setReady(false);
  ui.showMessage(COPY.loading, Status.NONE);

  removeLegacyRecords();
  const progress = createProgressStore();
  if (!progress.persistent) ui.notePersistenceUnavailable();

  let decks;
  try {
    decks = await fetchDecks();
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
    if (question) ui.render(question);
    else ui.showMessage(COPY.empty, Status.NONE);
  });

  ui.onRate((status) => {
    const applied = reviewer.rate(status);
    if (applied) {
      ui.paint(applied);
      ui.setPractised(progress.answered, total);
    }
  });

  ui.setReady(true);
  ui.showMessage(COPY.ready(total), Status.NONE);
}

main();
