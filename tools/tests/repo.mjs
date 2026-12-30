import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { test, ROOT } from './harness.mjs';

const EOL_ACCEPTABLE = new Set(['lf', 'none', '-text', '']);

function eolReport() {
  const listed = spawnSync('git', ['-C', ROOT, 'ls-files', '--eol'], { encoding: 'utf8' });
  if (listed.status !== 0) return null;
  return listed.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [marks, path] = line.split('\t');
      const [inStore, inTree] = marks.trim().split(/\s+/);
      return { path, inStore: inStore.slice(2), inTree: inTree.slice(2) };
    });
}

if (eolReport() === null) {
  console.log('   (skipping the line-ending checks: not a git checkout, or no git on PATH)');
} else {
  test('every tracked file holds lf both in the store and on disk', () => {
    const wrong = eolReport().filter(
      (row) => !EOL_ACCEPTABLE.has(row.inStore) || !EOL_ACCEPTABLE.has(row.inTree),
    );
    const named = wrong
      .slice(0, 12)
      .map((row) => `${row.path} (store ${row.inStore}, tree ${row.inTree})`)
      .join(', ');
    assert.equal(
      wrong.length,
      0,
      `${wrong.length} tracked files carry CRLF or mixed endings: ${named}${wrong.length > 12 ? ' ...' : ''}`,
    );
  });

  test('the rule this check leans on is still declared', () => {
    const rulePath = join(ROOT, '.gitattributes');
    assert.ok(existsSync(rulePath), '.gitattributes is gone; the check above has nothing to lean on');

    const declared = readFileSync(rulePath, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));

    assert.ok(
      declared.includes('* text=auto eol=lf'),
      '.gitattributes no longer declares eol=lf for every file',
    );
    assert.equal(
      declared.filter((line) => line.includes('crlf')).length,
      0,
      '.gitattributes itself asks for crlf, breaking the rule it exists to keep',
    );
  });

  test('only the named hook carries the executable bit', () => {
    const listed = spawnSync('git', ['-C', ROOT, 'ls-files', '-s'], { encoding: 'utf8' });
    const executable = new Set(
      listed.stdout
        .split('\n')
        .filter(Boolean)
        .filter((line) => line.split(' ')[0] === '100755')
        .map((line) => line.split('\t')[1]),
    );

    assert.deepEqual(
      [...executable].sort(),
      ['scripts/githooks/commit-msg'],
      `the executable set changed and has to be a decision: ${[...executable].join(', ')}`,
    );
  });
}
