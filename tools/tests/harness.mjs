import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const read = (relative) => readFileSync(join(ROOT, relative), 'utf8');

let passed = 0;
const failures = [];
const tests = [];
const asyncTests = [];

export function test(name, fn) {
  tests.push({ name, fn });
}

export function asyncTest(name, fn) {
  asyncTests.push({ name, fn });
}

export async function run() {
  for (const { name, fn } of tests) {
    try {
      const result = fn();
      if (result instanceof Promise) throw new Error('test() takes a synchronous function; use asyncTest()');
      passed += 1;
    } catch (error) {
      failures.push(`${name}: ${error.message}`);
    }
  }
  for (const { name, fn } of asyncTests) {
    try {
      await fn();
      passed += 1;
    } catch (error) {
      failures.push(`${name}: ${error.message}`);
    }
  }
  console.log(`\n${passed} checks passed`);
  if (failures.length > 0) {
    console.log(`${failures.length} failed:`);
    failures.forEach((failure) => console.log(`  x ${failure}`));
    process.exit(1);
  }
  console.log('all green');
}
