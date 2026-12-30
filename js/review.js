export const Status = Object.freeze({
  FORGOT: 'forgot',
  MIXED: 'mixed',
  KNOWN: 'known',
  NEW: 'new',
  NONE: 'none',
});

export const RATINGS = Object.freeze([
  { status: Status.FORGOT, label: '忘記了' },
  { status: Status.MIXED, label: '還可以' },
  { status: Status.KNOWN, label: '我記得!' },
]);

export function pickRandom(items, rnd = Math.random) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return items[Math.floor(rnd() * items.length)] ?? null;
}

export function createReviewer({ decks, progress = null, rnd = Math.random }) {
  const levels = [...decks.keys()].filter((level) => (decks.get(level)?.length ?? 0) > 0);
  let current = null;

  function statusOf(entry) {
    if (!entry) return Status.NONE;
    const stored = progress?.get(entry.id) ?? null;
    return stored && Object.values(Status).includes(stored) ? stored : Status.NEW;
  }

  return {

    levels: Object.freeze(levels),

    get current() {
      return current;
    },

    next() {
      const level = pickRandom(levels, rnd);
      const entry = level ? pickRandom(decks.get(level), rnd) : null;
      current = entry;
      return current ? { entry: current, status: statusOf(current) } : null;
    },

    nextReview() {
      const pool = [];
      for (const entries of decks.values()) {
        for (const entry of entries) {
          const status = progress?.get(entry.id) ?? null;
          if (status === Status.FORGOT || status === Status.MIXED) pool.push(entry);
        }
      }
      const entry = pickRandom(pool, rnd);
      current = entry;
      return current ? { entry: current, status: statusOf(current) } : null;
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
