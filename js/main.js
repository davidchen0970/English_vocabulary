import { COPY } from './copy.js';
import { createReviewer, Status } from './review.js';
import { createReviewList } from './review-list.js';
import { createProgressTools } from './progress-tools.js';
import { createSidebar } from './sidebar.js';
import {
  createProgressStore,
  fetchDecks,
  parseProgressFile,
  removeLegacyRecords,
} from './store.js';
import { createUi } from './ui.js';

const ui = createUi();
const reviewList = createReviewList();
const progressTools = createProgressTools();
createSidebar();

function countCards(decks) {
  return [...decks.values()].reduce((sum, entries) => sum + entries.length, 0);
}

async function main() {
  ui.setReady(false);
  ui.setUndoReady(false);
  reviewList.setReady(false);
  progressTools.setReady(false);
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
  const cardIds = new Set(
    [...decks.values()].flatMap((entries) => entries.map((entry) => entry.id)),
  );
  const total = countCards(decks);
  ui.setLevels(reviewer.levels);
  ui.setPractised(progress.answered, total);
  const refreshPoolCount = () => reviewList.setPoolCount(reviewer.pool().length);
  refreshPoolCount();

  let lastRating = null;
  const clearUndo = () => {
    lastRating = null;
    ui.setUndoReady(false);
  };

  ui.onDraw(() => {
    const question = reviewer.next(ui.selectedLevel());
    if (!question) {
      ui.showMessage(COPY.empty, Status.NONE);
      return;
    }
    clearUndo();
    ui.render(question);
    ui.markDrawUsed();
  });

  ui.onReview(() => {
    const question = reviewer.nextReview();
    if (!question) {
      ui.showMessage(COPY.noReview, Status.NONE);
      return;
    }
    clearUndo();
    ui.render(question);
  });

  ui.onSpeak(() => {
    const word = reviewer.current?.en;
    if (!word) return;
    if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') {
      return;
    }
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = 'en-US';
    speechSynthesis.speak(utterance);
  });

  reviewList.bindOpen(() => reviewList.open(reviewer.pool()));
  reviewList.onSelect((id) => {
    const question = reviewer.pick(id);
    if (!question) return;
    clearUndo();
    ui.render(question);
  });

  progressTools.bindOpen(() => progressTools.open(progress.answered, total));
  progressTools.onExport(() => {
    const payload = { version: 1, progress: progress.snapshot() };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'english-vocabulary-progress.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    progressTools.setMessage(COPY.progress.exported(progress.answered));
  });
  progressTools.onImport(async (file) => {
    try {
      const entries = parseProgressFile(await file.text());
      const known = Object.fromEntries(
        Object.entries(entries).filter(([id]) => cardIds.has(id)),
      );
      const count = progress.replaceAll(known);
      clearUndo();
      ui.setPractised(progress.answered, total);
      if (reviewer.current) ui.paint(reviewer.currentStatus());
      refreshPoolCount();
      progressTools.setCount(progress.answered);
      progressTools.setMessage(COPY.progress.imported(count));
    } catch (error) {
      console.error('vocab: could not import progress', error);
      progressTools.setMessage(COPY.progress.importFailed);
    }
  });
  progressTools.onClear(() => {
    progress.clear();
    clearUndo();
    ui.setPractised(progress.answered, total);
    if (reviewer.current) ui.paint(reviewer.currentStatus());
    refreshPoolCount();
    progressTools.setCount(progress.answered);
    progressTools.setMessage(COPY.progress.cleared);
  });

  ui.onRate((status) => {
    if (!reviewer.current) return;
    const id = reviewer.current.id;
    const previousStored = progress.get(id);
    const previousStatus = reviewer.currentStatus();
    const applied = reviewer.rate(status);
    if (!applied) return;
    lastRating = { id, previousStored, previousStatus };
    ui.setUndoReady(true);
    ui.paint(applied);
    ui.setPractised(progress.answered, total);
    refreshPoolCount();
  });

  ui.onUndo(() => {
    if (!lastRating) return;
    const { id, previousStored, previousStatus } = lastRating;
    if (previousStored == null) progress.remove(id);
    else progress.set(id, previousStored);
    if (reviewer.current?.id === id) ui.paint(previousStatus);
    clearUndo();
    ui.setPractised(progress.answered, total);
    refreshPoolCount();
  });

  ui.setReady(true);
  reviewList.setReady(true);
  progressTools.setReady(true);
  ui.showMessage(COPY.ready(total), Status.NONE);
}

main();
