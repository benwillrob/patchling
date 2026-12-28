import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { WORK } from '../src/config.js';
import { callTool, realFile, place } from '../src/tools.js';

test('a guessed file name leads to the real file', async () => {
  const files = ['src/lib/news-aggregator.ts', 'src/a/index.ts', 'src/b/index.ts', 'src/lib/sources.ts'];
  assert.deepEqual(realFile(files, 'src/src/lib/news-aggregator.ts'), { file: files[0], guessed: true });
  assert.deepEqual(realFile(files, 'src/newsAggregator.ts'), { file: files[0], guessed: true });
  assert.deepEqual(realFile(files, 'index.ts').near.slice(0, 2).sort(), ['src/a/index.ts', 'src/b/index.ts']);
  assert.equal(realFile(files, 'src/components/source-list.ts').near[0], 'src/lib/sources.ts');
  const dir = path.join(WORK, 'guess'), repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true }); execFileSync('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(repo, 'src/cart.js'), 'export function add(a) {\n  return a;\n}\n');
  assert.match(await callTool(dir, 'show_code', { path: 'lib/cart.js', line: 1 }), /^There is no lib\/cart\.js\. This is src\/cart\.js\.\n== src\/cart\.js/);
  assert.match(await callTool(dir, 'search', { pattern: 'return', path: 'lib/nope' }), /whole repo\.\nsrc\/cart\.js:2:/);
assert.match(await callTool(dir, 'edit_file', { path: 'lib/cart.js', old_text: 'return a;', new_text: 'return a + 1;' }), /This is src\/cart\.js\.\nEdited src\/cart\.js/);
  assert.match(fs.readFileSync(path.join(repo, 'src/cart.js'), 'utf8'), /return a \+ 1;/);
  await assert.rejects(callTool(dir, 'edit_file', { path: 'cart.js', old_text: 'nothing like it', new_text: 'b' }), /wrong file/);
  await assert.rejects(callTool(dir, 'list_files', { path: 'src/src' }), /There is no src\/src[^]*\nsrc/);
  assert.equal(await callTool(dir, 'read_file', { path: 'src/' }), 'src is a folder. It holds:\nsrc/cart.js');
  await assert.rejects(callTool(dir, 'read_file', { path: '../../x' }), /outside the repo/);
  fs.rmSync(dir, { recursive: true });
});

test('an edit lands when only the indentation or line numbers are off', () => {
  const text = 'class A {\n  one() {\n    return 1;\n  }\n  two() {\n    return 2;\n  }\n}\n';
  assert.equal(place(text, 'two() {\n  return 2;\n}', 'two() {\n  return 3;\n}').text, text.replace('return 2', 'return 3'));
  assert.equal(place(text, '6\t    return 2;', '6\t    return 3;').text, text.replace('return 2', 'return 3'));
  assert.equal(place(text, '      return 2;', '      return 3;').text, text.replace('return 2', 'return 3'));
  assert.equal(place(text, '    return 1;\n', '').text, text.replace('    return 1;\n', ''));
  assert.match(place(text, '}', 'x').error, /appears 3 times/); assert.match(place(text, '', 'x').error, /empty/);
  assert.match(place(text, 'return two;', 'x').error, /closest lines are:/); assert.match(place(text, 'zebra', 'x').error, /wrong file/);
});
