import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../src/config.js';
import { testFileFor, sample, parseTest, append } from '../src/prove.js';

test('finds the right test file and reads a new test', () => {
  const repo = path.join(WORK, 'prove'); fs.mkdirSync(path.join(repo, 'test'), { recursive: true });
  const w = (f, t) => fs.writeFileSync(path.join(repo, f), t);
  w('test/other.test.js', "import { b } from '../src/b.js';\ntest('b', () => {});\n"); w('test/cart.test.js', "import { Cart } from '../src/cart.js';\nconst x = 1;\ntest('adds', () => { assert.ok(1); });\n"); w('test/util.js', '// cart');
  const tests = ['test/other.test.js', 'test/cart.test.js', 'test/util.js'];
  assert.equal(testFileFor(repo, tests, 'src/cart.js', 'remove'), 'test/cart.test.js'); assert.equal(testFileFor(repo, tests, 'src/zzz.js', ''), null); assert.equal(testFileFor(repo, tests, 'src/cart.py', ''), null);
  w('test/zoo.spec.js', "import { test } from '@playwright/test';\nimport '../src/zoo.js';\ntest('zoo', () => {});\n"); assert.equal(testFileFor(repo, ['test/zoo.spec.js'], 'src/zoo.js', ''), null);
  assert.match(sample(fs.readFileSync(path.join(repo, tests[1]), 'utf8')), /import \{ Cart \}[^]*test\('adds'/);
  assert.equal(parseTest("```js\nimport assert from 'x';\ntest('a', () => { assert.ok(1); });\n```"), "test('a', () => { assert.ok(1); });");
  for (const bad of ['words', '```\nconst a = 1;\n```', "```\ntest('a', () => {});\n```", "```\ntest.skip('a', () => { assert.ok(0); });\n```"]) assert.equal(parseTest(bad), '');
  assert.match(parseTest('```python\ndef test_a():\n    assert f() == 1\n```', true), /^def test_a/);
  const undo = append(repo, tests[1], "test('new', () => {});"); assert.match(fs.readFileSync(path.join(repo, tests[1]), 'utf8'), /\}\);\n\ntest\('new'/); undo(); assert.doesNotMatch(fs.readFileSync(path.join(repo, tests[1]), 'utf8'), /'new'/);
  fs.rmSync(repo, { recursive: true });
});
