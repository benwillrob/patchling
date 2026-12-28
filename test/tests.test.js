import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { related, commandFor, smallest } from '../src/tests.js';

test('runs only the tests that cover the changed file', () => {
  const repo = path.join(WORK, 'near'), put = (f, t = '') => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), typeof t === 'string' ? t : JSON.stringify(t)); };
  const script = (test) => put('package.json', { scripts: { test } }), npm = 'npm test --silent';
  put('src/cart.js'); put('test/cart.test.js', "import '../src/cart.js';\ntest('a', () => {});"); put('test/shop.test.js', "import { x } from '../src/cart.js';\ntest('b', () => {}); // longer"); put('test/other.test.js', "test('c', () => {}); // much longer than the others here, so not the smallest one");
  const tests = ['test/other.test.js', 'test/shop.test.js', 'test/cart.test.js'], near = related(repo, tests, 'src/cart.js');
  assert.deepEqual(near, ['test/cart.test.js', 'test/shop.test.js']); assert.deepEqual(related(repo, tests, 'src/none.js'), []); assert.equal(smallest(repo, tests).length, 2);
  put('test/browser.js', "import { chromium } from 'playwright';\nimport '../src/cart.js';\ntest('d', () => {});"); assert.deepEqual(related(repo, [...tests, 'test/browser.js'], 'src/cart.js'), near);
  script('tsc && NODE_ENV=test node --import tsx --test-reporter=dot --test test/*.test.js'); assert.equal(commandFor(repo, near, npm), "NODE_ENV=test node --import tsx --test 'test/cart.test.js' 'test/shop.test.js'");
  script('turbo run test'); assert.equal(commandFor(repo, near, npm), ''); script('vitest run --coverage'); assert.equal(commandFor(repo, near, npm), ''); // not installed
  put('node_modules/.bin/vitest'); put('node_modules/.bin/jest'); assert.equal(commandFor(repo, near, npm), "node_modules/.bin/vitest run --bail=1 'test/cart.test.js' 'test/shop.test.js'");
  script('jest --config a.json'); assert.match(commandFor(repo, near, npm), /jest --watchman=false --bail --config 'a\.json' --runTestsByPath 'test/);
  put('packages/a/package.json', { scripts: { test: 'vitest' } }); put('packages/a/src/z.test.ts', "test('z')"); assert.equal(commandFor(repo, ['packages/a/src/z.test.ts'], npm), "cd 'packages/a' && ../../node_modules/.bin/vitest run --bail=1 'src/z.test.ts'");
  assert.equal(commandFor(repo, ['tests/test_a.py'], '.venv/bin/python -m pytest -q'), ".venv/bin/python -m pytest -q -x 'tests/test_a.py'"); assert.equal(commandFor(repo, ['tests/test_a.py'], 'python3 -m unittest discover -s tests'), ''); assert.equal(commandFor(repo, [], npm), '');
  fs.rmSync(repo, { recursive: true });
});
