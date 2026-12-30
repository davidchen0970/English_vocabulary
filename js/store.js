import { Status } from './review.js';

export const DATA_URL = './senior_7000.xls';

export const LEGACY_KEYS = Object.freeze(['1級', '2級', '3級', '4級', '5級', '6級']);

const PROGRESS_KEY = 'eng-vocab.progress.v1';
const FLUSH_DELAY_MS = 400;

export function parseCell(raw) {
  if (typeof raw !== 'string') return null;
  const at = raw.indexOf('@');
  if (at < 0) return null;
  const en = raw.slice(0, at).trim();
  const zh = raw.slice(at + 1).trim();
  return en ? { en, zh } : null;
}

export function makeEntryId(level, { en, zh }) {
  return `${level}|${en}|${zh}`;
}

export function parseWorkbook(workbook, { XLSX } = {}, onSkip = null) {
  const decks = new Map();

  for (const level of workbook.SheetNames ?? []) {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[level], { header: 1 });
    const entries = [];
    const ids = new Set();

    rows.forEach((row, index) => {
      const info = { sheet: level, row: index + 1, raw: row?.[0] };
      const parsed = parseCell(row?.[0]);
      if (!parsed) {
        onSkip?.({ ...info, reason: 'malformed' });
        return;
      }
      const id = makeEntryId(level, parsed);
      if (ids.has(id)) {

        onSkip?.({ ...info, reason: 'duplicate' });
        return;
      }
      ids.add(id);
      entries.push({ id, level, ...parsed });
    });

    decks.set(level, entries);
  }

  return decks;
}

export async function fetchDecks({ url = DATA_URL, fetchImpl = globalThis.fetch, XLSX = globalThis.XLSX, onProgress = null } = {}) {
  if (!fetchImpl) throw new Error('this browser has no fetch');
  if (!XLSX) throw new Error('loading the word list needs the XLSX library (check the CDN script tag in index.html)');

  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`reading ${url} failed: HTTP ${response.status}`);

  const length = Number(response.headers?.get?.('content-length'));
  const bytesTotal = Number.isFinite(length) && length > 0 ? length : null;

  let payload;
  if (typeof response.body?.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.({ phase: 'download', loaded, total: bytesTotal });
    }
    const bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    payload = bytes.buffer;
  } else {
    payload = await response.arrayBuffer();
    onProgress?.({ phase: 'download', loaded: payload.byteLength, total: bytesTotal ?? payload.byteLength });
  }

  onProgress?.({ phase: 'parse', loaded: payload.byteLength, total: bytesTotal ?? payload.byteLength });
  await new Promise((resolve) => setTimeout(resolve, 0));

  const workbook = XLSX.read(payload, { type: 'array' });
  const skipped = { malformed: 0, duplicate: 0 };
  const decks = parseWorkbook(workbook, { XLSX }, (info) => {
    skipped[info.reason] += 1;
  });

  const total = [...decks.values()].reduce((sum, entries) => sum + entries.length, 0);
  if (total === 0) throw new Error(`no readable vocabulary rows in ${url}`);
  if (skipped.malformed > 0) console.warn(`word list: skipped ${skipped.malformed} malformed rows`);
  if (skipped.duplicate > 0) console.warn(`word list: merged ${skipped.duplicate} identical rows`);

  return decks;
}

export function createProgressStore(storage = globalThis.localStorage) {
  const records = new Map();
  let persistent = false;
  let raw = null;
  let revision = 0;

  try {
    raw = storage?.getItem(PROGRESS_KEY) ?? null;
    persistent = Boolean(storage);
  } catch (error) {
    persistent = false;
    console.warn('localStorage is unavailable; progress will not survive a reload', error);
  }

  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const [id, status] of Object.entries(parsed)) {
          if (Object.values(Status).includes(status)) records.set(id, status);
        }
      }
    } catch (error) {

      console.warn('saved progress was unreadable and starts over', error);
    }
  }

  let timer = null;
  function scheduleFlush() {
    if (!persistent) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        storage.setItem(PROGRESS_KEY, JSON.stringify(Object.fromEntries(records)));
      } catch (error) {
        persistent = false;
        console.warn('could not write progress; later answers stay in memory only', error);
      }
    }, FLUSH_DELAY_MS);
  }

  return {

    get(id) {
      return records.get(id) ?? null;
    },

    set(id, status) {
      records.set(id, status);
      revision += 1;
      scheduleFlush();
      return status;
    },

    remove(id) {
      if (!records.delete(id)) return false;
      revision += 1;
      scheduleFlush();
      return true;
    },

    get persistent() {
      return persistent;
    },

    get answered() {
      return records.size;
    },

    get revision() {
      return revision;
    },

    snapshot() {
      return Object.fromEntries(records);
    },

    replaceAll(source) {
      records.clear();
      for (const [id, status] of Object.entries(source ?? {})) {
        if (Object.values(Status).includes(status)) records.set(id, status);
      }
      revision += 1;
      scheduleFlush();
      return records.size;
    },

    clear() {
      records.clear();
      revision += 1;
      scheduleFlush();
      return records.size;
    },
  };
}

export function parseProgressFile(text) {
  const parsed = JSON.parse(text);
  const source =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'progress' in parsed
      ? parsed.progress
      : parsed;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('progress file does not hold an object of records');
  }
  const allowed = Object.values(Status);
  const entries = {};
  for (const [id, status] of Object.entries(source)) {
    if (allowed.includes(status)) entries[id] = status;
  }
  return entries;
}

export function removeLegacyRecords(storage = globalThis.localStorage) {
  try {
    LEGACY_KEYS.forEach((key) => storage?.removeItem(key));
  } catch (error) {
    console.warn('could not clear records left by the old version', error);
  }
}
