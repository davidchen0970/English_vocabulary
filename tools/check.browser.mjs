import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

function dirnameOf(url) {
  return fileURLToPath(new URL('..', url));
}

const ROOT = resolve(dirnameOf(import.meta.url));
const OUT_DIR = process.argv[2] ?? process.env.SHOTS_DIR ?? join(tmpdir(), 'english-vocabulary-shots');

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
    console.log(`  FAIL ${name}\n       ${error.message}`);
  }
}

async function loadPuppeteer() {
  const attempts = ['puppeteer-core'];
  for (const dir of (process.env.NODE_PATH ?? '').split(':').filter(Boolean)) {
    const pkgDir = join(dir, 'puppeteer-core');
    try {
      const pkg = JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8'));
      const entry = pkg.exports?.['.']?.import ?? pkg.module ?? pkg.main;
      if (entry) attempts.push(pathToFileURL(resolve(pkgDir, entry)).href);
    } catch {

    }
  }

  for (const specifier of attempts) {
    try {
      const module = await import(specifier);
      const api = module.launch ? module : module.default;
      if (api?.launch) return api;
    } catch {

    }
  }
  return null;
}

const puppeteer = await loadPuppeteer();
if (!puppeteer) {
  console.log('skipping browser verification: puppeteer-core not found');
  console.log('  run npm install, or set NODE_PATH to a node_modules dir, then npm run check:browser');
  process.exit(0);
}

const CHROME =
  process.env.CHROME_PATH ??
  ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(Boolean);

if (!CHROME) {
  console.log('skipping browser verification: no Chrome found (set CHROME_PATH to one)');
  process.exit(0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.xls': 'application/vnd.ms-excel',
};

const server = createServer(async (request, response) => {
  const path = request.url.split('?')[0];
  const file = path === '/' ? '/index.html' : decodeURIComponent(path);
  try {
    const body = await readFile(join(ROOT, file.replace(/^\/+/, '')));
    response.writeHead(200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Content-Length': body.length,
    });
    response.end(body);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain' });
    response.end('not found');
  }
});

await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const BASE = `http://127.0.0.1:${server.address().port}`;

await mkdir(OUT_DIR, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});

const EXPECTED_BG = {};

const page = await browser.newPage();
await page.setViewport({ width: 900, height: 700 });
await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);

const consoleErrors = [];
const pageErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => pageErrors.push(String(error)));

const state = () =>
  page.evaluate(() => ({
    status: document.getElementById('card')?.dataset.status ?? null,
    word: document.getElementById('word')?.textContent ?? null,
    translation: document.getElementById('translation')?.textContent ?? null,
    wordColor: getComputedStyle(document.querySelector('.card__word')).backgroundColor,
    drawDisabled: document.getElementById('draw')?.disabled ?? null,
    drawLabel: document.getElementById('draw')?.textContent ?? null,
    reviewDisabled: document.getElementById('review')?.disabled ?? null,
    revealed: document.getElementById('card')?.dataset.revealed ?? null,
    expanded: document.getElementById('card')?.getAttribute('aria-expanded') ?? null,
    translationVisible: getComputedStyle(document.getElementById('translation')).visibility,
    level: document.getElementById('level')?.textContent ?? null,
    meta: document.getElementById('meta')?.textContent ?? null,
    progress: (() => {
      try {
        return JSON.parse(localStorage.getItem('eng-vocab.progress.v1') ?? '{}');
      } catch {
        return {};
      }
    })(),
    hasXlsx: typeof globalThis.XLSX === 'object',
  }));

const shot = (name) => page.screenshot({ path: join(OUT_DIR, `${name}.png`) });

const sidebarOpen = () =>
  page.evaluate(() => document.getElementById('sidebar')?.dataset.open === 'true');

const openSidebar = async () => {
  if (!(await sidebarOpen())) await page.click('#sidebar-toggle');
};

const closeSidebar = async () => {
  if (await sidebarOpen()) await page.click('#sidebar-toggle');
};

const cssColor = (variable) =>
  page.evaluate((name) => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (!raw) return null;
    const probe = document.createElement('span');
    document.body.append(probe);
    probe.style.color = raw;
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, variable);

const channels = (value) => value.match(/\d+/g).slice(0, 3).map(Number);
const linear = (value) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (rgb) => {
  const [r, g, b] = rgb.map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrastRatio = (foreground, background) => {
  const [light, dark] = [luminance(channels(foreground)), luminance(channels(background))].sort(
    (a, b) => b - a,
  );
  return (light + 0.05) / (dark + 0.05);
};
const isLargeText = (size, weight) => {
  const px = parseFloat(size);
  return px >= 24 || (px >= 18.66 && Number(weight) >= 700);
};

const measureContrast = async (label) => {
  const problems = [];
  const pairs = await page.evaluate(() => {
    const effectiveBackground = (element) => {
      let node = element;
      while (node) {
        const value = getComputedStyle(node).backgroundColor;
        const parts = value.match(/[\d.]+/g)?.map(Number) ?? [];
        if (parts.length < 4 || parts[3] > 0) return value;
        node = node.parentElement;
      }
      return getComputedStyle(document.documentElement).backgroundColor;
    };
    const visible = (element) =>
      element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
    const snapshot = (element) => {
      const style = getComputedStyle(element);
      return {
        name: element.id ? `#${element.id}` : element.className || element.tagName,
        color: style.color,
        background: effectiveBackground(element),
        size: style.fontSize,
        weight: style.fontWeight,
      };
    };
    const selectors = [
      '.btn:not(:disabled)',
      '.ghost-btn:not(:disabled)',
      '.select-control:not(:disabled)',
      '.sidebar-toggle',
      '.sidebar h1',
      '.card__word',
      '.card__translation',
      '.card__level',
      '.meta',
      '.level-picker',
      '#review-title',
      '#review-count',
      '.review-filter label',
      '.review-item',
      '.review-item__status',
      '.review-dialog__empty',
      '#progress-title',
      '.progress-count',
      '.progress-status',
    ];
    const elements = selectors.flatMap((selector) => [...document.querySelectorAll(selector)]);
    return [...new Set(elements)].filter(visible).map(snapshot);
  });
  for (const p of pairs) {
    const ratio = contrastRatio(p.color, p.background);
    const minimum = isLargeText(p.size, p.weight) ? 3 : 4.5;
    if (ratio < minimum) {
      problems.push(`${label} ${p.name}: ${ratio.toFixed(2)} < ${minimum} (${p.color} on ${p.background})`);
    }
  }
  return problems;
};

const REGION = /cjk(kr|cn|sc|tc|hk|jp)/i;
const TRADITIONAL_REGIONS = new Set(['tc', 'hk']);
const FOREIGN_REGIONS = new Set(['jp', 'kr', 'sc', 'cn']);
const regionOf = (name) => (REGION.exec(name)?.[1] ?? '').toLowerCase();
const isTraditional = (name) => {
  const lower = name.toLowerCase();
  return (
    TRADITIONAL_REGIONS.has(regionOf(name)) ||
    lower.startsWith('notosanstc') ||
    lower.startsWith('notoseriftc') ||
    lower.startsWith('songti')
  );
};
const isForeign = (name) => FOREIGN_REGIONS.has(regionOf(name));

const cdp = await page.createCDPSession();
await cdp.send('DOM.enable');
await cdp.send('CSS.enable');

async function drawnFaces(selector) {
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  assert.ok(nodeId, `no element matches ${selector}`);
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  return fonts.map((font) => font.postScriptName);
}

await page.evaluateOnNewDocument(() => {
  window.__probe = { drawDisabled: null, message: null };
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('draw');
    window.__probe.drawDisabled = button ? button.disabled : null;
    window.__probe.message = document.getElementById('word')?.textContent ?? null;
  });
});

console.log(`\nbrowser verification (${CHROME})`);

let dataReady = false;
await check('the page loads without a console error', async () => {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  assert.equal(pageErrors.length, 0, `uncaught exception: ${pageErrors.join(' | ')}`);
});

await check('XLSX arrived from the CDN', async () => {
  const { hasXlsx } = await state();
  dataReady = hasXlsx;
  assert.ok(hasXlsx, 'nothing below means anything without the workbook; check the network');
});

if (!dataReady) {
  await browser.close();
  server.close();
  console.log('\ncould not load the word list (CDN unreachable?), stopping browser verification');
  process.exit(1);
}

await check('the expected colours are read from the stylesheet variables', async () => {
  for (const [status, variable] of [
    ['new', '--color-unseen'],
    ['forgot', '--color-forgot'],
    ['mixed', '--color-mixed'],
    ['known', '--color-known'],
  ]) {
    const value = await cssColor(variable);
    assert.match(value ?? '', /^rgb\(/, `${variable} did not resolve to a colour`);
    EXPECTED_BG[status] = value;
  }
});

await check('the layout holds from 320px to 1440px wide', async () => {
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [768, 1024],
    [1440, 900],
  ]) {
    await page.setViewport({ width, height });
    const layout = await page.evaluate(() => {
      const box = (element) => element.getBoundingClientRect();
      const buttons = [...document.querySelectorAll('.btn, .ghost-btn, .select-control, .sidebar-toggle')]
        .filter(
          (element) =>
            element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
        )
        .map(box)
        .filter((b) => b.width > 0 && b.height > 0);
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        cardBottom: box(document.querySelector('.card')).bottom,
        buttonsTop: box(document.querySelector('.buttons')).top,
        short: buttons.filter((b) => b.height < 44).length,
        offscreen: buttons.filter((b) => b.right > window.innerWidth || b.left < 0).length,
      };
    });
    assert.ok(layout.overflow <= 0, `${width}x${height}: page overflows by ${layout.overflow}px`);
    assert.equal(layout.short, 0, `${width}x${height}: ${layout.short} buttons under 44px`);
    assert.ok(
      layout.cardBottom <= layout.buttonsTop,
      `${width}x${height}: card bottom ${layout.cardBottom} meets buttons ${layout.buttonsTop}`,
    );
    assert.equal(layout.offscreen, 0, `${width}x${height}: ${layout.offscreen} buttons outside the viewport`);
    await page.screenshot({ path: join(OUT_DIR, `layout-${width}x${height}.png`) });
  }
  await page.setViewport({ width: 900, height: 700 });
});

await check('reduced motion turns transitions off', async () => {
  const durations = await page.evaluate(() =>
    [...document.querySelectorAll('.btn, .card__word')].map(
      (el) => getComputedStyle(el).transitionDuration,
    ),
  );
  assert.ok(durations.length > 0);
  assert.ok(durations.every((value) => value === '0s'), `still transitioning: ${durations.join(', ')}`);
});

await check('the draw button is disabled until data is ready (old timing bug)', async () => {
  const probe = await page.evaluate(() => window.__probe);
  assert.equal(
    probe.drawDisabled,
    true,
    `the button should be disabled at DOMContentLoaded, was ${probe.drawDisabled}`,
  );

  assert.match(probe.message ?? '', /載入中… 0%/, `expected the loading notice at 0%, saw: ${probe.message}`);
});

await check('the button unlocks once loaded and reports the card count', async () => {
  await page.waitForFunction(() => document.getElementById('draw')?.disabled === false, {
    timeout: 30000,
  });
  const ready = await state();
  assert.match(ready.word ?? '', /8798/, `expected the parsed card count, saw: ${ready.word}`);
  assert.match(ready.meta ?? '', /已練習 0 \/ 8798/, `progress line wrong: ${ready.meta}`);
  assert.equal(ready.level, '', 'no level badge while showing a message');
  assert.equal(ready.reviewDisabled, false, 'review unlocks with draw');
  assert.equal(ready.drawLabel, '隨機選一個');
  await shot('01-ready');
});

await check('long messages fit the card on narrow phones', async () => {
  for (const [width, height] of [
    [320, 568],
    [390, 844],
  ]) {
    await page.setViewport({ width, height });
    const fit = await page.evaluate(() => {
      const word = document.getElementById('word');
      const card = document.getElementById('card');
      const wordBox = word.getBoundingClientRect();
      const cardBox = card.getBoundingClientRect();
      return {
        text: word.textContent,
        scrollHeight: word.scrollHeight,
        clientHeight: word.clientHeight,
        scrollWidth: word.scrollWidth,
        clientWidth: word.clientWidth,
        top: wordBox.top,
        bottom: wordBox.bottom,
        cardTop: cardBox.top,
        cardBottom: cardBox.bottom,
      };
    });
    assert.match(fit.text ?? '', /8798/, 'this check expects the ready message to be on screen');
    assert.ok(
      fit.scrollHeight <= fit.clientHeight + 1,
      `${width}px: message overflows vertically (${fit.scrollHeight} > ${fit.clientHeight})`,
    );
    assert.ok(
      fit.scrollWidth <= fit.clientWidth + 1,
      `${width}px: message overflows horizontally (${fit.scrollWidth} > ${fit.clientWidth})`,
    );
    assert.ok(fit.top >= fit.cardTop && fit.bottom <= fit.cardBottom, `${width}px: message leaves the card`);
  }
  await page.setViewport({ width: 900, height: 700 });
});

await check('the sidebar opens from the hamburger and closes cleanly', async () => {
  const closed = await page.evaluate(() => {
    const sidebar = document.getElementById('sidebar');
    const toggle = document.getElementById('sidebar-toggle');
    return {
      open: sidebar.dataset.open,
      hidden: sidebar.getAttribute('aria-hidden'),
      inert: sidebar.inert,
      expanded: toggle.getAttribute('aria-expanded'),
      label: toggle.getAttribute('aria-label'),
      visibility: getComputedStyle(sidebar).visibility,
    };
  });
  assert.equal(closed.open, 'false');
  assert.equal(closed.hidden, 'true');
  assert.equal(closed.inert, true);
  assert.equal(closed.expanded, 'false');
  assert.equal(closed.label, '開啟選單');
  assert.equal(closed.visibility, 'hidden');

  await page.click('#sidebar-toggle');
  const opened = await page.evaluate(() => {
    const sidebar = document.getElementById('sidebar');
    const toggle = document.getElementById('sidebar-toggle');
    const box = (element) => element.getBoundingClientRect();
    const controls = ['meta', 'undo', 'level-picker', 'review-open', 'progress-open'];
    return {
      open: sidebar.dataset.open,
      hidden: sidebar.getAttribute('aria-hidden'),
      inert: sidebar.inert,
      expanded: toggle.getAttribute('aria-expanded'),
      label: toggle.getAttribute('aria-label'),
      visibility: getComputedStyle(sidebar).visibility,
      position: getComputedStyle(sidebar).position,
      left: box(sidebar).left,
      width: box(sidebar).width,
      viewport: window.innerWidth,
      focused: document.activeElement.id,
      controlsInside: controls.every((id) => sidebar.contains(document.getElementById(id))),
      direction: getComputedStyle(document.querySelector('.sidebar .meta-row')).flexDirection,
      toggleBg: getComputedStyle(toggle).backgroundColor,
      toggleColor: getComputedStyle(toggle).color,
    };
  });
  assert.equal(opened.open, 'true');
  assert.equal(opened.hidden, 'false');
  assert.equal(opened.inert, false);
  assert.equal(opened.expanded, 'true');
  assert.equal(opened.label, '關閉選單');
  assert.equal(opened.visibility, 'visible');
  assert.equal(opened.position, 'fixed');
  assert.equal(opened.left, 0);
  assert.ok(opened.width <= opened.viewport);
  assert.equal(opened.focused, 'sidebar');
  assert.equal(opened.controlsInside, true);
  assert.equal(opened.direction, 'column');
  assert.equal(opened.toggleBg, 'rgb(11, 92, 171)');
  assert.equal(opened.toggleColor, 'rgb(255, 255, 255)');
  assert.deepEqual(await measureContrast('sidebar-open'), []);
  await shot('01-sidebar-open');

  await page.click('#sidebar-backdrop');
  const backdropClosed = await page.evaluate(() => ({
    open: document.getElementById('sidebar').dataset.open,
    focused: document.activeElement.id,
  }));
  assert.equal(backdropClosed.open, 'false');
  assert.equal(backdropClosed.focused, 'sidebar-toggle');

  await page.click('#sidebar-toggle');
  await page.keyboard.press('Escape');
  const escapeClosed = await page.evaluate(() => ({
    open: document.getElementById('sidebar').dataset.open,
    focused: document.activeElement.id,
  }));
  assert.equal(escapeClosed.open, 'false');
  assert.equal(escapeClosed.focused, 'sidebar-toggle');
});

let drawn = null;
await check('drawing shows a card, and an unanswered one is grey', async () => {
  await page.click('#draw');
  drawn = await state();

  assert.ok(drawn.word?.length > 1, `the word slot is empty: ${JSON.stringify(drawn)}`);
  assert.match(drawn.level ?? '', /^\d級$/, `level badge wrong: ${drawn.level}`);
  assert.equal(drawn.drawLabel, '下一個');
  assert.ok(drawn.translation?.includes('('), `the definition does not look split: ${drawn.translation}`);
  assert.equal(drawn.revealed, 'false');
  assert.equal(drawn.expanded, 'false');
  assert.equal(drawn.translationVisible, 'hidden', 'a fresh card must not show the answer');
  assert.equal(drawn.status, 'new');
  assert.equal(drawn.wordColor, EXPECTED_BG.new, 'an unanswered card should be grey');
  await shot('02-drawn');
});

await check('the speak button reads the current word aloud', async () => {
  const supported = await page.evaluate(() => {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return false;
    window.__spoken = [];
    window.speechSynthesis.cancel = () => {};
    window.speechSynthesis.speak = (utterance) => {
      window.__spoken.push({ text: utterance.text, lang: utterance.lang });
    };
    return true;
  });
  assert.equal(supported, true, 'this browser has no speechSynthesis');
  assert.equal(await page.evaluate(() => document.getElementById('speak').disabled), false);
  const before = await state();
  await page.click('#speak');
  const spoken = await page.evaluate(() => window.__spoken);
  assert.deepEqual(spoken, [{ text: before.word, lang: 'en-US' }]);
  assert.equal((await state()).revealed, before.revealed, 'speaking must not reveal the answer');
});

await check('the card word is a live region for screen readers', async () => {
  const live = await page.evaluate(() => ({
    live: document.getElementById('word').getAttribute('aria-live'),
    atomic: document.getElementById('word').getAttribute('aria-atomic'),
  }));
  assert.equal(live.live, 'polite');
  assert.equal(live.atomic, 'true');
});

await check('tapping the card reveals the definition; Space hides it again', async () => {
  await page.click('#card');
  const open = await state();
  assert.equal(open.revealed, 'true');
  assert.equal(open.expanded, 'true');
  assert.equal(open.translationVisible, 'visible');
  await shot('02-revealed');

  await page.focus('#card');
  await page.keyboard.press('Space');
  const closed = await state();
  assert.equal(closed.revealed, 'false');
  assert.equal(closed.expanded, 'false');
  assert.equal(closed.translationVisible, 'hidden');

  await page.keyboard.press('Enter');
  const reopened = await state();
  assert.equal(reopened.revealed, 'true');
  assert.equal(reopened.translationVisible, 'visible');
});

await check('the html element declares Traditional Chinese for font fallback', async () => {
  const lang = await page.evaluate(() => document.documentElement.lang);
  assert.equal(lang, 'zh-Hant');
});

await check('Chinese text is drawn by a Traditional face, not Japanese (Linux only)', async () => {
  if (process.platform !== 'linux') {
    console.log('       skipped: fontconfig substitution is a Linux behaviour');
    return;
  }
  const assertTraditional = async (selector) => {
    const faces = await drawnFaces(selector);
    assert.ok(
      faces.some(isTraditional),
      `${selector} is not drawn by a Traditional face: ${faces.join(', ')}`,
    );
    assert.ok(
      !faces.some(isForeign),
      `${selector} is drawn by a jp/kr/sc face: ${faces.join(', ')}`,
    );
  };
  for (const selector of ['.btn--forgot', '#translation']) {
    await assertTraditional(selector);
  }
  await openSidebar();
  for (const selector of ['h1', '#meta', '.ghost-btn']) {
    await assertTraditional(selector);
  }
  await page.click('#review-open');
  for (const selector of ['#review-title', '.review-dialog__empty']) {
    await assertTraditional(selector);
  }
  await page.click('#review-close');
  await page.click('#progress-open');
  for (const selector of ['#progress-title', '.progress-count']) {
    await assertTraditional(selector);
  }
  await page.click('#progress-close');
  await closeSidebar();
});

await check('the three rating buttons really change the colour (they used to be dead)', async () => {
  for (const [status, button] of [
    ['forgot', '[data-status="forgot"]'],
    ['mixed', '[data-status="mixed"]'],
    ['known', '[data-status="known"]'],
  ]) {
    await page.click(button);
    const after = await state();
    assert.equal(after.status, status, `${button} did not change data-status`);
    assert.equal(after.wordColor, EXPECTED_BG[status], `${button} did not pick up the colour in style.css`);
    assert.equal(after.word, drawn.word, 'scoring must not swap the card out');
    await shot(`03-rate-${status}`);
  }
});

await check('a rating is written to localStorage', async () => {

  await page.waitForFunction(() => Boolean(localStorage.getItem('eng-vocab.progress.v1')), {
    timeout: 5000,
  });
  const after = await state();
  const entries = Object.entries(after.progress);
  assert.equal(entries.length, 1, `expected exactly one record, found ${entries.length}`);
  assert.equal(entries[0][1], 'known');
  assert.match(
    entries[0][0],
    /^\d級\|[^|]+\|.+$/,
    `the key should be level|word|definition so part-of-speech siblings do not collide: ${entries[0][0]}`,
  );
  assert.match(after.meta ?? '', /已練習 1 \/ 8798/, `progress line wrong: ${after.meta}`);
});

await check('text clears the contrast bar on every button and card state', async () => {
  const failures = [...(await measureContrast('new'))];
  for (const status of ['forgot', 'mixed', 'known']) {
    await page.click(`[data-status="${status}"]`);
    failures.push(...(await measureContrast(status)));
  }
  assert.deepEqual(failures, []);
});

await check('progress survives a reload', async () => {
  const before = Object.keys((await state()).progress)[0];
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('draw')?.disabled === false, {
    timeout: 30000,
  });
  const after = await state();
  assert.equal(after.progress[before], 'known', 'the last answer should still be there after a reload');
  assert.match(after.meta ?? '', /已練習 1 \/ 8798/, `progress line wrong after reload: ${after.meta}`);
});

await check('rating before any draw does not break anything', async () => {
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('draw')?.disabled === false, {
    timeout: 30000,
  });
  await page.click('[data-status="forgot"]');

  const fresh = await state();
  assert.equal(Object.keys(fresh.progress).length, 0, 'nothing was drawn, so nothing should be stored');
  assert.equal(fresh.translation, '', 'a notice should not leave the previous definition on screen');
  assert.match(fresh.meta ?? '', /已練習 0 \/ 8798/, `progress line wrong after clear: ${fresh.meta}`);
  await shot('04-rate-without-draw');
});

await check('review draws forgotten cards and empties once they are known', async () => {
  await page.click('#draw');
  const first = await state();
  assert.ok(first.word?.length > 1);
  await page.click('[data-status="forgot"]');

  await page.click('#review');
  const reviewed = await state();
  assert.equal(reviewed.word, first.word, 'the only forgotten card is the one review should draw');
  assert.equal(reviewed.level, first.level);
  assert.equal(reviewed.status, 'forgot');
  assert.equal(reviewed.translationVisible, 'hidden');

  await page.click('[data-status="known"]');
  await page.click('#review');
  const empty = await state();
  assert.match(empty.word ?? '', /沒有需要複習/);
  assert.equal(empty.status, 'none');
  assert.match(empty.meta ?? '', /已練習 1 \/ 8798/, `progress line wrong: ${empty.meta}`);
});

await check('the review list shows the pool and picking a row opens that card', async () => {
  await page.click('#draw');
  const card = await state();
  await page.click('[data-status="mixed"]');

  await openSidebar();
  await page.click('#review-open');
  const listed = await page.evaluate(() => {
    const dialog = document.getElementById('review-dialog');
    const row = document.querySelector('.review-item');
    return {
      open: dialog.open,
      words: [...document.querySelectorAll('.review-item__word')].map((el) => el.textContent),
      tags: [...document.querySelectorAll('.review-item__status')].map((el) => el.textContent),
      firstLevel: row?.querySelector('.review-item__level')?.textContent ?? null,
      emptyHidden: document.getElementById('review-empty').hidden,
      count: document.getElementById('review-count').textContent,
      filterHidden: document.getElementById('review-filter').hidden,
      levels: [...document.getElementById('review-level').options].map((option) => option.value),
    };
  });
  assert.equal(listed.open, true);
  assert.deepEqual(listed.words, [card.word]);
  assert.deepEqual(listed.tags, ['還可以']);
  assert.equal(listed.firstLevel, card.level);
  assert.equal(listed.emptyHidden, true);
  assert.equal(listed.count, '共 1 個');
  assert.equal(listed.filterHidden, false);
  assert.deepEqual(listed.levels, ['', card.level]);
  assert.deepEqual(await measureContrast('review-list'), []);
  await page.select('#review-level', card.level);
  assert.equal(await page.evaluate(() => document.querySelectorAll('.review-item').length), 1);

  await page.click('.review-item');
  const picked = await state();
  const stillOpen = await page.evaluate(() => document.getElementById('review-dialog').open);
  assert.equal(stillOpen, false);
  assert.equal(picked.word, card.word);
  assert.equal(picked.status, 'mixed');

  await closeSidebar();
  await page.click('[data-status="known"]');
  await openSidebar();
  await page.click('#review-open');
  const empty = await page.evaluate(() => ({
    open: document.getElementById('review-dialog').open,
    rows: document.querySelectorAll('.review-item').length,
    emptyHidden: document.getElementById('review-empty').hidden,
    filterHidden: document.getElementById('review-filter').hidden,
    count: document.getElementById('review-count').textContent,
  }));
  assert.equal(empty.open, true);
  assert.equal(empty.rows, 0);
  assert.equal(empty.emptyHidden, false);
  assert.equal(empty.filterHidden, true);
  assert.equal(empty.count, '共 0 個');

  await page.click('#review-close');
  assert.equal(await page.evaluate(() => document.getElementById('review-dialog').open), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'review-open');

  await page.click('#review-open');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.getElementById('review-dialog').open), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'review-open');
  await closeSidebar();
});

await check('progress can be exported, cleared after confirmation, and imported', async () => {
  await page.click('#draw');
  const card = await state();
  const cardId = `${card.level}|${card.word}|${card.translation}`;
  await page.click('[data-status="forgot"]');
  await page.waitForFunction(
    (id) => {
      try {
        return JSON.parse(localStorage.getItem('eng-vocab.progress.v1') ?? '{}')[id] === 'forgot';
      } catch {
        return false;
      }
    },
    { timeout: 5000 },
    cardId,
  );

  await page.evaluate(() => {
    window.__exported = null;
    window.__downloadName = null;
    URL.createObjectURL = (blob) => {
      window.__exported = blob;
      return 'blob:exported';
    };
    URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = function click() {
      window.__downloadName = this.download;
    };
  });

  await openSidebar();
  await page.click('#progress-open');
  const opened = await page.evaluate(() => ({
    open: document.getElementById('progress-dialog').open,
    count: document.getElementById('progress-count').textContent,
  }));
  assert.equal(opened.open, true);
  assert.match(opened.count, /^已練習 \d+ \/ 8798 個單字$/);
  assert.deepEqual(await measureContrast('progress-dialog'), []);

  await page.click('#progress-export');
  const exported = await page.evaluate(async () => ({
    name: window.__downloadName,
    type: window.__exported?.type ?? null,
    body: window.__exported ? await window.__exported.text() : null,
    message: document.getElementById('progress-status').textContent,
  }));
  assert.equal(exported.name, 'english-vocabulary-progress.json');
  assert.equal(exported.type, 'application/json');
  assert.match(exported.message, /^已匯出 \d+ 筆進度$/);
  const parsed = JSON.parse(exported.body);
  assert.equal(parsed.progress[cardId], 'forgot', 'the exported file must carry the saved rating');
  const expectedCount = Object.keys(parsed.progress).length;

  await page.click('#progress-clear');
  const armed = await page.evaluate(() => ({
    label: document.getElementById('progress-clear').textContent,
    meta: document.getElementById('meta').textContent,
  }));
  assert.equal(armed.label, '再按一次確認清除');
  assert.match(armed.meta, new RegExp(`已練習 ${expectedCount} / 8798`), 'the first click must not clear');

  await page.click('#progress-clear');
  const cleared = await page.evaluate(() => ({
    label: document.getElementById('progress-clear').textContent,
    message: document.getElementById('progress-status').textContent,
    meta: document.getElementById('meta').textContent,
    count: document.getElementById('progress-count').textContent,
  }));
  assert.equal(cleared.label, '清除進度');
  assert.equal(cleared.message, '進度已清除');
  assert.equal(cleared.meta, '已練習 0 / 8798');
  assert.equal(cleared.count, '已練習 0 / 8798 個單字');
  await page.waitForFunction(
    () => {
      try {
        return Object.keys(JSON.parse(localStorage.getItem('eng-vocab.progress.v1') ?? '{}')).length === 0;
      } catch {
        return false;
      }
    },
    { timeout: 5000 },
  );

  const importPath = join(OUT_DIR, 'progress-import.json');
  await writeFile(importPath, exported.body);
  const fileInput = await page.$('#progress-file');
  await fileInput.uploadFile(importPath);
  await page.waitForFunction(
    () => document.getElementById('progress-status').textContent.startsWith('已匯入'),
    { timeout: 5000 },
  );
  const imported = await page.evaluate(() => ({
    message: document.getElementById('progress-status').textContent,
    meta: document.getElementById('meta').textContent,
    count: document.getElementById('progress-count').textContent,
  }));
  assert.equal(imported.message, `已匯入 ${expectedCount} 筆進度`);
  assert.equal(imported.meta, `已練習 ${expectedCount} / 8798`);
  assert.equal(imported.count, `已練習 ${expectedCount} / 8798 個單字`);
  await page.waitForFunction(
    (count) => {
      try {
        return Object.keys(JSON.parse(localStorage.getItem('eng-vocab.progress.v1') ?? '{}')).length === count;
      } catch {
        return false;
      }
    },
    { timeout: 5000 },
    expectedCount,
  );

  await page.click('#progress-close');
  assert.equal(await page.evaluate(() => document.getElementById('progress-dialog').open), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'progress-open');

  await page.click('#review-open');
  const forgotTag = await page.evaluate(() => ({
    rows: document.querySelectorAll('.review-item').length,
    text: document.querySelector('.review-item__status[data-status="forgot"]')?.textContent ?? null,
  }));
  assert.ok(forgotTag.rows > 0, 'the imported forgotten card should be listed');
  assert.equal(forgotTag.text, '忘記了');
  assert.deepEqual(await measureContrast('review-list-forgot'), []);
  await page.click('#review-close');
  await closeSidebar();
});

await check('review prefers forgotten cards and the button shows the pool size', async () => {
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('draw')?.disabled === false, {
    timeout: 30000,
  });
  await page.click('#draw');
  const mixed = await state();
  await page.click('[data-status="mixed"]');
  await page.click('#draw');
  let forgotten = await state();
  while (forgotten.word === mixed.word || forgotten.translation === mixed.translation) {
    await page.click('#draw');
    forgotten = await state();
  }
  await page.click('[data-status="forgot"]');
  const label = await page.evaluate(() => document.getElementById('review-open').textContent);
  assert.equal(label, '複習清單 (2)');

  await page.click('#review');
  const first = await state();
  assert.equal(first.word, forgotten.word);
  assert.equal(first.status, 'forgot');
  await page.click('[data-status="known"]');
  await page.click('#review');
  const second = await state();
  assert.equal(second.word, mixed.word);
  assert.equal(second.status, 'mixed');
  await page.click('[data-status="known"]');
  assert.equal(
    await page.evaluate(() => document.getElementById('review-open').textContent),
    '複習清單',
  );
});

await check('the level picker restricts draws to the chosen level', async () => {
  const picker = await page.evaluate(() => ({
    disabled: document.getElementById('level-picker').disabled,
    values: [...document.getElementById('level-picker').options].map((option) => option.value),
  }));
  assert.equal(picker.disabled, false);
  assert.deepEqual(picker.values, ['', '1級', '2級', '3級', '4級', '5級', '6級']);

  await openSidebar();
  await page.select('#level-picker', '2級');
  await closeSidebar();
  await page.click('#draw');
  const card = await state();
  assert.equal(card.level, '2級');
  await openSidebar();
  await page.select('#level-picker', '');
  await closeSidebar();
});

await check('keyboard 1/2/3 rates and undo restores the last answer', async () => {
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('draw')?.disabled === false, {
    timeout: 30000,
  });
  await page.click('#draw');
  const fresh = await state();
  assert.equal(fresh.status, 'new');
  assert.equal(await page.evaluate(() => document.getElementById('undo').disabled), true);

  await page.keyboard.press('1');
  const rated = await state();
  assert.equal(rated.status, 'forgot');
  assert.match(rated.meta ?? '', /已練習 1 \/ 8798/);
  assert.equal(await page.evaluate(() => document.getElementById('undo').disabled), false);

  await openSidebar();
  await page.click('#undo');
  await closeSidebar();
  const undone = await state();
  assert.equal(undone.status, 'new');
  assert.match(undone.meta ?? '', /已練習 0 \/ 8798/);
  assert.equal(await page.evaluate(() => document.getElementById('undo').disabled), true);

  await page.keyboard.press('2');
  await page.keyboard.press('3');
  await openSidebar();
  await page.click('#undo');
  await closeSidebar();
  const back = await state();
  assert.equal(back.status, 'mixed');
  assert.match(back.meta ?? '', /已練習 1 \/ 8798/);
});

await check('drawing the next card hides the definition again', async () => {
  await page.click('#draw');
  const first = await state();
  assert.equal(first.revealed, 'false');
  assert.equal(first.translationVisible, 'hidden');

  await page.click('#card');
  const revealed = await state();
  assert.equal(revealed.revealed, 'true');
  assert.equal(revealed.translationVisible, 'visible');

  await page.click('#draw');
  const next = await state();
  assert.equal(next.revealed, 'false');
  assert.equal(next.translationVisible, 'hidden');
  await shot('04-next-card-hidden');
});

await check('the dark palette is applied and also clears contrast', async () => {
  await page.emulateMediaFeatures([
    { name: 'prefers-reduced-motion', value: 'reduce' },
    { name: 'prefers-color-scheme', value: 'dark' },
  ]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('draw')?.disabled === false, {
    timeout: 30000,
  });

  const expected = await cssColor('--color-background');
  const painted = await page.evaluate(
    () => getComputedStyle(document.documentElement).backgroundColor,
  );
  assert.equal(painted, expected, 'the page background should follow --color-background');

  await page.click('#draw');
  const failures = [...(await measureContrast('dark-new'))];
  for (const status of ['forgot', 'mixed', 'known']) {
    await page.click(`[data-status="${status}"]`);
    failures.push(...(await measureContrast(`dark-${status}`)));
  }
  await shot('05-dark-known');

  await page.click('#sidebar-toggle');
  await page.click('#progress-open');
  failures.push(...(await measureContrast('dark-progress')));
  await page.click('#progress-close');
  await page.click('#sidebar-toggle');
  await page.click('[data-status="forgot"]');
  await page.click('#sidebar-toggle');
  await page.click('#review-open');
  failures.push(...(await measureContrast('dark-review')));
  await page.click('#review-close');
  await page.click('#sidebar-toggle');
  assert.deepEqual(failures, []);
});

await check('no uncaught exception anywhere in the run', async () => {
  assert.equal(pageErrors.length, 0, pageErrors.join(' | '));
  const ignorable = (text) => /favicon|Failed to load resource/i.test(text);
  assert.deepEqual(consoleErrors.filter((text) => !ignorable(text)), []);
});

await browser.close();
server.close();

console.log(`\n${passed} checks passed; screenshots in ${OUT_DIR}`);
if (failures.length > 0) {
  failures.forEach((failure) => console.log(`  x ${failure}`));
  process.exit(1);
}
