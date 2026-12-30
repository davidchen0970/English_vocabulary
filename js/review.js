import { COPY } from './copy.js';

export const Status = Object.freeze({
  FORGOT: 'forgot',
  MIXED: 'mixed',
  KNOWN: 'known',
  NEW: 'new',
  NONE: 'none',
});

export const RATINGS = Object.freeze([
  { status: Status.FORGOT, label: COPY.ratings.forgot },
  { status: Status.MIXED, label: COPY.ratings.mixed },
  { status: Status.KNOWN, label: COPY.ratings.known },
]);

export function pickRandom(items, rnd = Math.random) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return items[Math.floor(rnd() * items.length)] ?? null;
}

export function createReviewer({ decks, progress = null, rnd = Math.random }) {
  const levels = [...decks.keys()].filter((level) => (decks.get(level)?.length ?? 0) > 0);
  const byId = new Map();
  for (const entries of decks.values()) {
    for (const entry of entries) byId.set(entry.id, entry);
  }
  let current = null;
  let cachedPool = null;
  let cachedRevision = null;

  function statusOf(entry) {
    if (!entry) return Status.NONE;
    const stored = progress?.get(entry.id) ?? null;
    return stored && Object.values(Status).includes(stored) ? stored : Status.NEW;
  }

  function reviewPool() {
    const revision = progress?.revision;
    if (typeof revision === 'number' && cachedPool !== null && cachedRevision === revision) {
      return cachedPool;
    }
    const items = [];
    for (const entries of decks.values()) {
      for (const entry of entries) {
        const status = statusOf(entry);
        if (status === Status.FORGOT || status === Status.MIXED) items.push({ entry, status });
      }
    }
    if (typeof revision === 'number') {
      cachedPool = items;
      cachedRevision = revision;
    }
    return items;
  }

  function asQuestion(entry) {
    current = entry ?? null;
    return current ? { entry: current, status: statusOf(current) } : null;
  }

  return {

    levels: Object.freeze(levels),

    get current() {
      return current;
    },

    next(level = null) {
      const chosen = level ? decks.get(level) : null;
      if (chosen && chosen.length > 0) return asQuestion(pickRandom(chosen, rnd));
      const pickedLevel = pickRandom(levels, rnd);
      const entry = pickedLevel ? pickRandom(decks.get(pickedLevel), rnd) : null;
      return asQuestion(entry);
    },

    pool() {
      return reviewPool();
    },

    nextReview() {
      const items = reviewPool();
      const forgotten = items.filter(({ status }) => status === Status.FORGOT);
      const picked = pickRandom(forgotten.length > 0 ? forgotten : items, rnd);
      return asQuestion(picked ? picked.entry : null);
    },

    pick(id) {
      return asQuestion(byId.get(id) ?? null);
    },

    rate(status) {
      if (!current) return null;
      if (!RATINGS.some((rating) => rating.status === status)) return null;
      progress?.set?.(current.id, status);
      return status;
    },

    currentStatus() {
      return statusOf(current);
    },
  };
}
