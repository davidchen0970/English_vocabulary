import { COPY } from './copy.js';
import { requireElement } from './dom.js';

export function createProgressTools(scope = document) {
  const dialog = requireElement(scope, 'progress-dialog');
  const closeButton = requireElement(scope, 'progress-close');
  const openButton = requireElement(scope, 'progress-open');
  const exportButton = requireElement(scope, 'progress-export');
  const importButton = requireElement(scope, 'progress-import');
  const fileInput = requireElement(scope, 'progress-file');
  const clearButton = requireElement(scope, 'progress-clear');
  const countEl = requireElement(scope, 'progress-count');
  const statusEl = requireElement(scope, 'progress-status');

  let onExport = null;
  let onImport = null;
  let onClear = null;
  let armed = false;
  let total = 0;

  function resetClear() {
    armed = false;
    clearButton.textContent = COPY.progress.clear;
  }

  function setCount(count, totalCount) {
    if (totalCount !== undefined) total = totalCount;
    countEl.textContent = COPY.progress.count(count, total);
  }

  function setMessage(text) {
    statusEl.textContent = text;
  }

  function closeDialog() {
    resetClear();
    if (!dialog.open) return;
    dialog.close();
    openButton.focus();
  }

  function open(count, totalCount) {
    resetClear();
    setMessage('');
    setCount(count, totalCount);
    if (!dialog.open) dialog.showModal();
  }

  exportButton.addEventListener('click', () => onExport?.());
  importButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) onImport?.(file);
  });
  clearButton.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      clearButton.textContent = COPY.progress.clearConfirm;
      return;
    }
    resetClear();
    onClear?.();
  });
  closeButton.addEventListener('click', closeDialog);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog();
  });
  dialog.addEventListener('close', () => {
    resetClear();
    openButton.focus();
  });

  return {
    open,
    close: closeDialog,
    setReady(ready) {
      openButton.disabled = !ready;
    },
    bindOpen(handler) {
      openButton.addEventListener('click', handler);
    },
    onExport(handler) {
      onExport = handler;
    },
    onImport(handler) {
      onImport = handler;
    },
    onClear(handler) {
      onClear = handler;
    },
    setCount,
    setMessage,
  };
}
