# 背英文單字的小工具

背英文很痛苦嗎? 那你有救了 <br>
現在，你有隨時隨地都可以背單字的網頁了? <br>
想背單字? 隨時來吧!


7000單的來源 : http://www.kmsh.tn.edu.tw/~edu92/kmedu100/senior_7000.xls

## Development

This is a zero-build static site. Serve `index.html` with any static server; it fetches `senior_7000.xls` and loads `xlsx` from the CDN.

### Setup

```sh
npm install
git config core.hooksPath scripts/githooks
```

`puppeteer-core` is a devDependency for the browser suite; it uses a local Chrome or Chromium. Set `CHROME_PATH` if Chrome is not on the default path.

### Checks

```sh
npm run check
npm run check:browser
```

- `npm run check` runs the logic and contract suite through `tools/check.mjs` and `tools/tests/*.mjs`. It needs Node 20+; the optional real-workbook test also needs `xlsx` (via `NODE_PATH` or a local install).
- `npm run check:browser` runs real-Chrome checks in `tools/check.browser.mjs`: loading, layout from 320px to 1440px, contrast, Traditional Chinese font selection, dialogs, progress export/import, keyboard shortcuts, and screenshots under `SHOTS_DIR` or the temp directory.
- Commit messages are checked by `scripts/check_commit_msg.py` through the local `commit-msg` hook and `.github/workflows/commit-message-shape.yml`. CI also runs both check suites in `.github/workflows/checks.yml`.

### Notes

- Progress lives in `localStorage` under `eng-vocab.progress.v1`; the `進度` dialog exports/imports JSON and clears after a second confirmation click.
- `senior_7000.xls` stays the data source. Precomputing it to JSON to drop the `xlsx` CDN dependency remains a future option.
- The original `index.html` TODO is implemented: `朗讀` uses `speechSynthesis`, controls keep a 44px minimum target, and the header has an `出題等級` picker.
