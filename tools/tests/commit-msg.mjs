import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, ROOT } from './harness.mjs';

const CHECKER = join(ROOT, 'scripts', 'check_commit_msg.py');
const MSG_DIR = mkdtempSync(join(tmpdir(), 'vocab-commit-msg-'));

function messageFile(name, text) {
  const path = join(MSG_DIR, name);
  writeFileSync(path, text, 'utf8');
  return path;
}

function runChecker(args) {
  return spawnSync('python3', [CHECKER, ...args], { encoding: 'utf8' });
}

const complaints = (stderr) => stderr.split('\n').filter((line) => line.startsWith('  - '));

function accepts(name, text) {
  test(`commit shape: ${name} is accepted`, () => {
    const result = runChecker([messageFile('msg.txt', text)]);
    assert.equal(result.status, 0, `expected acceptance, got:\n${result.stderr}`);
  });
}

function rejects(name, text, complaint) {
  test(`commit shape: ${name} is rejected`, () => {
    const result = runChecker([messageFile('msg.txt', text)]);
    assert.equal(result.status, 1, `${JSON.stringify(text)} should have been rejected`);
    assert.ok(
      result.stderr.includes(complaint),
      `expected the complaint "${complaint}", got:\n${result.stderr}`,
    );
  });
}

if (spawnSync('python3', ['--version'], { encoding: 'utf8' }).status !== 0) {
  console.log('   (skipping the commit-shape checks: no python3 on this machine)');
} else if (!existsSync(CHECKER)) {
  console.log(`   (skipping the commit-shape checks: ${CHECKER} is missing)`);
} else {

  accepts('numbered items', `refactor(store): keep the level in the progress key

1. A progress key now carries level, word and definition.
2. Part-of-speech siblings stop sharing one answer.
`);

  accepts('sub-items', `docs(tools): write down how to run the two suites

1. Each suite answers a different question.
   a. The logic suite runs without a browser.
   b. The browser suite needs Chrome and puppeteer-core.
2. Both are documented so nobody reads one as the other.
`);

  accepts('CJK inside backticks', 'fix(ui): hold the card to the values of Status\n\n1. The sheet names are `1級` through `6級` and one shows up in a fixture.\n');

  accepts('subject alone', 'chore(git): track the gitignore this repo has been missing\n');

  rejects('a subject ending in a period', 'feat(store): add a rule.\n', 'ends with a period');
  rejects('an unknown type', 'vocab(store): add a rule\n', 'unknown type');
  rejects('a made-up type', 'frobnicate(store): add a rule\n', 'unknown type');
  rejects(
    'no blank line under the subject',
    'feat(store): add a rule\n1. Needs a blank line under the subject.\n',
    'a blank line has to separate',
  );
  rejects(
    'a bullet',
    'feat(store): add a rule\n\n* A bullet, which this log does not use.\n',
    'bullets are not used here',
  );
  rejects('a dash instead', 'feat(store): add a rule\n\n- A dash instead.\n', 'bullets are not used here');
  rejects(
    'a soft-wrapped item',
    'feat(store): add a rule\n\n1. First item that continues\n   onto a second line.\n',
    'neither an item',
  );
  rejects(
    'a gap in the numbering',
    'feat(store): add a rule\n\n1. First item.\n3. Third without a second.\n',
    'numbered 3. where the next number is 2.',
  );
  rejects(
    'a citation marker',
    'docs(readme): record the run\n\n1. Eleven findings [1], none blocking.\n',
    'citation marker',
  );
  rejects(
    'a subject that is not English',
    'feat(store): 用模組把頁面拆開\n\n1. The body is English but the subject is not.\n',
    'subject is not English',
  );
  rejects(
    'a body item that is not English',
    'feat(store): add a rule\n\n1. 這一條沒有放在反引號裡面。\n',
    'not English outside a backtick span',
  );
  rejects('an empty message', '', 'message is empty');

  rejects('a body line over the limit', `feat(store): add a rule\n\n1. ${'x'.repeat(90)}\n`, 'the limit is 79');

  test('commit shape: a long subject is reported once and as a subject', () => {
    const subject = `feat(store): ${'a'.repeat(80)}`;
    const result = runChecker([messageFile('long-subject.txt', `${subject}\n`)]);
    const found = complaints(result.stderr);
    assert.equal(found.length, 1, `expected one complaint, got:\n${result.stderr}`);

    assert.ok(found[0].includes(`line 1: subject is ${subject.length} characters`), found[0]);
    assert.ok(found[0].includes('the limit is 79'), found[0]);
  });

  const GENERATED = [
    "Merge branch 'main' into next/commit-shape\n",
    'Revert "feat(store): keep the level in the progress key"\n',
    'fixup! feat(store): keep the level in the progress key\n',
  ];

  GENERATED.forEach((message, index) => {
    test(`commit shape: what git writes for you is not held to the shape (${index})`, () => {
      const file = messageFile(`generated-${index}.txt`, message);
      assert.equal(runChecker([file]).status, 0, 'merge/Revert/fixup messages come from git');
      assert.equal(
        runChecker([file, '--strict']).status,
        1,
        '--strict is what says otherwise, and it has to actually check them',
      );
    });
  });

  test('commit shape: the exit code separates a bad message from bad input', () => {
    const good = messageFile('good.txt', 'chore(git): track the gitignore this repo has been missing\n');
    assert.equal(runChecker([good]).status, 0);
    assert.equal(runChecker([messageFile('bad.txt', 'feat(store): add a rule\n\n* a bullet\n')]).status, 1);

    const missing = runChecker([join(MSG_DIR, 'does-not-exist.txt')]);
    assert.equal(missing.status, 2, 'the tool failing is not the same as the message failing');
    assert.equal(runChecker([good, '--history', 'HEAD']).status, 2, 'two input sources check different things');
    assert.equal(runChecker([]).status, 2);
  });

  test('commit shape: the newest commit on this branch follows the shape', () => {
    const logged = spawnSync('git', ['-C', ROOT, 'log', '-1', '--format=%B'], { encoding: 'utf8' });
    if (logged.status !== 0 || !logged.stdout.trim()) {
      console.log('   (no git history available, skipping the newest-commit check)');
      return;
    }
    const result = runChecker([messageFile('head.txt', logged.stdout)]);
    assert.equal(result.status, 0, `the newest commit does not follow the shape:\n${result.stderr}`);
  });
}
