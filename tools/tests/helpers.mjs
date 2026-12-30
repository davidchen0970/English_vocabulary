export function fakeXlsx(rowsBySheet) {
  return {
    XLSX: {
      utils: {
        sheet_to_json: (sheet) => sheet.rows,
      },
    },
    workbook: {
      SheetNames: Object.keys(rowsBySheet),
      Sheets: rowsBySheet,
    },
  };
}

export function withQuietWarnings(fn) {
  const original = console.warn;
  const seen = [];
  console.warn = (...args) => seen.push(args.map(String).join(' '));
  try {
    const result = fn();
    if (result instanceof Promise) throw new Error('withQuietWarnings only wraps synchronous code');
    return { result, warnings: seen };
  } finally {
    console.warn = original;
  }
}

export class FakeStorage {
  constructor({ throwOnRead = false, throwOnWrite = false } = {}) {
    this.map = new Map();
    this.throwOnRead = throwOnRead;
    this.throwOnWrite = throwOnWrite;
  }

  getItem(key) {
    if (this.throwOnRead) throw new Error('SecurityError');
    return this.map.has(key) ? this.map.get(key) : null;
  }

  setItem(key, value) {
    if (this.throwOnWrite) throw new Error('QuotaExceededError');
    this.map.set(key, String(value));
  }

  removeItem(key) {
    this.map.delete(key);
  }
}

export function fakeElement(id) {
  return {
    id,
    dataset: {},
    attributes: {},
    inert: false,
    textContent: '',
    title: '',
    disabled: false,
    hidden: false,
    open: false,
    children: [],
    _listeners: {},
    addEventListener(type, handler) {
      (this._listeners[type] ??= []).push(handler);
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this.children = [...nodes];
    },
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
    focus() {
      this.focused = true;
    },
    click() {
      (this._listeners.click ?? []).forEach((handler) => handler({ target: this }));
    },
    press(key) {
      const event = {
        key,
        target: this,
        prevented: false,
        preventDefault() {
          this.prevented = true;
        },
      };
      (this._listeners.keydown ?? []).forEach((handler) => handler(event));
      return event;
    },
  };
}

export function makeFakeDom() {
  const els = {
    card: fakeElement('card'),
    word: fakeElement('word'),
    translation: fakeElement('translation'),
    draw: fakeElement('draw'),
    speak: fakeElement('speak'),
    review: fakeElement('review'),
    level: fakeElement('level'),
    meta: fakeElement('meta'),
    undo: fakeElement('undo'),
    sidebar: fakeElement('sidebar'),
    'sidebar-toggle': fakeElement('sidebar-toggle'),
    'sidebar-backdrop': fakeElement('sidebar-backdrop'),
    'level-picker': fakeElement('level-picker'),
    'review-open': fakeElement('review-open'),
    'review-dialog': fakeElement('review-dialog'),
    'review-count': fakeElement('review-count'),
    'review-filter': fakeElement('review-filter'),
    'review-level': fakeElement('review-level'),
    'review-list': fakeElement('review-list'),
    'review-empty': fakeElement('review-empty'),
    'review-close': fakeElement('review-close'),
    'progress-open': fakeElement('progress-open'),
    'progress-dialog': fakeElement('progress-dialog'),
    'progress-close': fakeElement('progress-close'),
    'progress-export': fakeElement('progress-export'),
    'progress-import': fakeElement('progress-import'),
    'progress-file': fakeElement('progress-file'),
    'progress-clear': fakeElement('progress-clear'),
    'progress-count': fakeElement('progress-count'),
    'progress-status': fakeElement('progress-status'),
  };
  const ratings = ['forgot', 'mixed', 'known'].map((status) => {
    const element = fakeElement(`rate-${status}`);
    element.dataset.status = status;
    return element;
  });
  const listeners = {};
  return {
    els,
    ratings,
    getElementById: (id) => els[id] ?? null,
    createElement: (tag) => fakeElement(tag),
    querySelectorAll: (selector) => (selector === '[data-status]' ? ratings : []),
    querySelector: () => null,
    addEventListener(type, handler) {
      (listeners[type] ??= []).push(handler);
    },
    pressKey(key, extra = {}) {
      const event = {
        key,
        target: null,
        defaultPrevented: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...extra,
      };
      (listeners.keydown ?? []).forEach((handler) => handler(event));
      return event;
    },
  };
}
